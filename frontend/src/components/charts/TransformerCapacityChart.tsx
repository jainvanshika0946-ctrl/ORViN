import type { DisplayPreferences, TransformerDetail } from '../../types/energy';
import {
  computeApparentKva,
  formatPercent,
  formatPowerFactor,
  getOperatingStatusFromPct,
  roundPercent,
  roundValue,
  STATUS_COLORS,
  STATUS_LABELS,
} from '../../utils/format';
import { StatusLabel } from '../StatusLabel';

interface TransformerCapacityChartProps {
  transformers: TransformerDetail[];
  prefs: DisplayPreferences;
}

export function TransformerCapacityChart({
  transformers,
  prefs,
}: TransformerCapacityChartProps) {
  return (
    <div className="space-y-4 h-full overflow-y-auto desk-scroll pr-1">
      {/* Operating band legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-3.5 h-2.5 rounded-[1px]"
              style={{ backgroundColor: 'var(--chart-actual)' }}
            />
            <span>Current apparent load (kVA est.)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-1 h-3.5 inline-block"
              style={{ backgroundColor: 'var(--text-primary)' }}
            />
            <span>Peak apparent load marker</span>
          </span>
        </div>
        <div className="flex items-center gap-3 text-[12px] tabular-nums">
          <span style={{ color: 'var(--status-normal)' }}>0–69% normal</span>
          <span style={{ color: 'var(--status-watch)' }}>70–84% watch</span>
          <span style={{ color: 'var(--status-alert)' }}>85%+ needs look</span>
        </div>
      </div>

      {/* Horizontal capacity bars strictly using apparent kVA / rated kVA */}
      <div className="space-y-4">
        {transformers.map((tx) => {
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

          const currentPct = roundPercent(apparentKva, tx.ratedKva);
          const peakPct = roundPercent(peakApparentKva, tx.ratedKva);
          const status = getOperatingStatusFromPct(peakPct);

          const clampedCurrentPct = Math.min(100, Math.max(0, currentPct));
          const clampedPeakPct = Math.min(100, Math.max(0, peakPct));

          const apparentStr = roundValue(apparentKva, prefs.decimals).toFixed(
            prefs.decimals
          );
          const peakKvaStr = roundValue(peakApparentKva, prefs.decimals).toFixed(
            prefs.decimals
          );
          const currentKwStr = roundValue(tx.currentKw, prefs.decimals).toFixed(
            prefs.decimals
          );
          const headroomStr = roundValue(headroomKva, prefs.decimals).toFixed(
            prefs.decimals
          );

          return (
            <div key={tx.id} className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                    {tx.name}
                  </span>
                  <StatusLabel status={status} />
                </div>
                <div className="text-[13px] tabular-nums text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">
                    {apparentStr} kVA est.
                  </strong>{' '}
                  of {tx.ratedKva} kVA (from {currentKwStr} kW at assumed PF{' '}
                  {formatPowerFactor(pf)})
                </div>
              </div>

              {/* Banded track with green / amber / red zones */}
              <div
                className="relative h-6 rounded-[2px] border border-[var(--border-hairline)] overflow-hidden"
                role="img"
                aria-label={`${tx.name}: current ${apparentStr} kVA estimated of ${tx.ratedKva} kVA (${formatPercent(currentPct)}), peak ${peakKvaStr} kVA estimated (${formatPercent(peakPct)}), headroom ${headroomStr} kVA, assumed power factor ${formatPowerFactor(pf)} simulated, status ${STATUS_LABELS[status]}`}
              >
                <div
                  className="absolute inset-y-0 left-0"
                  style={{
                    width: '70%',
                    backgroundColor: 'var(--status-normal-bg)',
                  }}
                />
                <div
                  className="absolute inset-y-0"
                  style={{
                    left: '70%',
                    width: '15%',
                    backgroundColor: 'var(--status-watch-bg)',
                  }}
                />
                <div
                  className="absolute inset-y-0 right-0"
                  style={{
                    width: '15%',
                    backgroundColor: 'var(--status-alert-bg)',
                  }}
                />

                {/* Current apparent kVA bar */}
                <div
                  className="absolute top-1.5 bottom-1.5 left-0 rounded-[1px]"
                  style={{
                    width: `${clampedCurrentPct}%`,
                    backgroundColor: 'var(--chart-actual)',
                  }}
                />

                {/* Peak apparent kVA vertical marker */}
                <div
                  className="absolute top-0 bottom-0 w-[3px]"
                  style={{
                    left: `calc(${clampedPeakPct}% - 1.5px)`,
                    backgroundColor: STATUS_COLORS[status].text,
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
                <span>
                  {formatPercent(currentPct)} now · Peak {peakKvaStr} kVA est. (
                  {formatPercent(peakPct)}) · Assumed PF:{' '}
                  {formatPowerFactor(pf)} (simulated — not measured by meters)
                </span>
                <span className="font-medium text-[var(--text-secondary)]">
                  Peak headroom: {headroomStr} kVA
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TransformerScatterChartProps {
  transformers: TransformerDetail[];
}

export function TransformerScatterChart({
  transformers,
}: TransformerScatterChartProps) {
  const width = 380;
  const height = 188;
  const pad = { top: 18, right: 20, bottom: 32, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xMin = 0;
  const xMax = 100;
  const yMin = 0.8;
  const yMax = 1.0;

  const xFor = (pct: number) =>
    pad.left +
    ((Math.min(xMax, Math.max(xMin, pct)) - xMin) / (xMax - xMin)) * plotW;
  const yFor = (pf: number) =>
    pad.top +
    plotH -
    ((Math.min(yMax, Math.max(yMin, pf)) - yMin) / (yMax - yMin)) * plotH;

  return (
    <div className="h-full flex flex-col justify-between gap-1">
      <div className="overflow-x-auto desk-scroll">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[300px] max-h-[174px]"
          role="img"
          aria-label="Peak apparent kVA utilization percentage versus assumed simulated power factor across campus transformers"
        >
          <rect
            x={xFor(70)}
            y={pad.top}
            width={xFor(85) - xFor(70)}
            height={plotH}
            fill="var(--status-watch-bg)"
          />
          <rect
            x={xFor(85)}
            y={pad.top}
            width={xFor(100) - xFor(85)}
            height={plotH}
            fill="var(--status-alert-bg)"
          />

          {[0.8, 0.85, 0.9, 0.95, 1.0].map((pf) => (
            <g key={pf}>
              <line
                x1={pad.left}
                y1={yFor(pf)}
                x2={width - pad.right}
                y2={yFor(pf)}
                stroke="var(--chart-grid)"
                strokeWidth="1"
              />
              <text
                x={pad.left - 8}
                y={yFor(pf) + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--chart-axis)"
                className="tabular-nums"
              >
                {pf.toFixed(2)}
              </text>
            </g>
          ))}

          {[0, 25, 50, 70, 85, 100].map((pct) => (
            <g key={pct}>
              <line
                x1={xFor(pct)}
                y1={pad.top}
                x2={xFor(pct)}
                y2={pad.top + plotH}
                stroke="var(--chart-grid)"
                strokeWidth="1"
              />
              <text
                x={xFor(pct)}
                y={height - 10}
                textAnchor="middle"
                fontSize="11"
                fill="var(--chart-axis)"
                className="tabular-nums"
              >
                {pct}%
              </text>
            </g>
          ))}

          {transformers.map((tx, idx) => {
            const pf = tx.assumedPowerFactor;
            const peakKva = Number.isFinite(tx.peakApparentKva)
              ? tx.peakApparentKva
              : computeApparentKva(tx.peakKw, pf);
            const peakPct = roundPercent(peakKva, tx.ratedKva);
            const status = getOperatingStatusFromPct(peakPct);
            const cx = xFor(peakPct);
            const cy = yFor(pf);
            const anchor = peakPct > 72 ? 'end' : 'start';
            const labelX = peakPct > 72 ? cx - 9 : cx + 9;
            const labelYOffset = idx % 2 === 0 ? -8 : 13;

            return (
              <g key={tx.id}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={5.5}
                  fill={STATUS_COLORS[status].text}
                  stroke="var(--bg-panel)"
                  strokeWidth="2"
                />
                <text
                  x={labelX}
                  y={cy + labelYOffset}
                  textAnchor={anchor}
                  fontSize="11"
                  fontWeight="600"
                  fill="var(--text-primary)"
                >
                  {tx.name} ({formatPercent(peakPct)})
                </text>
              </g>
            );
          })}

          <text
            x={pad.left - 8}
            y={pad.top - 5}
            textAnchor="end"
            fontSize="10"
            fill="var(--text-muted)"
          >
            PF (sim.)
          </text>
          <text
            x={pad.left + plotW / 2}
            y={height - 1}
            textAnchor="middle"
            fontSize="10"
            fill="var(--text-muted)"
          >
            Peak apparent load (% of rated kVA)
          </text>
        </svg>
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        Power factor is assumed/simulated (not measured by BDG2 meters) and can be updated in Settings.
      </p>
    </div>
  );
}
