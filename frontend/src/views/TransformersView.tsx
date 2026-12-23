import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  StatusDonutChart,
  type DonutSegment,
} from '../components/charts/StatusDonutChart';
import {
  TransformerCapacityChart,
  TransformerScatterChart,
} from '../components/charts/TransformerCapacityChart';
import { StateNotice } from '../components/StateNotice';
import { StatusLabel } from '../components/StatusLabel';
import { fetchTransformers } from '../services/api';
import type { DisplayPreferences, TransformersResponse } from '../types/energy';
import {
  computeApparentKva,
  formatKva,
  formatPercent,
  formatPower,
  formatPowerFactor,
  getOperatingStatusFromPct,
  roundPercent,
  roundValue,
} from '../utils/format';

interface TransformersViewProps {
  apiBaseUrl: string;
  prefs: DisplayPreferences;
  onSelectBuilding: (buildingId: string) => void;
  onOpenSettings: () => void;
}

const SERIES_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
];

export function TransformersView({
  apiBaseUrl,
  prefs,
  onSelectBuilding,
  onOpenSettings,
}: TransformersViewProps) {
  const [data, setData] = useState<TransformersResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [secondaryChart, setSecondaryChart] = useState<'share' | 'scatter'>(
    'share'
  );
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchTransformers(apiBaseUrl)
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
              : 'Could not load transformer data from /transformers — check your connection in Settings.'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, reloadNonce]);

  const shareSegments = useMemo<DonutSegment[]>(() => {
    if (!data) return [];
    return data.transformers.map((tx, idx) => {
      const kva = Number.isFinite(tx.apparentKva)
        ? tx.apparentKva
        : computeApparentKva(tx.currentKw, tx.assumedPowerFactor);
      return {
        id: tx.id,
        label: tx.name,
        value: kva,
        detailText: formatKva(kva, prefs.decimals),
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
      };
    });
  }, [data, prefs.decimals]);

  if (loading && !data) {
    return (
      <div className="p-5">
        <StateNotice
          kind="loading"
          message="Loading transformer capacity and apparent kVA load from /transformers..."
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
          onRetry={() => setReloadNonce((n) => n + 1)}
          onOpenSettings={onOpenSettings}
        />
      </div>
    );
  }

  if (!data || data.transformers.length === 0) {
    return (
      <div className="p-5 space-y-3">
        <header className="flex items-start justify-between gap-4">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Transformers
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
            'No transformers were returned by /transformers — upload an hourly meter CSV or connect your API in Settings.'
          }
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      </div>
    );
  }

  const totalApparentKva = Number.isFinite(data.totals.currentApparentKva)
    ? data.totals.currentApparentKva
    : computeApparentKva(data.totals.currentKw, data.assumedPowerFactor);
  const totalUtilizationPct = roundPercent(
    totalApparentKva,
    data.totals.ratedKva
  );

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      {/* Header */}
      <header className="flex items-start justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Transformers
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
            {data.summarySentence}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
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

      {/* Summary strip strictly using apparent kVA & clearly labelling simulated PF */}
      <section
        aria-label="Transformer totals"
        className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)] shrink-0"
      >
        <div className="px-4 py-2.5">
          <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
            {data.totals.ratedKva} kVA
          </div>
          <div className="text-[13px] text-[var(--text-secondary)]">
            Total rated capacity
          </div>
          <div className="text-[12px] text-[var(--text-muted)]">
            Across {data.transformers.length}{' '}
            {data.transformers.length === 1 ? 'transformer' : 'transformers'}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
            {formatKva(totalApparentKva, prefs.decimals)}
          </div>
          <div className="text-[13px] text-[var(--text-secondary)]">
            Current apparent load
          </div>
          <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
            {formatPercent(totalUtilizationPct)} of rated · from{' '}
            {roundValue(data.totals.currentKw, prefs.decimals).toFixed(
              prefs.decimals
            )}{' '}
            kW
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
            {roundValue(data.totals.tightestHeadroomKva, prefs.decimals).toFixed(
              prefs.decimals
            )}{' '}
            kVA
          </div>
          <div className="text-[13px] text-[var(--text-secondary)]">
            Tightest peak headroom
          </div>
          <div className="text-[12px] text-[var(--text-muted)] truncate">
            {data.totals.tightestTransformerName}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[20px] font-semibold tabular-nums text-[var(--text-primary)] leading-tight">
            Assumed PF: {formatPowerFactor(data.assumedPowerFactor)}
          </div>
          <div className="text-[13px] text-[var(--text-secondary)]">
            Simulated power factor
          </div>
          <div className="text-[12px] text-[var(--text-muted)]">
            Simulated — not measured by meters
          </div>
        </div>
      </section>

      {/* Top charts row */}
      <section
        aria-label="Transformer capacity charts"
        className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:h-[268px] shrink-0"
      >
        <div className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col min-h-0">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] mb-2 shrink-0">
            Estimated current and peak kVA against rated capacity
          </h2>
          <div className="flex-1 min-h-0">
            <TransformerCapacityChart
              transformers={data.transformers}
              prefs={prefs}
            />
          </div>
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              {secondaryChart === 'share'
                ? 'Apparent load share (kVA est.)'
                : 'Peak kVA % vs. assumed PF'}
            </h2>
            <div
              role="group"
              aria-label="Secondary chart type"
              className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
            >
              <button
                type="button"
                onClick={() => setSecondaryChart('share')}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  secondaryChart === 'share'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                Load share
              </button>
              <button
                type="button"
                onClick={() => setSecondaryChart('scatter')}
                className={`px-2.5 py-1 border-l border-[var(--border-hairline)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  secondaryChart === 'scatter'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                Assumed PF
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex items-center">
            {secondaryChart === 'share' ? (
              <StatusDonutChart
                title="Apparent load share across transformers"
                centerValue={roundValue(totalApparentKva, 0).toFixed(0)}
                centerLabel="kVA est."
                segments={shareSegments}
              />
            ) : (
              <div className="w-full">
                <TransformerScatterChart transformers={data.transformers} />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Bottom grouped breakdown table */}
      <section
        aria-label="Connected buildings by transformer"
        className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:flex-1 lg:min-h-0 max-h-[380px] lg:max-h-none"
      >
        <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex flex-wrap items-baseline justify-between gap-2 shrink-0">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            Connected buildings and share of transformer load
          </h2>
          <span className="text-[12px] text-[var(--text-muted)]">
            kVA derived at assumed PF {formatPowerFactor(data.assumedPowerFactor)}{' '}
            (simulated) · Click any building to inspect
          </span>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto desk-scroll">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="py-2 pl-4 pr-3 font-medium">
                  Transformer / building
                </th>
                <th scope="col" className="py-2 px-3 font-medium text-right">
                  Current load
                </th>
                <th scope="col" className="py-2 px-3 font-medium text-right">
                  Peak load
                </th>
                <th scope="col" className="py-2 px-3 font-medium text-right">
                  Rated / sanctioned
                </th>
                <th scope="col" className="py-2 px-3 font-medium text-right">
                  Share of transformer
                </th>
                <th scope="col" className="py-2 pl-3 pr-4 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] text-[14px]">
              {data.transformers.map((tx) => (
                <TransformerDetailRows
                  key={tx.id}
                  tx={tx}
                  prefs={prefs}
                  onSelectBuilding={onSelectBuilding}
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

interface TransformerDetailRowsProps {
  tx: TransformersResponse['transformers'][number];
  prefs: DisplayPreferences;
  onSelectBuilding: (buildingId: string) => void;
}

function TransformerDetailRows({
  tx,
  prefs,
  onSelectBuilding,
}: TransformerDetailRowsProps) {
  const pf = tx.assumedPowerFactor;
  const apparentKva = Number.isFinite(tx.apparentKva)
    ? tx.apparentKva
    : computeApparentKva(tx.currentKw, pf);
  const peakApparentKva = Number.isFinite(tx.peakApparentKva)
    ? tx.peakApparentKva
    : computeApparentKva(tx.peakKw, pf);
  const headroomKva = Number.isFinite(tx.headroomKva)
    ? tx.headroomKva
    : Math.max(0, tx.ratedKva - peakApparentKva);
  const peakPct = roundPercent(peakApparentKva, tx.ratedKva);
  const status = getOperatingStatusFromPct(peakPct);

  return (
    <>
      <tr className="bg-[var(--bg-subtle)]">
        <td className="py-2 pl-4 pr-3">
          <div className="font-semibold text-[var(--text-primary)] text-[13px]">
            {tx.name}
          </div>
          <div className="text-[12px] text-[var(--text-muted)]">
            {tx.note}
          </div>
        </td>
        <td className="py-2 px-3 text-right tabular-nums text-[13px] whitespace-nowrap">
          <div className="font-semibold text-[var(--text-primary)]">
            {formatKva(apparentKva, prefs.decimals)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            from {roundValue(tx.currentKw, prefs.decimals).toFixed(prefs.decimals)}{' '}
            kW
          </div>
        </td>
        <td className="py-2 px-3 text-right tabular-nums text-[13px] whitespace-nowrap">
          <div className="text-[var(--text-secondary)]">
            {formatKva(peakApparentKva, prefs.decimals)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">
            {formatPercent(peakPct)} of rated
          </div>
        </td>
        <td className="py-2 px-3 text-right tabular-nums text-[13px] text-[var(--text-secondary)] whitespace-nowrap">
          {tx.ratedKva} kVA ({roundValue(headroomKva, prefs.decimals).toFixed(prefs.decimals)} kVA spare)
        </td>
        <td className="py-2 px-3 text-right tabular-nums text-[13px] text-[var(--text-muted)] whitespace-nowrap">
          100%
        </td>
        <td className="py-2 pl-3 pr-4 whitespace-nowrap">
          <StatusLabel status={status} />
        </td>
      </tr>
      {tx.buildings.map((b) => (
        <tr
          key={b.id}
          onClick={() => onSelectBuilding(b.id)}
          className="hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <td className="py-2 pl-8 pr-3">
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
            {formatPower(b.peakKw, prefs, pf)}
          </td>
          <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
            {formatPower(b.sanctionedKw, prefs, pf)}
          </td>
          <td className="py-2 px-3 text-right tabular-nums text-[var(--text-primary)] whitespace-nowrap">
            {formatPercent(b.sharePct)}
          </td>
          <td className="py-2 pl-3 pr-4 whitespace-nowrap">
            <StatusLabel status={b.status} />
          </td>
        </tr>
      ))}
    </>
  );
}
