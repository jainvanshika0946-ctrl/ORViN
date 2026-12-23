import type { DisplayPreferences, SeriesPoint } from '../../types/energy';
import { formatPower, roundPercent } from '../../utils/format';

interface HourlyDistributionChartProps {
  series: SeriesPoint[];
  sanctionedKw: number;
  powerFactor: number;
  faultKw: number;
  prefs: DisplayPreferences;
}

export function HourlyDistributionChart({
  series,
  sanctionedKw,
  powerFactor,
  faultKw,
  prefs,
}: HourlyDistributionChartProps) {
  const buildBucket = (
    label: string,
    hoursLabel: string,
    pts: SeriesPoint[]
  ) => {
    const adjusted = pts.map((p) => {
      const kw = p.isOvernight && faultKw > 0 ? p.actualKw + faultKw : p.actualKw;
      const pct = roundPercent(kw, sanctionedKw);
      let level: 'normal' | 'elevated' | 'high' = 'normal';
      if (pct >= 85 || kw > p.expectedMaxKw + Math.max(4, sanctionedKw * 0.08)) {
        level = 'high';
      } else if (pct >= 70 || kw > p.expectedMaxKw) {
        level = 'elevated';
      }
      return { kw, level };
    });

    const total = adjusted.length || 1;
    const avgKw = adjusted.reduce((s, a) => s + a.kw, 0) / total;
    const peakKw = Math.max(...adjusted.map((a) => a.kw), 0);
    const normal = adjusted.filter((a) => a.level === 'normal').length;
    const elevated = adjusted.filter((a) => a.level === 'elevated').length;
    const high = adjusted.filter((a) => a.level === 'high').length;

    return {
      label,
      hoursLabel,
      total: adjusted.length,
      avgKw,
      peakKw,
      normal,
      elevated,
      high,
    };
  };

  const daytime = buildBucket(
    'Daytime',
    '06:00 – 22:00',
    series.filter((p) => !p.isOvernight)
  );
  const overnight = buildBucket(
    faultKw > 0 ? 'Overnight (simulated)' : 'Overnight',
    '22:00 – 06:00',
    series.filter((p) => p.isOvernight)
  );

  const buckets = [daytime, overnight];

  return (
    <div className="space-y-3">
      {/* Range legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-[1px]"
            style={{ backgroundColor: 'var(--status-normal)' }}
          />
          <span>Normal range</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-[1px]"
            style={{ backgroundColor: 'var(--status-watch)' }}
          />
          <span>Elevated</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-2.5 h-2.5 rounded-[1px]"
            style={{ backgroundColor: 'var(--status-alert)' }}
          />
          <span>High</span>
        </span>
      </div>

      {buckets.map((b) => {
        const normalPct = b.total > 0 ? (b.normal / b.total) * 100 : 0;
        const elevatedPct = b.total > 0 ? (b.elevated / b.total) * 100 : 0;
        const highPct = b.total > 0 ? (b.high / b.total) * 100 : 0;

        return (
          <div key={b.label} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[13px]">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">
                  {b.label}
                </span>
                <span className="text-[12px] text-[var(--text-muted)] ml-1.5 tabular-nums">
                  {b.hoursLabel}
                </span>
              </div>
              <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                Avg {formatPower(b.avgKw, prefs, powerFactor)} · Peak{' '}
                {formatPower(b.peakKw, prefs, powerFactor)}
              </div>
            </div>

            <div
              className="h-4 w-full flex rounded-[2px] overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
              role="img"
              aria-label={`${b.label}: ${b.normal} normal hours, ${b.elevated} elevated hours, ${b.high} high hours`}
            >
              {b.normal > 0 && (
                <div
                  style={{
                    width: `${normalPct}%`,
                    backgroundColor: 'var(--status-normal)',
                  }}
                />
              )}
              {b.elevated > 0 && (
                <div
                  style={{
                    width: `${elevatedPct}%`,
                    backgroundColor: 'var(--status-watch)',
                  }}
                />
              )}
              {b.high > 0 && (
                <div
                  style={{
                    width: `${highPct}%`,
                    backgroundColor: 'var(--status-alert)',
                  }}
                />
              )}
            </div>

            <div className="flex items-center gap-3 text-[12px] tabular-nums text-[var(--text-muted)]">
              <span>{b.normal}h normal</span>
              <span aria-hidden="true">·</span>
              <span>{b.elevated}h elevated</span>
              <span aria-hidden="true">·</span>
              <span>{b.high}h high</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
