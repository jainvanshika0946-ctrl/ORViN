import type { DisplayPreferences, StatusLevel } from '../types/energy';

export const STATUS_LABELS: Record<StatusLevel, string> = {
  normal: 'Normal',
  watch: 'Watch',
  needs_look: 'Needs look',
};

export const STATUS_COLORS: Record<
  StatusLevel,
  { text: string; bg: string; cssVar: string }
> = {
  normal: {
    text: 'var(--status-normal)',
    bg: 'var(--status-normal-bg)',
    cssVar: 'var(--status-normal)',
  },
  watch: {
    text: 'var(--status-watch)',
    bg: 'var(--status-watch-bg)',
    cssVar: 'var(--status-watch)',
  },
  needs_look: {
    text: 'var(--status-alert)',
    bg: 'var(--status-alert-bg)',
    cssVar: 'var(--status-alert)',
  },
};

/**
 * Single canonical rounding helper used across all views so values never drift
 * or round differently between Overview, Buildings, Transformers, and Data quality.
 */
export function roundValue(value: number, decimals: 0 | 1 = 0): number {
  if (!Number.isFinite(value)) return 0;
  const factor = decimals === 1 ? 10 : 1;
  return Math.round(value * factor) / factor;
}

/**
 * Single canonical percentage calculation (rounded once to integer percent).
 */
export function roundPercent(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 100);
}

export function formatPercent(pct: number): string {
  if (!Number.isFinite(pct)) return '0%';
  return `${Math.round(pct)}%`;
}

/**
 * Apparent power in kVA derived from active power (kW) and assumed power factor.
 */
export function computeApparentKva(
  kw: number,
  assumedPowerFactor: number
): number {
  if (!Number.isFinite(kw)) return 0;
  const pf =
    Number.isFinite(assumedPowerFactor) && assumedPowerFactor > 0
      ? assumedPowerFactor
      : 1;
  return kw / pf;
}

export function formatPowerNumber(
  kw: number,
  prefs: DisplayPreferences,
  assumedPowerFactor?: number
): string {
  const numeric =
    prefs.powerUnit === 'kVA' &&
    assumedPowerFactor !== undefined &&
    assumedPowerFactor > 0
      ? computeApparentKva(kw, assumedPowerFactor)
      : kw;
  return roundValue(numeric, prefs.decimals).toFixed(prefs.decimals);
}

export function formatPower(
  kw: number,
  prefs: DisplayPreferences,
  assumedPowerFactor?: number
): string {
  const num = formatPowerNumber(kw, prefs, assumedPowerFactor);
  const unit = prefs.powerUnit === 'kVA' ? 'kVA est.' : 'kW';
  return `${num} ${unit}`;
}

export function formatKva(kva: number, decimals: 0 | 1 = 0): string {
  return `${roundValue(kva, decimals).toFixed(decimals)} kVA est.`;
}

export function formatKwh(kwh: number, decimals: 0 | 1 = 0): string {
  const rounded = roundValue(kwh, decimals);
  return `${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} kWh`;
}

export function formatInr(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
}

export function formatTariffInr(tariffPerKwh: number): string {
  if (!Number.isFinite(tariffPerKwh)) return '₹0.00/kWh';
  return `₹${tariffPerKwh.toFixed(2)}/kWh`;
}

export function formatPowerFactor(pf: number): string {
  if (!Number.isFinite(pf)) return '—';
  return pf.toFixed(2);
}

/**
 * Strictly hourly hour label (HH:00 in 24h or 12am..11pm in 12h) matching BDG2 hourly cadence.
 */
export function formatHourLabel(
  hourIndex: number,
  timeFormat: DisplayPreferences['timeFormat']
): string {
  const h = ((Math.floor(hourIndex) % 24) + 24) % 24;
  if (timeFormat === '24h') {
    return `${String(h).padStart(2, '0')}:00`;
  }
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}${suffix}`;
}

/**
 * Strictly hourly timestamp formatting (HH:00 — never sub-hourly minutes) using configured timezone when provided.
 */
export function formatHourlyTimestamp(
  iso: string,
  timeFormat: DisplayPreferences['timeFormat'],
  timezone?: string
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  // Snap display to top of the hour (hourly BDG2 cadence)
  const snapped = new Date(date.getTime());
  snapped.setUTCMinutes(0, 0, 0);

  const validTz = timezone && timezone.trim().length > 0 ? timezone : undefined;
  try {
    const datePart = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: validTz,
    }).format(snapped);

    const hourParts = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      hour12: false,
      timeZone: validTz,
    }).formatToParts(snapped);

    const hourVal = Number(
      hourParts.find((p) => p.type === 'hour')?.value ?? '0'
    );
    const normalizedHour = hourVal === 24 ? 0 : hourVal;

    if (timeFormat === '24h') {
      return `${datePart}, ${String(normalizedHour).padStart(2, '0')}:00`;
    }
    const suffix = normalizedHour >= 12 ? 'pm' : 'am';
    const hour12 = normalizedHour % 12 === 0 ? 12 : normalizedHour % 12;
    return `${datePart}, ${hour12}:00 ${suffix}`;
  } catch {
    const h = snapped.getUTCHours();
    const datePart = snapped.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    return `${datePart}, ${formatHourLabel(h, timeFormat)}`;
  }
}

export function getOperatingStatusFromPct(pct: number): StatusLevel {
  const rounded = Math.round(pct);
  if (rounded >= 85) return 'needs_look';
  if (rounded >= 70) return 'watch';
  return 'normal';
}
