export type StatusLevel = 'normal' | 'watch' | 'needs_look';

export type NavTab =
  | 'overview'
  | 'buildings'
  | 'transformers'
  | 'quality'
  | 'settings'
  | 'help';

export interface CampusMeta {
  name: string;
  locality: string;
  streetAddress: string;
  latLonBounds: string;
  centerCoords: string;
  regionSpan: string;
  timezone: string;
  updatedAt: string;
}

export interface SupportContact {
  team: string;
  email: string;
  phone: string;
  hours: string;
  office: string;
}

export interface KeyMetric {
  id: string;
  label: string;
  value: number;
  unit: string;
  meaning: string;
  kind?: 'power' | 'percent' | 'count' | 'currency_inr' | 'energy_kwh';
}

export interface StatusCount {
  status: StatusLevel;
  label: string;
  count: number;
}

export interface CheckFirstItem {
  id: string;
  rank: number;
  targetType: 'building' | 'transformer';
  buildingId?: string;
  transformerId?: string;
  name: string;
  status: StatusLevel;
  headlineMetric: string;
  reason: string;
  excessKwh?: number;
  avoidableCostInr?: number;
}

export interface BuildingOverviewItem {
  id: string;
  name: string;
  transformerId: string;
  transformerName: string;
  currentKw: number;
  peakKw: number;
  sanctionedKw: number;
  loadPct: number;
  peakPct: number;
  excessKwh: number;
  avoidableCostInr: number;
  status: StatusLevel;
}

export interface TransformerGroupOverview {
  transformerId: string;
  transformerName: string;
  ratedKva: number;
  currentKw: number;
  apparentKva: number;
  peakKw: number;
  peakApparentKva: number;
  headroomKva: number;
  assumedPowerFactor: number;
  powerFactorIsSimulated: boolean;
  loadPct: number;
  peakPct: number;
  status: StatusLevel;
  buildings: BuildingOverviewItem[];
}

export interface OverviewResponse {
  campus: CampusMeta | null;
  support: SupportContact | null;
  summarySentence: string;
  tariffInrPerKwh: number;
  assumedPowerFactor: number;
  powerFactorIsSimulated: boolean;
  totalExcessKwh: number;
  totalAvoidableCostInr: number;
  keyMetrics: KeyMetric[];
  statusDistribution: StatusCount[];
  checkFirst: CheckFirstItem[];
  buildingsByTransformer: TransformerGroupOverview[];
  buildings: BuildingOverviewItem[];
}

export interface SeriesPoint {
  timestamp: string;
  hourLabel: string;
  hourIndex: number;
  isOvernight: boolean;
  actualKw: number;
  expectedMinKw: number;
  expectedMaxKw: number;
  baseline7dKw: number;
  excessKwh: number;
  rangeStatus: StatusLevel;
}

export interface PeriodRangeSummary {
  period: 'daytime' | 'overnight';
  label: string;
  hoursLabel: string;
  avgKw: number;
  peakKw: number;
  normalHours: number;
  elevatedHours: number;
  highHours: number;
}

export interface BuildingSeriesResponse {
  building: {
    id: string;
    name: string;
    transformerId: string;
    transformerName: string;
    sanctionedKw: number;
    currentKw: number;
    peakKw: number;
    currentPct: number;
    peakPct: number;
    overnightAvgKw: number;
    expectedNowMinKw: number;
    expectedNowMaxKw: number;
    excessKwh: number;
    avoidableCostInr: number;
    tariffInrPerKwh: number;
    assumedPowerFactor: number;
    powerFactorIsSimulated: boolean;
    status: StatusLevel;
    summarySentence: string;
  };
  series: SeriesPoint[];
  periodSummary: PeriodRangeSummary[];
}

export interface TransformerConnectedBuilding {
  id: string;
  name: string;
  currentKw: number;
  apparentKva: number;
  peakKw: number;
  sanctionedKw: number;
  sharePct: number;
  status: StatusLevel;
}

export interface TransformerDetail {
  id: string;
  name: string;
  location: string;
  ratedKva: number;
  currentKw: number;
  apparentKva: number;
  peakKw: number;
  peakApparentKva: number;
  headroomKva: number;
  currentPct: number;
  peakPct: number;
  assumedPowerFactor: number;
  powerFactorIsSimulated: boolean;
  status: StatusLevel;
  note: string;
  buildings: TransformerConnectedBuilding[];
}

export interface TransformersResponse {
  summarySentence: string;
  assumedPowerFactor: number;
  powerFactorIsSimulated: boolean;
  totals: {
    ratedKva: number;
    currentKw: number;
    currentApparentKva: number;
    peakKw: number;
    peakApparentKva: number;
    utilizationPct: number;
    assumedPowerFactor: number;
    tightestHeadroomKva: number;
    tightestTransformerName: string;
  };
  transformers: TransformerDetail[];
}

export type FlagReviewStatus = 'pending' | 'meter_error' | 'real_use';

export interface QualityFlag {
  id: string;
  buildingId: string;
  buildingName: string;
  meterId: string;
  timestamp: string;
  value: number;
  unit: string;
  issueType: string;
  reason: string;
  status: FlagReviewStatus;
  reviewedAt?: string;
}

export interface QualityFlagsResponse {
  summarySentence: string;
  counts: {
    totalReadings: number;
    verified: number;
    flagged: number;
    resolved: number;
    meterErrors: number;
    realUseConfirmed: number;
  };
  issueBreakdown: Array<{
    issueType: string;
    count: number;
  }>;
  flags: QualityFlag[];
}

export interface QualityReviewRequest {
  id: string;
  decision: 'meter_error' | 'real_use';
}

export interface QualityReviewResponse {
  ok: boolean;
  flag: QualityFlag;
  counts: QualityFlagsResponse['counts'];
  message: string;
}

export interface BuildingSanctionedSetting {
  id: string;
  name: string;
  sanctionedKw: number;
}

export interface TransformerCapacitySetting {
  id: string;
  name: string;
  ratedKva: number;
}

export interface PipelineStatus {
  dataSource: string;
  lastImportAt: string | null;
  granularity: string;
  importedRows: number;
  buildingCount: number;
  transformerCount: number;
}

export interface SettingsResponse {
  campus: {
    name: string;
    locality: string;
    streetAddress: string;
    latLonBounds: string;
    centerCoords: string;
    regionSpan: string;
  };
  tariffInrPerKwh: number;
  timezone: string;
  assumedPowerFactor: number;
  powerFactorIsSimulated: boolean;
  buildingSanctionedKw: BuildingSanctionedSetting[];
  transformerRatedKva: TransformerCapacitySetting[];
  pipeline: PipelineStatus;
}

export interface SettingsUpdateRequest {
  campus?: {
    name?: string;
    locality?: string;
    streetAddress?: string;
    latLonBounds?: string;
    centerCoords?: string;
    regionSpan?: string;
  };
  tariffInrPerKwh: number;
  timezone: string;
  assumedPowerFactor: number;
  buildingSanctionedKw: Array<{ id: string; sanctionedKw: number }>;
  transformerRatedKva: Array<{ id: string; ratedKva: number }>;
}

export interface CsvIngestResponse {
  ok: boolean;
  importedRows: number;
  skippedRows: number;
  buildingCount: number;
  transformerCount: number;
  lastImportAt: string;
  message: string;
}

export interface DisplayPreferences {
  powerUnit: 'kW' | 'kVA';
  decimals: 0 | 1;
  timeFormat: '24h' | '12h';
}
