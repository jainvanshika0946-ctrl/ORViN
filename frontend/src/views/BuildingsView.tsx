import { RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BuildingSeriesChart } from '../components/charts/BuildingSeriesChart';
import { HourlyDistributionChart } from '../components/charts/HourlyDistributionChart';
import { StateNotice } from '../components/StateNotice';
import { StatusLabel } from '../components/StatusLabel';
import { fetchBuildingSeries } from '../services/api';
import type {
  BuildingOverviewItem,
  BuildingSeriesResponse,
  DisplayPreferences,
} from '../types/energy';
import {
  formatHourLabel,
  formatInr,
  formatKwh,
  formatPercent,
  formatPower,
  formatPowerNumber,
  formatTariffInr,
  roundPercent,
  STATUS_LABELS,
} from '../utils/format';

interface BuildingsViewProps {
  apiBaseUrl: string;
  buildings: BuildingOverviewItem[];
  selectedBuildingId: string | null;
  onSelectBuilding: (buildingId: string) => void;
  tariffInrPerKwh: number;
  assumedPowerFactor: number;
  prefs: DisplayPreferences;
  onOpenSettings: () => void;
}

export function BuildingsView({
  apiBaseUrl,
  buildings,
  selectedBuildingId,
  onSelectBuilding,
  tariffInrPerKwh,
  assumedPowerFactor,
  prefs,
  onOpenSettings,
}: BuildingsViewProps) {
  const activeId = selectedBuildingId ?? buildings[0]?.id ?? null;

  const [data, setData] = useState<BuildingSeriesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [faultKw, setFaultKw] = useState<number>(0);
  const [primaryMode, setPrimaryMode] = useState<'chart' | 'table'>('chart');
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => {
    if (!activeId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchBuildingSeries(apiBaseUrl, activeId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : `Could not load building load profile from /buildings/${activeId}/series — check your connection in Settings.`
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, activeId, reloadNonce]);

  const effectiveTariff = data?.building.tariffInrPerKwh ?? tariffInrPerKwh;
  const effectivePf = data?.building.assumedPowerFactor ?? assumedPowerFactor;

  const simulationImpact = useMemo(() => {
    if (!data) {
      return {
        overnightWasteKwh: 0,
        overnightCostInr: 0,
        monthlyCostInr: 0,
        simulatedPeakKw: 0,
        simulatedPeakPct: 0,
        simulatedOvernightAvgKw: 0,
      };
    }
    // Hourly BDG2 intervals: 1 kW over 1 hour = 1 kWh
    const overnightHours = data.series.filter((p) => p.isOvernight).length;
    const overnightWasteKwh = faultKw * overnightHours;
    const overnightCostInr = overnightWasteKwh * effectiveTariff;
    const monthlyCostInr = overnightCostInr * 30;
    const simulatedPeakKw = data.series.reduce((maxVal, p) => {
      const val = p.isOvernight ? p.actualKw + faultKw : p.actualKw;
      return Math.max(maxVal, val);
    }, 0);
    const simulatedPeakPct = roundPercent(
      simulatedPeakKw,
      data.building.sanctionedKw
    );
    const simulatedOvernightAvgKw = Number(
      (data.building.overnightAvgKw + faultKw).toFixed(1)
    );
    return {
      overnightWasteKwh,
      overnightCostInr,
      monthlyCostInr,
      simulatedPeakKw,
      simulatedPeakPct,
      simulatedOvernightAvgKw,
    };
  }, [data, faultKw, effectiveTariff]);

  if (!activeId && buildings.length === 0) {
    return (
      <div className="p-5 space-y-3">
        <header className="flex items-start justify-between gap-4">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Buildings
          </h1>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-1.5 text-[13px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Import CSV or configure API
          </button>
        </header>
        <StateNotice
          kind="empty"
          message="No buildings have been loaded yet — import an hourly meter CSV or connect your backend API in Settings."
        />
      </div>
    );
  }

  const currentPct = data
    ? roundPercent(data.building.currentKw, data.building.sanctionedKw)
    : 0;
  const peakPct = data
    ? roundPercent(data.building.peakKw, data.building.sanctionedKw)
    : 0;

  // Compute excess kWh from series if API omitted it (kWh = kW × 1h)
  const excessKwh = data
    ? Number.isFinite(data.building.excessKwh)
      ? data.building.excessKwh
      : data.series.reduce(
          (s, p) => s + Math.max(0, p.actualKw - p.expectedMaxKw),
          0
        )
    : 0;
  const avoidableCostInr = data
    ? Number.isFinite(data.building.avoidableCostInr)
      ? data.building.avoidableCostInr
      : Math.round(excessKwh * effectiveTariff)
    : 0;

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      {/* Top header + Building selector */}
      <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
              Buildings
            </h1>
            {data && <StatusLabel status={data.building.status} />}
            {data && (
              <span className="text-[13px] text-[var(--text-muted)]">
                Fed by {data.building.transformerName}
              </span>
            )}
          </div>
          {data && (
            <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
              {data.building.summarySentence}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label
            htmlFor="building-selector"
            className="text-[13px] text-[var(--text-muted)] whitespace-nowrap"
          >
            Building
          </label>
          <select
            id="building-selector"
            value={activeId ?? ''}
            onChange={(e) => {
              onSelectBuilding(e.target.value);
              setFaultKw(0);
            }}
            className="px-3 py-1.5 text-[14px] font-medium rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] cursor-pointer min-w-[200px]"
          >
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({STATUS_LABELS[b.status]})
              </option>
            ))}
          </select>
        </div>
      </header>

      {loading && !data ? (
        <StateNotice
          kind="loading"
          message={`Loading 24-hour hourly load profile from /buildings/${activeId}/series...`}
        />
      ) : error && !data ? (
        <StateNotice
          kind="error"
          message={error}
          onRetry={() => setReloadNonce((n) => n + 1)}
          onOpenSettings={onOpenSettings}
        />
      ) : data ? (
        <>
          {/* Plain-language summary strip including excess kWh & avoidable cost in ₹ */}
          <section
            aria-label="Selected building metrics"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)] shrink-0"
          >
            <div className="px-4 py-2.5">
              <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
                {formatPower(data.building.currentKw, prefs, effectivePf)}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                Latest hourly demand
              </div>
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {formatPercent(currentPct)} of sanctioned{' '}
                {formatPower(data.building.sanctionedKw, prefs, effectivePf)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
                {formatPower(
                  faultKw > 0
                    ? simulationImpact.simulatedPeakKw
                    : data.building.peakKw,
                  prefs,
                  effectivePf
                )}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                {faultKw > 0 ? 'Peak hour (simulated)' : 'Busiest hour (24h)'}
              </div>
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {faultKw > 0
                  ? `${formatPercent(simulationImpact.simulatedPeakPct)} of sanctioned limit`
                  : `${formatPercent(peakPct)} of sanctioned limit`}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
                {formatInr(avoidableCostInr)}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                Est. avoidable cost (24h)
              </div>
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {formatKwh(excessKwh, prefs.decimals)} excess at{' '}
                {formatTariffInr(effectiveTariff)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div
                className="text-[20px] font-semibold tabular-nums leading-tight"
                style={{
                  color:
                    faultKw > 0 ? 'var(--chart-sim)' : 'var(--text-primary)',
                }}
              >
                {formatPower(
                  faultKw > 0
                    ? simulationImpact.simulatedOvernightAvgKw
                    : data.building.overnightAvgKw,
                  prefs,
                  effectivePf
                )}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                {faultKw > 0
                  ? 'Overnight average (simulated)'
                  : 'Overnight average'}
              </div>
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                22:00 – 06:00 · Expected now{' '}
                {formatPowerNumber(
                  data.building.expectedNowMinKw,
                  prefs,
                  effectivePf
                )}
                –{formatPower(data.building.expectedNowMaxKw, prefs, effectivePf)}
              </div>
            </div>
          </section>

          {/* Interactive "Simulate overnight fault" control panel */}
          <section
            aria-label="Simulate overnight fault"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] px-4 py-2.5 shrink-0 space-y-2"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
                <label
                  htmlFor="overnight-fault-slider"
                  className="text-[14px] font-semibold text-[var(--text-primary)] whitespace-nowrap"
                >
                  Simulate overnight fault
                </label>
                <div className="flex items-center gap-3 flex-1 min-w-[180px] max-w-[300px]">
                  <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                    0
                  </span>
                  <input
                    id="overnight-fault-slider"
                    type="range"
                    min={0}
                    max={25}
                    step={1}
                    value={faultKw}
                    onChange={(e) => setFaultKw(Number(e.target.value))}
                    className="desk-slider w-full"
                    aria-valuetext={`Plus ${faultKw} kilowatts overnight baseline load`}
                  />
                  <span className="text-[12px] tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                    +25 kW
                  </span>
                </div>
                <span
                  className="text-[14px] font-semibold tabular-nums whitespace-nowrap"
                  style={{
                    color:
                      faultKw > 0 ? 'var(--chart-sim)' : 'var(--text-secondary)',
                  }}
                >
                  +{faultKw} kW
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] tabular-nums text-[var(--text-secondary)] shrink-0">
                <span>
                  Simulated extra:{' '}
                  <strong className="text-[var(--text-primary)]">
                    +{simulationImpact.overnightWasteKwh} kWh/night
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-[var(--text-primary)]">
                    +{formatInr(simulationImpact.overnightCostInr)}/night
                  </strong>{' '}
                  (+{formatInr(simulationImpact.monthlyCostInr)}/month)
                </span>
                {faultKw > 0 && (
                  <button
                    type="button"
                    onClick={() => setFaultKw(0)}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            {faultKw > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="px-3 py-1.5 rounded-[4px] border text-[13px] font-medium"
                style={{
                  backgroundColor: 'var(--status-watch-bg)',
                  borderColor: 'var(--status-watch)',
                  color: 'var(--status-watch)',
                }}
              >
                Simulated overnight fault active (+{faultKw} kW) — preview only,
                not live meter data. Estimated extra cost calculated at{' '}
                {formatTariffInr(effectiveTariff)} across hourly overnight
                intervals.
              </div>
            )}
          </section>

          {/* Main split workspace: Primary time-series chart + Secondary range chart & accessible hourly table */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:flex-1 lg:min-h-0">
            <div className="lg:col-span-8 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col lg:min-h-0">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Actual vs. expected hourly power (24 hours)
                </h2>
                <div
                  role="group"
                  aria-label="Primary view mode"
                  className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
                >
                  <button
                    type="button"
                    onClick={() => setPrimaryMode('chart')}
                    className={`px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryMode === 'chart'
                        ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                        : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    Chart view
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrimaryMode('table')}
                    className={`px-2.5 py-1 border-l border-[var(--border-hairline)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryMode === 'table'
                        ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                        : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    Full data table
                  </button>
                </div>
              </div>

              {primaryMode === 'chart' ? (
                <div className="flex-1 min-h-0">
                  <BuildingSeriesChart
                    buildingName={data.building.name}
                    series={data.series}
                    sanctionedKw={data.building.sanctionedKw}
                    assumedPowerFactor={effectivePf}
                    faultKw={faultKw}
                    prefs={prefs}
                  />
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto desk-scroll border-t border-[var(--border-hairline)]">
                  <HourlyReadingsTable
                    series={data.series}
                    assumedPowerFactor={effectivePf}
                    faultKw={faultKw}
                    prefs={prefs}
                  />
                </div>
              )}
            </div>

            <div className="lg:col-span-4 flex flex-col gap-3 lg:min-h-0">
              <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 shrink-0">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)] mb-2.5">
                  Daytime vs. overnight load ranges
                </h2>
                <HourlyDistributionChart
                  series={data.series}
                  sanctionedKw={data.building.sanctionedKw}
                  powerFactor={effectivePf}
                  faultKw={faultKw}
                  prefs={prefs}
                />
              </div>

              <div className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:flex-1 lg:min-h-0 max-h-[280px] lg:max-h-none">
                <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex items-baseline justify-between gap-2 shrink-0">
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Hourly readings (HH:00)
                  </h2>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    {faultKw > 0 ? 'Includes preview' : '1h = 1 kWh/kW'}
                  </span>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto desk-scroll">
                  <HourlyReadingsTable
                    series={data.series}
                    assumedPowerFactor={effectivePf}
                    faultKw={faultKw}
                    prefs={prefs}
                    compact
                  />
                </div>
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

interface HourlyReadingsTableProps {
  series: BuildingSeriesResponse['series'];
  assumedPowerFactor: number;
  faultKw: number;
  prefs: DisplayPreferences;
  compact?: boolean;
}

function HourlyReadingsTable({
  series,
  assumedPowerFactor,
  faultKw,
  prefs,
  compact = false,
}: HourlyReadingsTableProps) {
  const unitLabel = prefs.powerUnit === 'kVA' ? 'kVA est.' : 'kW';

  return (
    <table className="w-full text-left border-collapse text-[13px]">
      <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
        <tr>
          <th scope="col" className="py-1.5 pl-3 pr-2 font-medium">
            Hour
          </th>
          <th scope="col" className="py-1.5 px-2 font-medium text-right">
            Actual
          </th>
          {faultKw > 0 && (
            <th
              scope="col"
              className="py-1.5 px-2 font-medium text-right"
              style={{ color: 'var(--chart-sim)' }}
            >
              Sim.
            </th>
          )}
          <th scope="col" className="py-1.5 px-2 font-medium text-right">
            Expected
          </th>
          {!compact && (
            <th scope="col" className="py-1.5 pl-2 pr-3 font-medium">
              Range
            </th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--border-hairline)] tabular-nums">
        {series.map((p) => {
          const simVal = p.isOvernight ? p.actualKw + faultKw : p.actualKw;
          return (
            <tr key={p.hourIndex} className="hover:bg-[var(--bg-hover)]">
              <td className="py-1.5 pl-3 pr-2 text-[var(--text-secondary)] whitespace-nowrap">
                {formatHourLabel(p.hourIndex, prefs.timeFormat)}
              </td>
              <td className="py-1.5 px-2 text-right font-medium text-[var(--text-primary)] whitespace-nowrap">
                {formatPower(p.actualKw, prefs, assumedPowerFactor)}
              </td>
              {faultKw > 0 && (
                <td
                  className="py-1.5 px-2 text-right font-medium whitespace-nowrap"
                  style={{
                    color: p.isOvernight
                      ? 'var(--chart-sim)'
                      : 'var(--text-muted)',
                  }}
                >
                  {formatPower(simVal, prefs, assumedPowerFactor)}
                </td>
              )}
              <td className="py-1.5 px-2 text-right text-[var(--text-muted)] whitespace-nowrap">
                {formatPowerNumber(p.expectedMinKw, prefs, assumedPowerFactor)}–
                {formatPowerNumber(p.expectedMaxKw, prefs, assumedPowerFactor)}{' '}
                {unitLabel}
              </td>
              {!compact && (
                <td className="py-1.5 pl-2 pr-3 whitespace-nowrap">
                  <StatusLabel status={p.rangeStatus} />
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
