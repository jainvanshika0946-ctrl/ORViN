import { useMemo, useState } from 'react';
import type { DisplayPreferences, SeriesPoint } from '../../types/energy';
import {
  formatHourLabel,
  formatPower,
  formatPowerNumber,
  STATUS_LABELS,
} from '../../utils/format';

interface BuildingSeriesChartProps {
  buildingName: string;
  series: SeriesPoint[];
  sanctionedKw: number;
  assumedPowerFactor: number;
  faultKw: number;
  prefs: DisplayPreferences;
}

export function BuildingSeriesChart({
  buildingName,
  series,
  sanctionedKw,
  assumedPowerFactor,
  faultKw,
  prefs,
}: BuildingSeriesChartProps) {
  const defaultPeakIndex = useMemo(() => {
    if (series.length === 0) return 0;
    let maxIdx = 0;
    for (let i = 1; i < series.length; i += 1) {
      if (series[i].actualKw > series[maxIdx].actualKw) {
        maxIdx = i;
      }
    }
    return maxIdx;
  }, [series]);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const activeIndex =
    selectedIndex !== null && selectedIndex < series.length
      ? selectedIndex
      : defaultPeakIndex;

  const width = 760;
  const height = 270;
  const pad = { top: 22, right: 20, bottom: 34, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const yMax = useMemo(() => {
    const maxData = series.reduce((m, p) => {
      const simVal = p.isOvernight ? p.actualKw + faultKw : p.actualKw;
      return Math.max(m, p.actualKw, p.expectedMaxKw, simVal);
    }, sanctionedKw);
    const rawMax = Math.max(maxData, sanctionedKw, 10) * 1.12;
    return Math.ceil(rawMax / 10) * 10;
  }, [series, sanctionedKw, faultKw]);

  const xFor = (i: number) =>
    series.length > 1 ? pad.left + (i / (series.length - 1)) * plotW : pad.left;
  const yFor = (kw: number) => pad.top + plotH - (kw / yMax) * plotH;

  const expectedAreaPath = useMemo(() => {
    if (series.length === 0) return '';
    const topEdge = series
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.expectedMaxKw).toFixed(1)}`
      )
      .join(' ');
    const bottomEdge = [...series]
      .reverse()
      .map((p, revIdx) => {
        const origIdx = series.length - 1 - revIdx;
        return `L ${xFor(origIdx).toFixed(1)} ${yFor(p.expectedMinKw).toFixed(1)}`;
      })
      .join(' ');
    return `${topEdge} ${bottomEdge} Z`;
  }, [series, yMax]);

  const actualLinePath = useMemo(() => {
    return series
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.actualKw).toFixed(1)}`
      )
      .join(' ');
  }, [series, yMax]);

  const baselineLinePath = useMemo(() => {
    return series
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.baseline7dKw).toFixed(1)}`
      )
      .join(' ');
  }, [series, yMax]);

  const simulatedLinePath = useMemo(() => {
    if (faultKw <= 0 || series.length === 0) return '';
    return series
      .map((p, i) => {
        const simKw = p.isOvernight ? p.actualKw + faultKw : p.actualKw;
        return `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(simKw).toFixed(1)}`;
      })
      .join(' ');
  }, [series, faultKw, yMax]);

  const yTicks = useMemo(() => {
    const steps = 4;
    return Array.from({ length: steps + 1 }, (_, i) =>
      Math.round((yMax / steps) * i)
    );
  }, [yMax]);

  const xTickIndices = [0, 4, 8, 12, 16, 20, 23];
  const sanctionedY = yFor(sanctionedKw);
  const activePoint = series[activeIndex];
  const activeSimulatedKw =
    activePoint && faultKw > 0 && activePoint.isOvernight
      ? activePoint.actualKw + faultKw
      : activePoint?.actualKw ?? 0;

  const axisUnit = prefs.powerUnit === 'kVA' ? 'kVA est.' : 'kW';

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Inline visible legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)] pb-2 shrink-0">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 h-0.5 inline-block"
            style={{ backgroundColor: 'var(--chart-actual)' }}
          />
          <span>Actual hourly load ({axisUnit})</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-3.5 h-2.5 inline-block rounded-[1px] border"
            style={{
              backgroundColor: 'var(--chart-expected-fill)',
              borderColor: 'var(--chart-expected-stroke)',
            }}
          />
          <span>Expected hourly range</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 h-0 border-t border-dashed inline-block"
            style={{ borderColor: 'var(--chart-baseline)' }}
          />
          <span>Typical baseline</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 h-0 border-t-2 border-dashed inline-block"
            style={{ borderColor: 'var(--chart-sanctioned)' }}
          />
          <span>
            Sanctioned limit (
            {formatPower(sanctionedKw, prefs, assumedPowerFactor)})
          </span>
        </span>
        {faultKw > 0 && (
          <span
            className="inline-flex items-center gap-1.5 font-medium"
            style={{ color: 'var(--chart-sim)' }}
          >
            <span
              aria-hidden="true"
              className="w-4 h-0 border-t-2 border-dashed inline-block"
              style={{ borderColor: 'var(--chart-sim)' }}
            />
            <span>Simulated overnight fault (+{faultKw} kW)</span>
          </span>
        )}
      </div>

      {/* Horizontally scrollable chart wrapper for narrow screens */}
      <div className="flex-1 min-h-0 overflow-x-auto desk-scroll">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[600px] h-full max-h-[296px]"
          role="img"
          aria-label={`${buildingName} 24-hour actual hourly load versus expected range and ${sanctionedKw} kW sanctioned limit`}
        >
          {/* Overnight window shading (00:00–06:00 and 22:00–23:00) */}
          <rect
            x={xFor(0)}
            y={pad.top}
            width={Math.max(0, xFor(5.5) - xFor(0))}
            height={plotH}
            fill="var(--bg-subtle)"
            opacity="0.7"
          />
          <rect
            x={xFor(21.5)}
            y={pad.top}
            width={Math.max(0, xFor(23) - xFor(21.5))}
            height={plotH}
            fill="var(--bg-subtle)"
            opacity="0.7"
          />
          <text
            x={xFor(0) + 6}
            y={pad.top + 12}
            fontSize="10"
            fill="var(--text-muted)"
          >
            Overnight
          </text>

          {/* Horizontal grid lines & Y-axis labels */}
          {yTicks.map((tickKw) => {
            const y = yFor(tickKw);
            return (
              <g key={tickKw}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="var(--chart-grid)"
                  strokeWidth="1"
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="var(--chart-axis)"
                  className="tabular-nums"
                >
                  {formatPowerNumber(
                    tickKw,
                    { ...prefs, decimals: 0 },
                    assumedPowerFactor
                  )}
                </text>
              </g>
            );
          })}

          <text
            x={pad.left - 8}
            y={pad.top - 7}
            textAnchor="end"
            fontSize="11"
            fill="var(--text-muted)"
          >
            {axisUnit}
          </text>

          {/* Expected range shaded band */}
          <path
            d={expectedAreaPath}
            fill="var(--chart-expected-fill)"
            stroke="var(--chart-expected-stroke)"
            strokeWidth="1"
          />

          {/* Typical baseline line */}
          <path
            d={baselineLinePath}
            fill="none"
            stroke="var(--chart-baseline)"
            strokeWidth="1.25"
            strokeDasharray="3 3"
          />

          {/* Sanctioned limit horizontal reference line */}
          <line
            x1={pad.left}
            y1={sanctionedY}
            x2={width - pad.right}
            y2={sanctionedY}
            stroke="var(--chart-sanctioned)"
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
          <text
            x={width - pad.right - 4}
            y={sanctionedY - 6}
            textAnchor="end"
            fontSize="11"
            fontWeight="600"
            fill="var(--chart-sanctioned)"
            className="tabular-nums"
          >
            Sanctioned {formatPower(sanctionedKw, prefs, assumedPowerFactor)}
          </text>

          {/* Simulated overnight fault overlay */}
          {faultKw > 0 && (
            <path
              d={simulatedLinePath}
              fill="none"
              stroke="var(--chart-sim)"
              strokeWidth="2.25"
              strokeDasharray="5 3"
            />
          )}

          {/* Primary Actual load line */}
          <path
            d={actualLinePath}
            fill="none"
            stroke="var(--chart-actual)"
            strokeWidth="2.4"
          />

          {activePoint && (
            <line
              x1={xFor(activeIndex)}
              y1={pad.top}
              x2={xFor(activeIndex)}
              y2={pad.top + plotH}
              stroke="var(--border-strong)"
              strokeWidth="1"
            />
          )}

          {/* Interactive accessible hourly data points */}
          {series.map((p, idx) => {
            const cx = xFor(idx);
            const cy = yFor(p.actualKw);
            const isSelected = idx === activeIndex;
            const simCy =
              faultKw > 0 && p.isOvernight
                ? yFor(p.actualKw + faultKw)
                : null;

            return (
              <g key={p.hourIndex}>
                {simCy !== null && (
                  <circle
                    cx={cx}
                    cy={simCy}
                    r={isSelected ? 4.5 : 2.8}
                    fill="var(--chart-sim)"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 4.5 : 2.5}
                  fill={isSelected ? 'var(--bg-panel)' : 'var(--chart-actual)'}
                  stroke="var(--chart-actual)"
                  strokeWidth={isSelected ? 2.5 : 1}
                />
                <rect
                  x={cx - plotW / 48}
                  y={pad.top}
                  width={plotW / 24}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${formatHourLabel(p.hourIndex, prefs.timeFormat)}: actual ${formatPower(p.actualKw, prefs, assumedPowerFactor)}, expected ${formatPowerNumber(p.expectedMinKw, prefs, assumedPowerFactor)} to ${formatPowerNumber(p.expectedMaxKw, prefs, assumedPowerFactor)} ${axisUnit}`}
                  className="cursor-pointer focus:outline-none"
                  onClick={() => setSelectedIndex(idx)}
                  onFocus={() => setSelectedIndex(idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' && idx < series.length - 1) {
                      setSelectedIndex(idx + 1);
                    } else if (e.key === 'ArrowLeft' && idx > 0) {
                      setSelectedIndex(idx - 1);
                    }
                  }}
                />
              </g>
            );
          })}

          {/* Strictly hourly X-axis ticks (HH:00) */}
          {xTickIndices.map((idx) => {
            if (!series[idx]) return null;
            return (
              <text
                key={idx}
                x={xFor(idx)}
                y={height - 10}
                textAnchor={idx === 0 ? 'start' : idx === 23 ? 'end' : 'middle'}
                fontSize="11"
                fill="var(--chart-axis)"
                className="tabular-nums"
              >
                {formatHourLabel(series[idx].hourIndex, prefs.timeFormat)}
              </text>
            );
          })}
        </svg>
      </div>

      {/* Fixed visible readout bar */}
      {activePoint && (
        <div className="mt-2 pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] shrink-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
            <span className="font-semibold text-[var(--text-primary)]">
              Hour {formatHourLabel(activePoint.hourIndex, prefs.timeFormat)}
              {activeIndex === defaultPeakIndex ? ' (peak hour)' : ''}
            </span>
            <span className="text-[var(--text-secondary)]">
              Actual:{' '}
              <strong className="text-[var(--text-primary)]">
                {formatPower(activePoint.actualKw, prefs, assumedPowerFactor)}
              </strong>
            </span>
            <span className="text-[var(--text-secondary)]">
              Expected:{' '}
              {formatPowerNumber(
                activePoint.expectedMinKw,
                prefs,
                assumedPowerFactor
              )}
              –
              {formatPower(
                activePoint.expectedMaxKw,
                prefs,
                assumedPowerFactor
              )}
            </span>
            <span className="text-[var(--text-secondary)]">
              Status: {STATUS_LABELS[activePoint.rangeStatus]}
            </span>
            {faultKw > 0 && activePoint.isOvernight && (
              <span
                className="font-medium"
                style={{ color: 'var(--chart-sim)' }}
              >
                Simulated:{' '}
                {formatPower(activeSimulatedKw, prefs, assumedPowerFactor)} (+
                {faultKw} kW preview)
              </span>
            )}
          </div>
          <span className="text-[12px] text-[var(--text-muted)]">
            Hourly readings (HH:00) · Click or use arrow keys to inspect
          </span>
        </div>
      )}
    </div>
  );
}
