import type { StatusLevel } from '../types/energy';
import { STATUS_COLORS, STATUS_LABELS } from '../utils/format';

interface StatusLabelProps {
  status: StatusLevel;
  className?: string;
}

export function StatusLabel({ status, className = '' }: StatusLabelProps) {
  const color = STATUS_COLORS[status];
  const label = STATUS_LABELS[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap shrink-0 ${className}`}
      style={{ color: color.text }}
    >
      <span
        aria-hidden="true"
        className="w-2 h-2 rounded-[1px] shrink-0"
        style={{ backgroundColor: color.text }}
      />
      <span>{label}</span>
    </span>
  );
}
