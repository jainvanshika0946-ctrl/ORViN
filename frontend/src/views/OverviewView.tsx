import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  LoadComparisonChart,
  type LoadComparisonRow,
} from '../components/charts/LoadComparisonChart';
import {
  StatusDonutChart,
  type DonutSegment,
} from '../components/charts/StatusDonutChart';
import { StateNotice } from '../components/StateNotice';
import { StatusLabel } from '../components/StatusLabel';
import type {
  DisplayPreferences,
  OverviewResponse,
  StatusLevel,
} from '../types/energy';
import {
  computeApparentKva,
  formatInr,
  formatKwh,
  formatPercent,
  formatPower,
  formatPowerFactor,
  getOperatingStatusFromPct,
  roundPercent,
  roundValue,
  STATUS_COLORS,
} from '../utils/format';

interface OverviewViewProps {
  data: OverviewResponse | null;
  loading: boolean;
  error: string | null;
  prefs: DisplayPreferences;
  onRefresh: () => void;
  onSelectBuilding: (buildingId: string) => void;
  onOpenSettings: () => void;
}

export function OverviewView({
  data,
  loading,
  error,
  prefs,
  onRefresh,
  onSelectBuilding,
  onOpenSettings,
}: OverviewViewProps) {
  const [chartScope, setChartScope] = useState<'buildings' | 'transformers'>(
    'buildings'
  );
  const [statusFilter, setStatusFilter] = useState<StatusLevel | null>(null);

  const donutSegments = useMemo<DonutSegment[]>(() => {
    if (!data) return [];
    return data.statusDistribution.map((entry) => ({
      id: entry.status,
      label: entry.label,
      value: entry.count,
      detailText: `${entry.count} ${entry.count === 1 ? 'building' : 'buildings'}`,
      color: STATUS_COLORS[entry.status].text,
    }));
  }, [data]);

  const comparisonRows = useMemo<LoadComparisonRow[]>(() => {
    if (!data) return [];
    if (chartScope === 'transformers') {
      return data.buildingsByTransformer.map((tx) => {
        const pf = tx.assumedPowerFactor || data.assumedPowerFactor;
        const apparentKva = Number.isFinite(tx.apparentKva)
          ? tx.apparentKva
          : computeApparentKva(tx.currentKw, pf);
        const pct = roundPercent(apparentKva, tx.ratedKva);
        return {
          id: tx.transformerId,
          name: tx.transformerName,
          currentValue: apparentKva,
          limitValue: tx.ratedKva,
          metricMode: 'transformer_kva',
          pct,
          status: getOperatingStatusFromPct(pct),
          assumedPowerFactor: pf,
        };
      });
    }
    const filtered = statusFilter
      ? data.buildings.filter((b) => b.status === statusFilter)
      : data.buildings;
    return filtered.map((b) => ({
      id: b.id,
      name: b.name,
      currentValue: b.currentKw,
      limitValue: b.sanctionedKw,
      metricMode: 'building_kw',
      pct: roundPercent(b.currentKw, b.sanctionedKw),
      status: b.status,
      assumedPowerFactor: data.assumedPowerFactor,
    }));
  }, [data, chartScope, statusFilter]);

  if (loading && !data) {
    return (
      <div className="p-5">
        <StateNotice
          kind="loading"
          message="Loading campus energy overview from /overview..."
        />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-5">
        <StateNotice
          kind="error"
          message={error}
          onRetry={onRefresh}
          onOpenSettings={onOpenSettings}
        />
      </div>
    );
  }

  if (!data || data.buildings.length === 0) {
    return (
      <div className="p-5 space-y-3">
        <header className="flex items-start justify-between gap-4">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Overview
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
          message={
            data?.summarySentence ||
            'No hourly meter data has been imported yet — upload a meter CSV or connect your API in Settings.'
          }
          onRetry={onRefresh}
        />
      </div>
    );
  }

  const totalBuildings = data.buildings.length;

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      {/* Header + single plain-language summary sentence */}
      <header className="flex items-start justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Overview
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
            {data.summarySentence}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {/* Horizontal strip of 4 key numbers — single hairline-divided bar */}
      <section
        aria-label="Key campus figures"
        className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)] shrink-0"
      >
        {data.keyMetrics.map((metric) => {
          let displayValue: string;
          if (metric.kind === 'currency_inr' || metric.unit === '₹') {
            displayValue = formatInr(metric.value);
          } else if (metric.kind === 'power' || metric.unit === 'kW') {
            displayValue = formatPower(
              metric.value,
              prefs,
              data.assumedPowerFactor
            );
          } else if (metric.kind === 'percent' || metric.unit === '%') {
            displayValue = formatPercent(metric.value);
          } else if (metric.kind === 'energy_kwh' || metric.unit === 'kWh') {
            displayValue = formatKwh(metric.value, prefs.decimals);
          } else {
            displayValue = `${roundValue(metric.value, 0)} ${metric.unit}`;
          }

          return (
            <div key={metric.id} className="px-4 py-3 min-w-0">
              <div className="text-[22px] font-semibold tabular-nums leading-tight text-[var(--text-primary)]">
                {displayValue}
              </div>
              <div className="text-[14px] font-medium text-[var(--text-primary)] mt-0.5 leading-snug">
                {metric.label}
              </div>
              <div
                className="text-[12px] text-[var(--text-muted)] mt-0.5 truncate"
                title={metric.meaning}
              >
                {metric.meaning}
              </div>
            </div>
          );
        })}
      </section>

      {/* Middle visual summary row */}
      <section
        aria-label="Campus load visual summary"
        className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:h-[228px] shrink-0"
      >
        {/* Status donut */}
        <div className="lg:col-span-4 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col min-h-0">
          <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Buildings by status
            </h2>
            {statusFilter && (
              <button
                type="button"
                onClick={() => setStatusFilter(null)}
                className="text-[12px] font-medium text-[var(--accent)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>
          <div className="flex-1 min-h-0 flex items-center">
            <StatusDonutChart
              title="Building status breakdown"
              centerValue={String(totalBuildings)}
              centerLabel="buildings"
              segments={donutSegments}
              activeId={statusFilter}
              onSelectSegment={(id) => {
                const next = id as StatusLevel;
                setChartScope('buildings');
                setStatusFilter((prev) => (prev === next ? null : next));
              }}
            />
          </div>
        </div>

        {/* Horizontal load vs sanctioned / rated bar chart */}
        <div className="lg:col-span-8 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                {chartScope === 'buildings'
                  ? 'Current load against sanctioned limit'
                  : `Estimated apparent load against rated kVA (assumed PF ${formatPowerFactor(data.assumedPowerFactor)}, simulated)`}
              </h2>
            </div>
            <div
              role="group"
              aria-label="Chart grouping"
              className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
            >
              <button
                type="button"
                onClick={() => setChartScope('buildings')}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartScope === 'buildings'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                Buildings
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartScope('transformers');
                  setStatusFilter(null);
                }}
                className={`px-2.5 py-1 border-l border-[var(--border-hairline)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartScope === 'transformers'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                Transformers
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0">
            <LoadComparisonChart
              rows={comparisonRows}
              prefs={prefs}
              onSelectRow={
                chartScope === 'buildings' ? onSelectBuilding : undefined
              }
            />
          </div>
        </div>
      </section>

      {/* Bottom operational row: What to check first + Buildings by transformer */}
      <section
        aria-label="Priority checks and transformer groups"
        className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:flex-1 lg:min-h-0"
      >
        {/* Ranked "What to check first" list */}
        <div className="lg:col-span-5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:min-h-0 max-h-[340px] lg:max-h-none">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-baseline justify-between gap-2 shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              What to check first
            </h2>
            <span className="text-[12px] text-[var(--text-muted)]">
              Select an item to inspect
            </span>
          </div>
          <ol className="flex-1 min-h-0 overflow-y-auto desk-scroll divide-y divide-[var(--border-hairline)]">
            {data.checkFirst.length === 0 ? (
              <li className="p-4 text-[14px] text-[var(--text-muted)]">
                All campus buildings are operating within normal hourly ranges right now.
              </li>
            ) : (
              data.checkFirst.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (item.buildingId) onSelectBuilding(item.buildingId);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer flex items-start gap-3"
                  >
                    <span className="text-[13px] font-semibold tabular-nums text-[var(--text-muted)] pt-0.5 w-4 shrink-0">
                      {item.rank}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {item.name}
                        </span>
                        <StatusLabel status={item.status} />
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] font-medium tabular-nums text-[var(--text-secondary)] mt-0.5">
                        <span>{item.headlineMetric}</span>
                        {item.avoidableCostInr !== undefined &&
                          item.avoidableCostInr > 0 && (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-[var(--text-muted)]"
                              >
                                ·
                              </span>
                              <span style={{ color: 'var(--status-watch)' }}>
                                Est. {formatInr(item.avoidableCostInr)} avoidable
                                {item.excessKwh !== undefined &&
                                item.excessKwh > 0
                                  ? ` (${formatKwh(item.excessKwh)})`
                                  : ''}
                              </span>
                            </>
                          )}
                      </div>
                      <p className="text-[13px] text-[var(--text-muted)] mt-0.5 leading-snug">
                        {item.reason}
                      </p>
                    </div>
                  </button>
                </li>
              ))
            )}
          </ol>
        </div>

        {/* Grouped Buildings by transformer table */}
        <div className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:min-h-0 max-h-[380px] lg:max-h-none">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-baseline justify-between gap-2 shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Buildings by transformer
            </h2>
            <span className="text-[12px] text-[var(--text-muted)]">
              Click any building for its hourly profile
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto desk-scroll">
            <table className="w-full text-left border-collapse min-w-[480px]">
              <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="py-2 pl-4 pr-3 font-medium">
                    Building
                  </th>
                  <th
                    scope="col"
                    className="py-2 px-3 font-medium text-right whitespace-nowrap"
                  >
                    Current
                  </th>
                  <th
                    scope="col"
                    className="py-2 px-3 font-medium text-right whitespace-nowrap"
                  >
                    Sanctioned
                  </th>
                  <th
                    scope="col"
                    className="py-2 px-3 font-medium text-right whitespace-nowrap"
                  >
                    Used
                  </th>
                  <th scope="col" className="py-2 pl-3 pr-4 font-medium">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-[14px]">
                {data.buildingsByTransformer.map((group) => (
                  <TransformerTableGroup
                    key={group.transformerId}
                    group={group}
                    defaultPf={data.assumedPowerFactor}
                    prefs={prefs}
                    onSelectBuilding={onSelectBuilding}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

interface TransformerTableGroupProps {
  group: OverviewResponse['buildingsByTransformer'][number];
  defaultPf: number;
  prefs: DisplayPreferences;
  onSelectBuilding: (buildingId: string) => void;
}

function TransformerTableGroup({
  group,
  defaultPf,
  prefs,
  onSelectBuilding,
}: TransformerTableGroupProps) {
  const pf = group.assumedPowerFactor || defaultPf;
  const apparentKva = Number.isFinite(group.apparentKva)
    ? group.apparentKva
    : computeApparentKva(group.currentKw, pf);
  const kvaPct = roundPercent(apparentKva, group.ratedKva);

  return (
    <>
      <tr className="bg-[var(--bg-subtle)]">
        <td
          colSpan={5}
          className="py-1.5 px-4 text-[12px] font-semibold text-[var(--text-secondary)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{group.transformerName}</span>
            <span className="font-normal tabular-nums text-[var(--text-muted)]">
              {roundValue(apparentKva, prefs.decimals).toFixed(prefs.decimals)}{' '}
              kVA est. of {group.ratedKva} kVA ({formatPercent(kvaPct)} · from{' '}
              {roundValue(group.currentKw, prefs.decimals).toFixed(
                prefs.decimals
              )}{' '}
              kW at assumed PF {formatPowerFactor(pf)})
            </span>
          </div>
        </td>
      </tr>
      {group.buildings.map((b) => {
        const usedPct = roundPercent(b.currentKw, b.sanctionedKw);
        return (
          <tr
            key={b.id}
            onClick={() => onSelectBuilding(b.id)}
            className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <td className="py-2 pl-4 pr-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectBuilding(b.id);
                }}
                className="text-[14px] font-medium text-[var(--accent)] hover:underline text-left cursor-pointer"
              >
                {b.name}
              </button>
            </td>
            <td className="py-2 px-3 text-right tabular-nums text-[var(--text-primary)] whitespace-nowrap">
              {formatPower(b.currentKw, prefs, pf)}
            </td>
            <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
              {formatPower(b.sanctionedKw, prefs, pf)}
            </td>
            <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
              {formatPercent(usedPct)}
            </td>
            <td className="py-2 pl-3 pr-4 whitespace-nowrap">
              <StatusLabel status={b.status} />
            </td>
          </tr>
        );
      })}
    </>
  );
}
