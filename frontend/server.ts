import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type StatusLevel = 'normal' | 'watch' | 'needs_look';
type FlagReviewStatus = 'pending' | 'meter_error' | 'real_use';

interface HourlySample {
  timestamp: string; // Strictly ISO UTC top-of-hour HH:00:00.000Z
  hourIndex: number; // 0..23
  kw: number;
}

interface StoredBuilding {
  id: string;
  name: string;
  transformerId: string;
  sanctionedKw: number;
  samples: HourlySample[];
}

interface StoredTransformer {
  id: string;
  name: string;
  location: string;
  ratedKva: number;
}

interface QualityFlagRecord {
  id: string;
  buildingId: string;
  buildingName: string;
  meterId: string;
  timestamp: string; // Strictly hourly HH:00
  value: number;
  unit: string;
  issueType: string;
  reason: string;
  status: FlagReviewStatus;
  reviewedAt?: string;
}

interface CampusConfig {
  name: string;
  locality: string;
  streetAddress: string;
  latLonBounds: string;
  centerCoords: string;
  regionSpan: string;
  timezone: string;
  tariffInrPerKwh: number;
  assumedPowerFactor: number;
  support: {
    team: string;
    email: string;
    phone: string;
    hours: string;
    office: string;
  } | null;
}

interface PipelineState {
  dataSource: string;
  lastImportAt: string | null;
  granularity: string;
  importedRows: number;
  totalVerifiedReadings: number;
}

// Runtime state starts completely clean with zero hardcoded demo buildings, addresses, or meter readings.
// Populated strictly via POST /ingest/csv and PUT /settings.
const config: CampusConfig = {
  name: '',
  locality: '',
  streetAddress: '',
  latLonBounds: '',
  centerCoords: '',
  regionSpan: '',
  timezone: 'UTC',
  tariffInrPerKwh: 8.5,
  assumedPowerFactor: 0.94,
  support: null,
};

let buildingsStore: StoredBuilding[] = [];
let transformersStore: StoredTransformer[] = [];
let qualityFlagsStore: QualityFlagRecord[] = [];
const pipelineState: PipelineState = {
  dataSource: 'No meter CSV imported yet',
  lastImportAt: null,
  granularity: 'Hourly (HH:00, BDG2 standard)',
  importedRows: 0,
  totalVerifiedReadings: 0,
};

// Single canonical rounding & kVA math helpers matching src/utils/format.ts
function roundPercent(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 100);
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function computeApparentKva(kw: number, assumedPf: number): number {
  const pf = Number.isFinite(assumedPf) && assumedPf > 0 ? assumedPf : 1;
  return kw / pf;
}

function statusFromPct(pct: number): StatusLevel {
  const rounded = Math.round(pct);
  if (rounded >= 85) return 'needs_look';
  if (rounded >= 70) return 'watch';
  return 'normal';
}

