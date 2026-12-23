export interface DonutSegment {
  id: string;
  label: string;
  value: number;
  detailText?: string;
  color: string;
}

interface StatusDonutChartProps {
  title: string;
  centerValue: string;
  centerLabel: string;
  segments: DonutSegment[];
  activeId?: string | null;
  onSelectSegment?: (id: string) => void;
}

export function StatusDonutChart({
  title,
  centerValue,
  centerLabel,
  segments,
  activeId,
  onSelectSegment,
}: StatusDonutChartProps) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const size = 148;
  const strokeWidth = 18;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;

  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 h-full">
      <div className="relative shrink-0">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`${title}: ${segments
            .map((s) => `${s.label} ${s.value}`)
            .join(', ')}`}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--chart-grid)"
            strokeWidth={strokeWidth}
          />
          {total > 0 &&
            segments.map((seg) => {
              const fraction = seg.value / total;
              const dashLength = Math.max(0, fraction * circumference - 1.5);
              const dashOffset = -cumulative * circumference;
              cumulative += fraction;
              const isDimmed = activeId != null && activeId !== seg.id;

              return (
                <circle
                  key={seg.id}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${dashLength} ${circumference}`}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                  opacity={isDimmed ? 0.35 : 1}
                  className={onSelectSegment ? 'cursor-pointer transition-opacity' : ''}
                  onClick={
                    onSelectSegment ? () => onSelectSegment(seg.id) : undefined
                  }
                />
              );
            })}
          <text
            x={size / 2}
            y={size / 2 - 3}
            textAnchor="middle"
            className="tabular-nums font-semibold"
            fill="var(--text-primary)"
            fontSize="22"
          >
            {centerValue}
          </text>
          <text
            x={size / 2}
            y={size / 2 + 15}
            textAnchor="middle"
            fill="var(--text-muted)"
            fontSize="12"
          >
            {centerLabel}
          </text>
        </svg>
      </div>

      {/* Explicit visible text labels & counts — never hidden in tooltips */}
      <div className="flex-1 min-w-0 w-full space-y-2">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
          const isSelected = activeId === seg.id;
          const rowContent = (
            <div className="flex items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[1px] shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="text-[14px] text-[var(--text-primary)] truncate">
                  {seg.label}
                </span>
              </div>
              <div className="text-[14px] tabular-nums text-[var(--text-secondary)] shrink-0">
                <span className="font-semibold text-[var(--text-primary)]">
                  {seg.detailText ?? seg.value}
                </span>
                <span className="text-[12px] text-[var(--text-muted)] ml-1.5">
                  ({pct}%)
                </span>
              </div>
            </div>
          );

          if (onSelectSegment) {
            return (
              <button
                key={seg.id}
                type="button"
                onClick={() => onSelectSegment(seg.id)}
                className={`w-full px-2 py-1 rounded-[4px] text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--bg-active)]'
                    : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                {rowContent}
              </button>
            );
          }

          return (
            <div key={seg.id} className="px-1 py-0.5">
              {rowContent}
            </div>
          );
        })}
      </div>
    </div>
  );
}
