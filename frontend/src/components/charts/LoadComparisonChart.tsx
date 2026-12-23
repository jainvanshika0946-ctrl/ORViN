import type { DisplayPreferences, StatusLevel } from '../../types/energy';
import {
  formatPercent,
  formatPowerNumber,
  roundValue,
  STATUS_COLORS,
  STATUS_LABELS,
} from '../../utils/format';

export interface LoadComparisonRow {
  id: string;
  name: string;
  currentValue: number;
  limitValue: number;
  /** 'kW' for buildings, 'kVA' for transformers (using apparent kVA vs rated kVA) */
  metricMode: 'building_kw' | 'transformer_kva';
  pct: number;
  status: StatusLevel;
  assumedPowerFactor?: number;
}

interface LoadComparisonChartProps {
  rows: LoadComparisonRow[];
  prefs: DisplayPreferences;
  onSelectRow?: (id: string) => void;
}

export function LoadComparisonChart({
  rows,
  prefs,
  onSelectRow,
}: LoadComparisonChartProps) {
  const sorted = [...rows].sort((a, b) => b.pct - a.pct);

  return (
    <div className="space-y-1.5 overflow-y-auto desk-scroll pr-1 h-full">
      {sorted.map((row) => {
        const clampedPct = Math.min(100, Math.max(0, Math.round(row.pct)));
        const color = STATUS_COLORS[row.status].text;

        const isTransformer = row.metricMode === 'transformer_kva';
        const currentFormatted = isTransformer
          ? roundValue(row.currentValue, prefs.decimals).toFixed(prefs.decimals)
          : formatPowerNumber(row.currentValue, prefs, row.assumedPowerFactor);
        const limitFormatted = isTransformer
          ? roundValue(row.limitValue, 0).toFixed(0)
          : formatPowerNumber(row.limitValue, prefs, row.assumedPowerFactor);
        const unitLabel = isTransformer
          ? 'kVA est.'
          : prefs.powerUnit === 'kVA'
            ? 'kVA est.'
            : 'kW';

        const content = (
          <div className="grid grid-cols-[minmax(120px,1.2fr)_minmax(110px,1.5fr)_auto] items-center gap-3 w-full">
            <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
              {row.name}
            </span>
            <div
              className="relative h-3.5 bg-[var(--bg-subtle)] border border-[var(--border-hairline)] rounded-[2px] overflow-hidden"
              aria-hidden="true"
            >
              <div
                className="absolute top-0 bottom-0 w-px bg-[var(--border-strong)] opacity-60"
                style={{ left: '70%' }}
              />
              <div
                className="absolute top-0 bottom-0 w-px bg-[var(--border-strong)] opacity-80"
                style={{ left: '85%' }}
              />
              <div
                className="h-full rounded-[1px]"
                style={{
                  width: `${clampedPct}%`,
                  backgroundColor: color,
                }}
              />
            </div>
            <div className="flex items-center gap-2.5 text-[12px] tabular-nums shrink-0">
              <span className="text-[var(--text-secondary)] w-[124px] text-right whitespace-nowrap">
                {currentFormatted} / {limitFormatted} {unitLabel}
              </span>
              <span
                className="font-semibold w-[36px] text-right"
                style={{ color }}
              >
                {formatPercent(row.pct)}
              </span>
              <span
                className="hidden sm:inline text-[12px] w-[68px]"
                style={{ color }}
              >
                {STATUS_LABELS[row.status]}
              </span>
            </div>
          </div>
        );

        if (onSelectRow) {
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => onSelectRow(row.id)}
              className="w-full py-1 px-1.5 rounded-[4px] hover:bg-[var(--bg-hover)] transition-colors text-left cursor-pointer"
              aria-label={`Open ${row.name}: ${currentFormatted} of ${limitFormatted} ${unitLabel}, ${formatPercent(row.pct)}, ${STATUS_LABELS[row.status]}`}
            >
              {content}
            </button>
          );
        }

        return (
          <div key={row.id} className="py-1 px-1.5">
            {content}
          </div>
        );
      })}
    </div>
  );
}