function formatInrInline(amount: number): string {
  const rounded = Math.round(amount);
  return `₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

function slugifyId(raw: string, prefix: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned ? `${prefix}-${cleaned}` : `${prefix}-item`;
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseHourlyIsoTimestamp(raw: string): { iso: string; hourIndex: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Accept "YYYY-MM-DD HH:MM:SS" or ISO 8601
  const normalized = trimmed.includes('T')
    ? trimmed
    : trimmed.replace(' ', 'T') + (trimmed.endsWith('Z') ? '' : 'Z');
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  // Snap strictly to top of the hour (BDG2 hourly intervals HH:00)
  parsed.setUTCMinutes(0, 0, 0);
  return {
    iso: parsed.toISOString(),
    hourIndex: parsed.getUTCHours(),
  };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function computeBuildingProfile(b: StoredBuilding) {
  const tx = transformersStore.find((t) => t.id === b.transformerId);
  const transformerName = tx?.name ?? 'Unassigned transformer';

  // Group samples by hour of day (0..23) for expected range and take latest 24 hourly readings
  const byHour = new Map<number, number[]>();
  for (const s of b.samples) {
    if (Number.isFinite(s.kw) && s.kw >= 0) {
      const list = byHour.get(s.hourIndex) ?? [];
      list.push(s.kw);
      byHour.set(s.hourIndex, list);
    }
  }

  // Sort samples chronologically and take the most recent up to 24 unique hours
  const sorted = [...b.samples].sort((a, c) =>
    a.timestamp.localeCompare(c.timestamp)
  );
  const latestByHour = new Map<number, HourlySample>();
  for (const s of sorted) {
    latestByHour.set(s.hourIndex, s);
  }

  const latestTs = sorted.length > 0 ? new Date(sorted[sorted.length - 1].timestamp) : new Date();
  latestTs.setUTCHours(0, 0, 0, 0);

  const series = Array.from({ length: 24 }, (_, hourIndex) => {
    const sample = latestByHour.get(hourIndex);
    const hist = byHour.get(hourIndex) ?? [];
    const sortedHist = [...hist].sort((a, c) => a - c);

    const actualKw = sample ? round1(Math.max(0, sample.kw)) : 0;
    let baseline7dKw = actualKw;
    let expectedMinKw = round1(actualKw * 0.85);
    let expectedMaxKw = round1(actualKw * 1.1);

    if (sortedHist.length >= 3) {
      const avg = sortedHist.reduce((s, v) => s + v, 0) / sortedHist.length;
      const p20 = sortedHist[Math.floor(sortedHist.length * 0.2)];
      const p80 = sortedHist[Math.min(sortedHist.length - 1, Math.floor(sortedHist.length * 0.8))];
      baseline7dKw = round1(avg);
      expectedMinKw = round1(Math.min(p20, avg * 0.9));
      expectedMaxKw = round1(Math.max(p80, avg * 1.08));
    } else if (sortedHist.length > 0) {
      const avg = sortedHist.reduce((s, v) => s + v, 0) / sortedHist.length;
      baseline7dKw = round1(avg);
      expectedMinKw = round1(avg * 0.85);
      expectedMaxKw = round1(avg * 1.12);
    }

    const isOvernight = hourIndex < 6 || hourIndex >= 22;
    const pctSanctioned = roundPercent(actualKw, b.sanctionedKw);
    const excessKwh = round1(Math.max(0, actualKw - expectedMaxKw));

    let rangeStatus: StatusLevel = 'normal';
    if (pctSanctioned >= 85 || excessKwh > Math.max(4, b.sanctionedKw * 0.08)) {
      rangeStatus = 'needs_look';
    } else if (pctSanctioned >= 70 || excessKwh > 0) {
      rangeStatus = 'watch';
    }

    const pointDate = new Date(latestTs.getTime() + hourIndex * 3600 * 1000);
    const timestamp = sample?.timestamp ?? pointDate.toISOString();

    return {
      timestamp,
      hourLabel: `${String(hourIndex).padStart(2, '0')}:00`,
      hourIndex,
      isOvernight,
      actualKw,
      expectedMinKw,
      expectedMaxKw,
      baseline7dKw,
      excessKwh,
      rangeStatus,
    };
  });

  const latestSample = sorted[sorted.length - 1];
  const currentKw = latestSample ? round1(Math.max(0, latestSample.kw)) : 0;
  const peakKw = round1(Math.max(...series.map((p) => p.actualKw), 0));
  const currentPct = roundPercent(currentKw, b.sanctionedKw);
  const peakPct = roundPercent(peakKw, b.sanctionedKw);

  const overnightPoints = series.filter((p) => p.isOvernight);
  const overnightAvgKw = round1(
    overnightPoints.reduce((s, p) => s + p.actualKw, 0) /
      Math.max(1, overnightPoints.length)
  );
  const overnightExpectedMaxAvg =
    overnightPoints.reduce((s, p) => s + p.expectedMaxKw, 0) /
    Math.max(1, overnightPoints.length);

  // Hourly energy: kWh = kW × 1 hour
  const excessKwh = round1(series.reduce((s, p) => s + p.excessKwh, 0));
  const avoidableCostInr = Math.round(excessKwh * config.tariffInrPerKwh);

  let status: StatusLevel = statusFromPct(peakPct);
  if (status === 'normal' && overnightAvgKw > overnightExpectedMaxAvg + 3) {
    status = 'needs_look';
  } else if (status === 'normal' && excessKwh > 10) {
    status = 'watch';
  }

  const currentHourPoint =
    series[latestSample?.hourIndex ?? 0] ?? series[0];

  const summarySentence =
    peakPct >= 85
      ? `Its busiest hour reached ${peakPct}% of the sanctioned ${b.sanctionedKw} kW, with ${excessKwh.toFixed(0)} kWh (${formatInrInline(avoidableCostInr)}) above the expected hourly range.`
      : excessKwh > 0
        ? `Peak hourly load reached ${peakPct}% of the sanctioned ${b.sanctionedKw} kW, with ${excessKwh.toFixed(0)} kWh (${formatInrInline(avoidableCostInr)}) above the expected range over 24 hours.`
        : `Hourly demand stayed inside the expected range over 24 hours, peaking at ${peakPct}% of the sanctioned ${b.sanctionedKw} kW.`;

  const daytimePoints = series.filter((p) => !p.isOvernight);
  const summarizePeriod = (
    period: 'daytime' | 'overnight',
    label: string,
    hoursLabel: string,
    pts: typeof series
  ) => ({
    period,
    label,
    hoursLabel,
    avgKw: round1(
      pts.reduce((s, p) => s + p.actualKw, 0) / Math.max(1, pts.length)
    ),
    peakKw: round1(Math.max(...pts.map((p) => p.actualKw), 0)),
    normalHours: pts.filter((p) => p.rangeStatus === 'normal').length,
    elevatedHours: pts.filter((p) => p.rangeStatus === 'watch').length,
    highHours: pts.filter((p) => p.rangeStatus === 'needs_look').length,
  });

  return {
    id: b.id,
    name: b.name,
    transformerId: b.transformerId,
    transformerName,
    sanctionedKw: b.sanctionedKw,
    currentKw,
    peakKw,
    currentPct,
    peakPct,
    overnightAvgKw,
    expectedNowMinKw: currentHourPoint.expectedMinKw,
    expectedNowMaxKw: currentHourPoint.expectedMaxKw,
    excessKwh,
    avoidableCostInr,
    status,
    summarySentence,
    series,
    periodSummary: [
      summarizePeriod('daytime', 'Daytime', '06:00 – 22:00', daytimePoints),
      summarizePeriod('overnight', 'Overnight', '22:00 – 06:00', overnightPoints),
    ],
  };
}

function computeQualityCounts() {
  const pending = qualityFlagsStore.filter((f) => f.status === 'pending').length;
  const meterErrors = qualityFlagsStore.filter(
    (f) => f.status === 'meter_error'
  ).length;
  const realUseConfirmed = qualityFlagsStore.filter(
    (f) => f.status === 'real_use'
  ).length;
  const resolved = meterErrors + realUseConfirmed;
  const verified = Math.max(0, pipelineState.totalVerifiedReadings);
  const totalReadings = verified + pending + resolved;

  return {
    totalReadings,
    verified,
    flagged: pending,
    resolved,
    meterErrors,
    realUseConfirmed,
  };
}

function buildCampusMetaOrNull() {
  const hasAny =
    config.name.trim().length > 0 ||
    config.streetAddress.trim().length > 0 ||
    config.latLonBounds.trim().length > 0 ||
    buildingsStore.length > 0;
  if (!hasAny) return null;

  return {
    name: config.name.trim(),
    locality: config.locality.trim(),
    streetAddress: config.streetAddress.trim(),
    latLonBounds: config.latLonBounds.trim(),
    centerCoords: config.centerCoords.trim(),
    regionSpan: config.regionSpan.trim(),
    timezone: config.timezone,
    updatedAt: pipelineState.lastImportAt ?? new Date().toISOString(),
  };
}

function buildTransformersComputation() {
  const profiles = buildingsStore.map(computeBuildingProfile);
  const pf = config.assumedPowerFactor;

  return transformersStore.map((tx) => {
    const connected = profiles.filter((p) => p.transformerId === tx.id);
    const currentKw = round1(connected.reduce((s, p) => s + p.currentKw, 0));

    // Coincident hourly peak across connected buildings
    let peakKw = 0;
    for (let h = 0; h < 24; h += 1) {
      const hourSum = connected.reduce(
        (s, p) => s + (p.series[h]?.actualKw ?? 0),
        0
      );
      if (hourSum > peakKw) peakKw = hourSum;
    }
    peakKw = round1(peakKw);

    // Strictly kVA = kW / assumedPowerFactor
    const apparentKva = round1(computeApparentKva(currentKw, pf));
    const peakApparentKva = round1(computeApparentKva(peakKw, pf));
    const headroomKva = round1(Math.max(0, tx.ratedKva - peakApparentKva));
    const currentPct = roundPercent(apparentKva, tx.ratedKva);
    const peakPct = roundPercent(peakApparentKva, tx.ratedKva);
    const status = statusFromPct(peakPct);

    const buildings = connected.map((b) => ({
      id: b.id,
      name: b.name,
      currentKw: b.currentKw,
      apparentKva: round1(computeApparentKva(b.currentKw, pf)),
      peakKw: b.peakKw,
      sanctionedKw: b.sanctionedKw,
      sharePct: roundPercent(b.currentKw, currentKw),
      status: b.status,
    }));

    const note = `Estimated ${Math.round(peakApparentKva)} kVA peak of ${tx.ratedKva} kVA (${peakPct}% at assumed PF ${pf.toFixed(2)}), leaving ${Math.round(headroomKva)} kVA spare headroom.`;

    return {
      id: tx.id,
      name: tx.name,
      location: tx.location,
      ratedKva: tx.ratedKva,
      currentKw,
      apparentKva,
      peakKw,
      peakApparentKva,
      headroomKva,
      currentPct,
      peakPct,
      assumedPowerFactor: pf,
      powerFactorIsSimulated: true,
      status,
      note,
      buildings,
      buildingOverviewItems: connected.map((b) => ({
        id: b.id,
        name: b.name,
        transformerId: b.transformerId,
        transformerName: b.transformerName,
        currentKw: b.currentKw,
        peakKw: b.peakKw,
        sanctionedKw: b.sanctionedKw,
        loadPct: b.currentPct,
        peakPct: b.peakPct,
        excessKwh: b.excessKwh,
        avoidableCostInr: b.avoidableCostInr,
        status: b.status,
      })),
    };
  });
}

function buildOverviewResponse() {
  const campus = buildCampusMetaOrNull();
  const pf = config.assumedPowerFactor;

  if (buildingsStore.length === 0) {
    return {
      campus,
      support: config.support,
      summarySentence:
        'No hourly meter data has been imported yet — upload a meter CSV or connect your backend API in Settings.',
      tariffInrPerKwh: config.tariffInrPerKwh,
      assumedPowerFactor: pf,
      powerFactorIsSimulated: true,
      totalExcessKwh: 0,
      totalAvoidableCostInr: 0,
      keyMetrics: [],
      statusDistribution: [],
      checkFirst: [],
      buildingsByTransformer: [],
      buildings: [],
    };
  }

  const profiles = buildingsStore.map(computeBuildingProfile);
  const txDetails = buildTransformersComputation();

  const totalDemandKw = round1(profiles.reduce((s, b) => s + b.currentKw, 0));
  const totalExcessKwh = round1(profiles.reduce((s, b) => s + b.excessKwh, 0));
  const totalAvoidableCostInr = Math.round(
    totalExcessKwh * config.tariffInrPerKwh
  );

  const needsLookCount = profiles.filter((b) => b.status === 'needs_look').length;
  const watchCount = profiles.filter((b) => b.status === 'watch').length;
  const normalCount = profiles.filter((b) => b.status === 'normal').length;

  const busiestTx = [...txDetails].sort((a, b) => b.currentPct - a.currentPct)[0];

  const checkFirst = [...profiles]
    .filter((b) => b.status !== 'normal' || b.excessKwh > 0)
    .sort((a, b) => {
      const rankScore = (s: StatusLevel) =>
        s === 'needs_look' ? 3 : s === 'watch' ? 2 : 1;
      const diff = rankScore(b.status) - rankScore(a.status);
      if (diff !== 0) return diff;
      return b.avoidableCostInr - a.avoidableCostInr || b.peakPct - a.peakPct;
    })
    .slice(0, 8)
    .map((b, idx) => ({
      id: `chk-${b.id}`,
      rank: idx + 1,
      targetType: 'building' as const,
      buildingId: b.id,
      name: b.name,
      status: b.status,
      headlineMetric: `${Math.round(b.peakKw)} / ${Math.round(b.sanctionedKw)} kW peak (${b.peakPct}%)`,
      reason: b.summarySentence,
      excessKwh: b.excessKwh,
      avoidableCostInr: b.avoidableCostInr,
    }));

  const buildingsByTransformer = txDetails.map((tx) => ({
    transformerId: tx.id,
    transformerName: tx.name,
    ratedKva: tx.ratedKva,
    currentKw: tx.currentKw,
    apparentKva: tx.apparentKva,
    peakKw: tx.peakKw,
    peakApparentKva: tx.peakApparentKva,
    headroomKva: tx.headroomKva,
    assumedPowerFactor: tx.assumedPowerFactor,
    powerFactorIsSimulated: true,
    loadPct: tx.currentPct,
    peakPct: tx.peakPct,
    status: tx.status,
    buildings: tx.buildingOverviewItems,
  }));

  return {
    campus,
    support: config.support,
    summarySentence:
      needsLookCount > 0
        ? `${needsLookCount} of ${profiles.length} buildings need a look based on hourly readings, with an estimated ${formatInrInline(totalAvoidableCostInr)} in avoidable 24-hour excess cost.`
        : `All ${profiles.length} buildings stayed below peak alert thresholds over the latest 24 hourly readings.`,
    tariffInrPerKwh: config.tariffInrPerKwh,
    assumedPowerFactor: pf,
    powerFactorIsSimulated: true,
    totalExcessKwh,
    totalAvoidableCostInr,
    keyMetrics: [
      {
        id: 'demand',
        label: 'Campus demand right now',
        value: totalDemandKw,
        unit: 'kW',
        kind: 'power' as const,
        meaning: `Across all ${profiles.length} metered buildings (hourly)`,
      },
      {
        id: 'busiest-tx',
        label: 'Busiest transformer load',
        value: busiestTx ? busiestTx.currentPct : 0,
        unit: '%',
        kind: 'percent' as const,
        meaning: busiestTx
          ? `${busiestTx.name}: ${Math.round(busiestTx.apparentKva)} kVA est. of ${busiestTx.ratedKva} kVA (assumed PF ${pf.toFixed(2)})`
          : 'No transformers configured',
      },
      {
        id: 'avoidable-cost',
        label: 'Est. avoidable cost (24h)',
        value: totalAvoidableCostInr,
        unit: '₹',
        kind: 'currency_inr' as const,
        meaning: `${Math.round(totalExcessKwh)} kWh above expected range at ₹${config.tariffInrPerKwh.toFixed(2)}/kWh`,
      },
      {
        id: 'needs-look',
        label: 'Buildings to check',
        value: needsLookCount,
        unit: `of ${profiles.length}`,
        kind: 'count' as const,
        meaning: `${watchCount} on watch, ${normalCount} running normally`,
      },
    ],
    statusDistribution: [
      { status: 'normal' as const, label: 'Normal', count: normalCount },
      { status: 'watch' as const, label: 'Watch', count: watchCount },
      {
        status: 'needs_look' as const,
        label: 'Needs look',
        count: needsLookCount,
      },
    ],
    checkFirst,
    buildingsByTransformer,
    buildings: profiles.map((b) => ({
      id: b.id,
      name: b.name,
      transformerId: b.transformerId,
      transformerName: b.transformerName,
      currentKw: b.currentKw,
      peakKw: b.peakKw,
      sanctionedKw: b.sanctionedKw,
      loadPct: b.currentPct,
      peakPct: b.peakPct,
      excessKwh: b.excessKwh,
      avoidableCostInr: b.avoidableCostInr,
      status: b.status,
    })),
  };
}

function buildTransformersResponse() {
  const txDetails = buildTransformersComputation();
  const pf = config.assumedPowerFactor;

  if (txDetails.length === 0) {
    return {
      summarySentence:
        'No transformer load data is available yet — upload an hourly meter CSV or connect your API in Settings.',
      assumedPowerFactor: pf,
      powerFactorIsSimulated: true,
      totals: {
        ratedKva: 0,
        currentKw: 0,
        currentApparentKva: 0,
        peakKw: 0,
        peakApparentKva: 0,
        utilizationPct: 0,
        assumedPowerFactor: pf,
        tightestHeadroomKva: 0,
        tightestTransformerName: '',
      },
      transformers: [],
    };
  }

  const totalRatedKva = txDetails.reduce((s, t) => s + t.ratedKva, 0);
  const totalCurrentKw = round1(txDetails.reduce((s, t) => s + t.currentKw, 0));
  const totalCurrentKva = round1(computeApparentKva(totalCurrentKw, pf));
  const totalPeakKw = round1(txDetails.reduce((s, t) => s + t.peakKw, 0));
  const totalPeakKva = round1(computeApparentKva(totalPeakKw, pf));
  const tightest = [...txDetails].sort((a, b) => a.headroomKva - b.headroomKva)[0];
  const highestPeak = [...txDetails].sort((a, b) => b.peakPct - a.peakPct)[0];

  return {
    summarySentence: `${txDetails.length} campus transformers are supplying ${Math.round(totalCurrentKva)} kVA est. (from ${Math.round(totalCurrentKw)} kW at assumed PF ${pf.toFixed(2)}); ${highestPeak.name} reached ${highestPeak.peakPct}% of rated kVA at peak.`,
    assumedPowerFactor: pf,
    powerFactorIsSimulated: true,
    totals: {
      ratedKva: totalRatedKva,
      currentKw: totalCurrentKw,
      currentApparentKva: totalCurrentKva,
      peakKw: totalPeakKw,
      peakApparentKva: totalPeakKva,
      utilizationPct: roundPercent(totalCurrentKva, totalRatedKva),
      assumedPowerFactor: pf,
      tightestHeadroomKva: tightest.headroomKva,
      tightestTransformerName: tightest.name,
    },
    transformers: txDetails.map(
      ({ buildingOverviewItems: _omit, ...rest }) => rest
    ),
  };
}

function buildQualityFlagsResponse() {
  const counts = computeQualityCounts();

  if (counts.totalReadings === 0 && qualityFlagsStore.length === 0) {
    return {
      summarySentence:
        'No hourly meter readings have been imported yet — use Import CSV to load BDG2 readings for quality checks.',
      counts,
      issueBreakdown: [],
      flags: [],
    };
  }

  const verifiedPct =
    counts.totalReadings > 0
      ? ((counts.verified / counts.totalReadings) * 100).toFixed(1)
      : '0.0';

  const issueCounts = new Map<string, number>();
  for (const flag of qualityFlagsStore) {
    if (flag.status === 'pending') {
      issueCounts.set(
        flag.issueType,
        (issueCounts.get(flag.issueType) ?? 0) + 1
      );
    }
  }
  const issueBreakdown = Array.from(issueCounts.entries())
    .map(([issueType, count]) => ({ issueType, count }))
    .sort((a, b) => b.count - a.count);

  const summarySentence =
    counts.flagged === 0
      ? `${verifiedPct}% of hourly meter readings were verified automatically, and no flagged readings are waiting for review.`
      : `${verifiedPct}% of hourly meter readings were verified automatically; ${counts.flagged} flagged ${counts.flagged === 1 ? 'reading is' : 'readings are'} waiting for your review.`;

  return {
    summarySentence,
    counts,
    issueBreakdown,
    flags: qualityFlagsStore,
  };
}

function buildSettingsResponse() {
  return {
    campus: {
      name: config.name,
      locality: config.locality,
      streetAddress: config.streetAddress,
      latLonBounds: config.latLonBounds,
      centerCoords: config.centerCoords,
      regionSpan: config.regionSpan,
    },
    tariffInrPerKwh: config.tariffInrPerKwh,
    timezone: config.timezone,
    assumedPowerFactor: config.assumedPowerFactor,
    powerFactorIsSimulated: true,
    buildingSanctionedKw: buildingsStore.map((b) => ({
      id: b.id,
      name: b.name,
      sanctionedKw: b.sanctionedKw,
    })),
    transformerRatedKva: transformersStore.map((t) => ({
      id: t.id,
      name: t.name,
      ratedKva: t.ratedKva,
    })),
    pipeline: {
      dataSource: pipelineState.dataSource,
      lastImportAt: pipelineState.lastImportAt,
      granularity: pipelineState.granularity,
      importedRows: pipelineState.importedRows,
      buildingCount: buildingsStore.length,
      transformerCount: transformersStore.length,
    },
  };
}

function ingestHourlyCsvText(csvText: string) {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one hourly reading row.');
  }

  const headers = parseCsvLine(lines[0]);
  const lowerHeaders = headers.map((h) => h.toLowerCase());

  const tsIdx = lowerHeaders.findIndex((h) =>
    ['timestamp', 'time', 'datetime', 'date', 'hour'].includes(h)
  );
  if (tsIdx === -1) {
    throw new Error('CSV header must contain a "timestamp" column.');
  }

  // Detect long format vs wide BDG2 format
  const bldgNameIdx = lowerHeaders.findIndex((h) =>
    ['building_name', 'building', 'building_id', 'meter_id', 'site_building'].includes(h)
  );
  const valIdx = lowerHeaders.findIndex((h) =>
    ['kw', 'meter_reading', 'power_kw', 'value', 'demand_kw', 'kwh'].includes(h)
  );
  const txIdx = lowerHeaders.findIndex((h) =>
    ['transformer_name', 'transformer', 'transformer_id'].includes(h)
  );

  const isLongFormat = bldgNameIdx !== -1 && valIdx !== -1;

  const samplesByBuilding = new Map<
    string,
    { name: string; transformerName: string; samples: HourlySample[] }
  >();

  let importedRows = 0;
  let skippedRows = 0;

  if (isLongFormat) {
    for (let i = 1; i < lines.length; i += 1) {
      const cells = parseCsvLine(lines[i]);
      const tsParsed = parseHourlyIsoTimestamp(cells[tsIdx] ?? '');
      const bName = (cells[bldgNameIdx] ?? '').trim();
      const rawVal = Number(cells[valIdx]);

      if (!tsParsed || !bName || !Number.isFinite(rawVal)) {
        skippedRows += 1;
        continue;
      }

      const bId = slugifyId(bName, 'bldg');
      const txName =
        txIdx !== -1 && cells[txIdx]?.trim()
          ? cells[txIdx].trim()
          : 'Main transformer 1';

      let entry = samplesByBuilding.get(bId);
      if (!entry) {
        entry = { name: bName, transformerName: txName, samples: [] };
        samplesByBuilding.set(bId, entry);
      }
      entry.samples.push({
        timestamp: tsParsed.iso,
        hourIndex: tsParsed.hourIndex,
        kw: rawVal,
      });
      importedRows += 1;
    }
  } else {
    // Wide BDG2 format: timestamp, Building1, Building2, ...
    const buildingCols = headers
      .map((name, index) => ({ name: name.trim(), index }))
      .filter((col) => col.index !== tsIdx && col.name.length > 0);

    if (buildingCols.length === 0) {
      throw new Error('CSV must include at least one building power column.');
    }

    const totalCols = buildingCols.length;
    const txGroupCount = totalCols <= 3 ? 1 : totalCols <= 6 ? 2 : 3;

    for (let i = 1; i < lines.length; i += 1) {
      const cells = parseCsvLine(lines[i]);
      const tsParsed = parseHourlyIsoTimestamp(cells[tsIdx] ?? '');
      if (!tsParsed) {
        skippedRows += 1;
        continue;
      }

      buildingCols.forEach((col, colPos) => {
        const rawCell = cells[col.index];
        if (rawCell === undefined || rawCell === '') {
          skippedRows += 1;
          return;
        }
        const rawVal = Number(rawCell);
        if (!Number.isFinite(rawVal)) {
          skippedRows += 1;
          return;
        }

        const bId = slugifyId(col.name, 'bldg');
        const txNum = (colPos % txGroupCount) + 1;
        const txName = `Transformer ${txNum}`;
        let entry = samplesByBuilding.get(bId);
        if (!entry) {
          entry = { name: col.name, transformerName: txName, samples: [] };
          samplesByBuilding.set(bId, entry);
        }
        entry.samples.push({
          timestamp: tsParsed.iso,
          hourIndex: tsParsed.hourIndex,
          kw: rawVal,
        });
        importedRows += 1;
      });
    }
  }

  if (importedRows === 0 || samplesByBuilding.size === 0) {
    throw new Error('No valid hourly readings were found in the uploaded CSV.');
  }

  // Preserve any existing configured sanctionedKw / ratedKva where IDs match
  const prevSanctioned = new Map(
    buildingsStore.map((b) => [b.id, b.sanctionedKw])
  );
  const prevTxRated = new Map(
    transformersStore.map((t) => [t.id, t.ratedKva])
  );

  const txMap = new Map<string, StoredTransformer>();
  const nextBuildings: StoredBuilding[] = [];

  for (const [bId, entry] of samplesByBuilding.entries()) {
    const txId = slugifyId(entry.transformerName, 'tx');
    if (!txMap.has(txId)) {
      txMap.set(txId, {
        id: txId,
        name: entry.transformerName,
        location: '',
        ratedKva: prevTxRated.get(txId) ?? 0,
      });
    }

    const positiveVals = entry.samples
      .map((s) => s.kw)
      .filter((v) => Number.isFinite(v) && v >= 0);
    const maxObserved = Math.max(...positiveVals, 10);
    const inferredSanctioned = Math.max(10, Math.ceil((maxObserved * 1.15) / 5) * 5);

    nextBuildings.push({
      id: bId,
      name: entry.name,
      transformerId: txId,
      sanctionedKw: prevSanctioned.get(bId) ?? inferredSanctioned,
      samples: entry.samples,
    });
  }

  // Estimate initial rated kVA for any newly discovered transformer if not configured yet
  for (const tx of txMap.values()) {
    if (tx.ratedKva <= 0) {
      const sumSanctioned = nextBuildings
        .filter((b) => b.transformerId === tx.id)
        .reduce((s, b) => s + b.sanctionedKw, 0);
      const estKva = computeApparentKva(sumSanctioned, config.assumedPowerFactor);
      tx.ratedKva = Math.max(50, Math.ceil((estKva * 1.1) / 10) * 10);
    }
  }

  // Generate real hourly quality flags from imported samples
  const nextFlags: QualityFlagRecord[] = [];
  let flagSeq = 1;

  for (const b of nextBuildings) {
    const sorted = [...b.samples].sort((a, c) =>
      a.timestamp.localeCompare(c.timestamp)
    );
    let zeroStreak = 0;

    for (const s of sorted) {
      if (nextFlags.length >= 40) break;

      if (s.kw < 0) {
        nextFlags.push({
          id: `flag-${flagSeq++}`,
          buildingId: b.id,
          buildingName: b.name,
          meterId: b.id.toUpperCase(),
          timestamp: s.timestamp,
          value: round1(s.kw),
          unit: 'kW',
          issueType: 'Negative demand reading',
          reason: `Reported ${round1(s.kw)} kW at ${String(s.hourIndex).padStart(2, '0')}:00 without export metering.`,
          status: 'pending',
        });
      } else if (s.kw === 0) {
        zeroStreak += 1;
        if (zeroStreak === 3) {
          nextFlags.push({
            id: `flag-${flagSeq++}`,
            buildingId: b.id,
            buildingName: b.name,
            meterId: b.id.toUpperCase(),
            timestamp: s.timestamp,
            value: 0,
            unit: 'kW',
            issueType: 'Zero reading streak',
            reason: `Stuck at 0.0 kW for 3 or more consecutive hourly intervals ending at ${String(s.hourIndex).padStart(2, '0')}:00.`,
            status: 'pending',
          });
        }
      } else {
        zeroStreak = 0;
        if (s.kw > b.sanctionedKw * 1.25) {
          nextFlags.push({
            id: `flag-${flagSeq++}`,
            buildingId: b.id,
            buildingName: b.name,
            meterId: b.id.toUpperCase(),
            timestamp: s.timestamp,
            value: round1(s.kw),
            unit: 'kW',
            issueType: 'Out-of-range spike',
            reason: `Hourly reading reached ${round1(s.kw)} kW against sanctioned ${b.sanctionedKw} kW.`,
            status: 'pending',
          });
        }
      }
    }
  }

  buildingsStore = nextBuildings;
  transformersStore = Array.from(txMap.values());
  qualityFlagsStore = nextFlags;

  const nowIso = new Date().toISOString();
  pipelineState.dataSource = 'Uploaded meter CSV';
  pipelineState.lastImportAt = nowIso;
  pipelineState.importedRows = importedRows;
  pipelineState.totalVerifiedReadings = Math.max(0, importedRows - nextFlags.length);

  return {
    ok: true,
    importedRows,
    skippedRows,
    buildingCount: buildingsStore.length,
    transformerCount: transformersStore.length,
    lastImportAt: nowIso,
    message: `Imported ${importedRows.toLocaleString()} hourly readings across ${buildingsStore.length} ${buildingsStore.length === 1 ? 'building' : 'buildings'}${skippedRows > 0 ? ` (${skippedRows} skipped)` : ''}.`,
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB limit
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mimeOk =
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'text/plain';
    if (ext === '.csv' || mimeOk) {
      cb(null, true);
    } else {
      cb(new Error('Only .csv meter files are accepted.'));
    }
  },
});

function registerApiRoutes(app: express.Express, prefix: string) {
  app.get(`${prefix}/overview`, (_req, res) => {
    res.json(buildOverviewResponse());
  });

  app.get(`${prefix}/buildings/:id/series`, (req, res) => {
    const rawId = req.params.id;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
      res.status(400).json({ error: 'Invalid building identifier.' });
      return;
    }
    const stored = buildingsStore.find((b) => b.id === rawId);
    if (!stored) {
      res.status(404).json({ error: `Building "${rawId}" was not found.` });
      return;
    }
    const profile = computeBuildingProfile(stored);
    res.json({
      building: {
        id: profile.id,
        name: profile.name,
        transformerId: profile.transformerId,
        transformerName: profile.transformerName,
        sanctionedKw: profile.sanctionedKw,
        currentKw: profile.currentKw,
        peakKw: profile.peakKw,
        currentPct: profile.currentPct,
        peakPct: profile.peakPct,
        overnightAvgKw: profile.overnightAvgKw,
        expectedNowMinKw: profile.expectedNowMinKw,
        expectedNowMaxKw: profile.expectedNowMaxKw,
        excessKwh: profile.excessKwh,
        avoidableCostInr: profile.avoidableCostInr,
        tariffInrPerKwh: config.tariffInrPerKwh,
        assumedPowerFactor: config.assumedPowerFactor,
        powerFactorIsSimulated: true,
        status: profile.status,
        summarySentence: profile.summarySentence,
      },
      series: profile.series,
      periodSummary: profile.periodSummary,
    });
  });

  app.get(`${prefix}/transformers`, (_req, res) => {
    res.json(buildTransformersResponse());
  });

  app.get(`${prefix}/quality/flags`, (_req, res) => {
    res.json(buildQualityFlagsResponse());
  });

  app.post(`${prefix}/quality/review`, (req, res) => {
    const body = req.body as { id?: unknown; decision?: unknown } | undefined;
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const decision = body?.decision;

    if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      res.status(400).json({ error: 'A valid reading id is required.' });
      return;
    }
    if (decision !== 'meter_error' && decision !== 'real_use') {
      res.status(400).json({
        error: 'Decision must be either "meter_error" or "real_use".',
      });
      return;
    }

    const flag = qualityFlagsStore.find((f) => f.id === id);
    if (!flag) {
      res.status(404).json({ error: 'Flagged reading not found.' });
      return;
    }

    flag.status = decision;
    flag.reviewedAt = new Date().toISOString();

    const message =
      decision === 'meter_error'
        ? `Marked reading from ${flag.buildingName} as a meter error and excluded it from load totals.`
        : `Kept reading from ${flag.buildingName} as real building use.`;

    res.json({
      ok: true,
      flag,
      counts: computeQualityCounts(),
      message,
    });
  });

  app.get(`${prefix}/settings`, (_req, res) => {
    res.json(buildSettingsResponse());
  });

  app.put(`${prefix}/settings`, (req, res) => {
    const body = req.body as {
      campus?: Record<string, unknown>;
      tariffInrPerKwh?: unknown;
      timezone?: unknown;
      assumedPowerFactor?: unknown;
      buildingSanctionedKw?: unknown;
      transformerRatedKva?: unknown;
    } | undefined;

    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Settings payload is required.' });
      return;
    }

    if (body.tariffInrPerKwh !== undefined) {
      const tariff = Number(body.tariffInrPerKwh);
      if (!Number.isFinite(tariff) || tariff < 0 || tariff > 500) {
        res.status(400).json({
          error: 'Electricity tariff must be between ₹0 and ₹500 per kWh.',
        });
        return;
      }
      config.tariffInrPerKwh = Math.round(tariff * 100) / 100;
    }

    if (body.assumedPowerFactor !== undefined) {
      const pf = Number(body.assumedPowerFactor);
      if (!Number.isFinite(pf) || pf < 0.5 || pf > 1.0) {
        res.status(400).json({
          error: 'Assumed power factor must be between 0.50 and 1.00.',
        });
        return;
      }
      config.assumedPowerFactor = Math.round(pf * 100) / 100;
    }

    if (body.timezone !== undefined) {
      const tz = typeof body.timezone === 'string' ? body.timezone.trim() : '';
      if (!tz || tz.length > 64 || !isValidTimeZone(tz)) {
        res.status(400).json({ error: 'Enter a valid IANA timezone identifier.' });
        return;
      }
      config.timezone = tz;
    }

    if (body.campus && typeof body.campus === 'object') {
      const readStr = (v: unknown, max = 140) =>
        typeof v === 'string' ? v.trim().slice(0, max) : undefined;
      const cName = readStr(body.campus.name);
      const cLocality = readStr(body.campus.locality);
      const cAddress = readStr(body.campus.streetAddress, 200);
      const cBounds = readStr(body.campus.latLonBounds, 140);
      const cCenter = readStr(body.campus.centerCoords, 100);
      const cSpan = readStr(body.campus.regionSpan, 80);

      if (cName !== undefined) config.name = cName;
      if (cLocality !== undefined) config.locality = cLocality;
      if (cAddress !== undefined) config.streetAddress = cAddress;
      if (cBounds !== undefined) config.latLonBounds = cBounds;
      if (cCenter !== undefined) config.centerCoords = cCenter;
      if (cSpan !== undefined) config.regionSpan = cSpan;
    }

    if (Array.isArray(body.buildingSanctionedKw)) {
      for (const item of body.buildingSanctionedKw) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' ? item.id : '';
        const sanctioned = Number(item.sanctionedKw);
        if (!id || !Number.isFinite(sanctioned) || sanctioned <= 0 || sanctioned > 100000) {
          res.status(400).json({
            error: 'Each building sanctioned load must be a positive kW value.',
          });
          return;
        }
        const target = buildingsStore.find((b) => b.id === id);
        if (target) {
          target.sanctionedKw = Math.round(sanctioned * 10) / 10;
        }
      }
    }

    if (Array.isArray(body.transformerRatedKva)) {
      for (const item of body.transformerRatedKva) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' ? item.id : '';
        const rated = Number(item.ratedKva);
        if (!id || !Number.isFinite(rated) || rated <= 0 || rated > 500000) {
          res.status(400).json({
            error: 'Each transformer capacity must be a positive kVA value.',
          });
          return;
        }
        const target = transformersStore.find((t) => t.id === id);
        if (target) {
          target.ratedKva = Math.round(rated * 10) / 10;
        }
      }
    }

    res.json(buildSettingsResponse());
  });

  app.post(`${prefix}/ingest/csv`, (req, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        const msg =
          err instanceof Error ? err.message : 'Could not read uploaded CSV file.';
        res.status(400).json({ error: msg });
        return;
      }
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Select a CSV file before uploading.' });
        return;
      }

      try {
        const csvText = req.file.buffer.toString('utf8');
        const result = ingestHourlyCsvText(csvText);
        res.json(result);
      } catch (parseErr) {
        res.status(400).json({
          error:
            parseErr instanceof Error
              ? parseErr.message
              : 'Could not parse hourly meter readings from CSV.',
        });
      }
    });
  });
}

async function startServer() {
  const app = express();
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  const backendUrl = (process.env.BACKEND_URL ?? '').trim().replace(/\/+$/, '');

  app.disable('x-powered-by');

  if (backendUrl) {
    const apiPrefixes = [
      '/overview',
      '/buildings',
      '/transformers',
      '/quality',
      '/settings',
      '/ingest',
      '/api',
    ];
    app.use(async (req, res, next) => {
      const matchesApi = apiPrefixes.some(
        (p) => req.path === p || req.path.startsWith(`${p}/`)
      );
      if (!matchesApi) {
        next();
        return;
      }

      try {
        const chunks: Buffer[] = [];
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
        }
        const headers: Record<string, string> = {};
        if (req.headers['content-type']) {
          headers['content-type'] = String(req.headers['content-type']);
        }
        if (req.headers.accept) {
          headers.accept = String(req.headers.accept);
        }

        const upstream = await fetch(`${backendUrl}${req.originalUrl}`, {
          method: req.method,
          headers,
          body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
        });

        const text = await upstream.text();
        const contentType = upstream.headers.get('content-type');
        if (contentType) {
          res.setHeader('content-type', contentType);
        }
        res.status(upstream.status).send(text);
      } catch {
        res.status(502).json({
          error: `Could not reach Python backend at ${backendUrl}. Ensure uvicorn is running.`,
        });
      }
    });
  } else {
    app.use(express.json({ limit: '128kb' }));
    registerApiRoutes(app, '');
    registerApiRoutes(app, '/api');
  }

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Campus Energy Desk listening on http://0.0.0.0:${port}`);
  });
}

startServer();
