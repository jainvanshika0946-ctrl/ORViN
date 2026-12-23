import { Check, RefreshCw, Upload } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StateNotice } from '../components/StateNotice';
import { fetchQualityFlags, submitQualityReview } from '../services/api';
import type {
  DisplayPreferences,
  QualityFlag,
  QualityFlagsResponse,
} from '../types/energy';
import { formatHourlyTimestamp } from '../utils/format';

interface DataQualityViewProps {
  apiBaseUrl: string;
  timezone: string;
  prefs: DisplayPreferences;
  onSelectBuilding: (buildingId: string) => void;
  onOpenSettings: () => void;
  onFlagsChanged: () => void;
}

export function DataQualityView({
  apiBaseUrl,
  timezone,
  prefs,
  onSelectBuilding,
  onOpenSettings,
  onFlagsChanged,
}: DataQualityViewProps) {
  const [data, setData] = useState<QualityFlagsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'pending' | 'reviewed' | 'all'>(
    'pending'
  );
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchQualityFlags(apiBaseUrl)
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
              : 'Could not load flagged readings from /quality/flags — check your connection in Settings.'
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, reloadNonce]);

  const handleReview = async (
    flag: QualityFlag,
    decision: 'meter_error' | 'real_use'
  ) => {
    setSubmittingId(flag.id);
    setActionError(null);

    try {
      const response = await submitQualityReview(apiBaseUrl, {
        id: flag.id,
        decision,
      });

      setData((prev) => {
        if (!prev) return prev;
        const nextFlags = prev.flags.map((item) =>
          item.id === flag.id ? response.flag : item
        );
        const issueCounts = new Map<string, number>();
        for (const item of nextFlags) {
          if (item.status === 'pending') {
            issueCounts.set(
              item.issueType,
              (issueCounts.get(item.issueType) ?? 0) + 1
            );
          }
        }
        const issueBreakdown = Array.from(issueCounts.entries())
          .map(([issueType, count]) => ({ issueType, count }))
          .sort((a, b) => b.count - a.count);

        const total = Math.max(1, response.counts.totalReadings);
        const verifiedPct = ((response.counts.verified / total) * 100).toFixed(1);
        const summarySentence =
          response.counts.flagged === 0
            ? `${verifiedPct}% of hourly meter readings were verified automatically, and no flagged readings are waiting for review.`
            : `${verifiedPct}% of hourly meter readings were verified automatically; ${response.counts.flagged} flagged ${response.counts.flagged === 1 ? 'reading is' : 'readings are'} waiting for your review.`;

        return {
          ...prev,
          summarySentence,
          counts: response.counts,
          issueBreakdown,
          flags: nextFlags,
        };
      });

      setConfirmation(response.message);
      onFlagsChanged();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not save your decision to /quality/review — check your connection in Settings.'
      );
    } finally {
      setSubmittingId(null);
    }
  };

  const visibleFlags = useMemo(() => {
    if (!data) return [];
    if (filter === 'pending') {
      return data.flags.filter((f) => f.status === 'pending');
    }
    if (filter === 'reviewed') {
      return data.flags.filter((f) => f.status !== 'pending');
    }
    return data.flags;
  }, [data, filter]);

  if (loading && !data) {
    return (
      <div className="p-5">
        <StateNotice
          kind="loading"
          message="Loading hourly meter data quality summary from /quality/flags..."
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

  if (!data || (data.counts.totalReadings === 0 && data.flags.length === 0)) {
    return (
      <div className="p-5 space-y-3">
        <header className="flex items-start justify-between gap-4">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Data quality
          </h1>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Import CSV</span>
          </button>
        </header>
        <StateNotice
          kind="empty"
          message={
            data?.summarySentence ||
            'No hourly meter readings have been imported yet — use Import CSV in Settings to load readings.'
          }
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      </div>
    );
  }

  const { counts } = data;
  const total = Math.max(1, counts.totalReadings);
  const verifiedPct = (counts.verified / total) * 100;
  const resolvedPct = (counts.resolved / total) * 100;
  const flaggedPct = (counts.flagged / total) * 100;

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      {/* Header with small unobtrusive Import CSV button */}
      <header className="flex items-start justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
            Data quality
          </h1>
          <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
            {data.summarySentence}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Import CSV</span>
          </button>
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
        </div>
      </header>

      {/* Top reliability breakdown + issue type summary */}
      <section
        aria-label="Reading reliability summary"
        className="grid grid-cols-1 lg:grid-cols-12 gap-3 shrink-0"
      >
        <div className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Hourly reading reliability
            </h2>
            <span className="text-[13px] tabular-nums text-[var(--text-muted)]">
              {counts.totalReadings.toLocaleString()} hourly readings checked
            </span>
          </div>

          <div
            className="h-4 w-full flex rounded-[2px] overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
            role="img"
            aria-label={`Verified ${counts.verified} (${verifiedPct.toFixed(1)}%), Resolved ${counts.resolved} (${resolvedPct.toFixed(1)}%), Flagged ${counts.flagged} (${flaggedPct.toFixed(1)}%)`}
          >
            <div
              style={{
                width: `${verifiedPct}%`,
                backgroundColor: 'var(--status-normal)',
              }}
            />
            {counts.resolved > 0 && (
              <div
                style={{
                  width: `${Math.max(resolvedPct, 1.5)}%`,
                  backgroundColor: 'var(--chart-actual)',
                }}
              />
            )}
            {counts.flagged > 0 && (
              <div
                style={{
                  width: `${Math.max(flaggedPct, 1.5)}%`,
                  backgroundColor: 'var(--status-watch)',
                }}
              />
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-[var(--border-hairline)] pt-1">
            <div className="pr-3">
              <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[1px]"
                  style={{ backgroundColor: 'var(--status-normal)' }}
                />
                <span>Verified</span>
              </div>
              <div className="text-[18px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                {counts.verified.toLocaleString()}
                <span className="text-[12px] font-normal text-[var(--text-muted)] ml-1.5">
                  ({verifiedPct.toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="px-3">
              <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[1px]"
                  style={{ backgroundColor: 'var(--status-watch)' }}
                />
                <span>Flagged</span>
              </div>
              <div className="text-[18px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                {counts.flagged}
                <span className="text-[12px] font-normal text-[var(--text-muted)] ml-1.5">
                  waiting review
                </span>
              </div>
            </div>

            <div className="pl-3">
              <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-[1px]"
                  style={{ backgroundColor: 'var(--chart-actual)' }}
                />
                <span>Resolved</span>
              </div>
              <div className="text-[18px] font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
                {counts.resolved}
                <span className="text-[12px] font-normal text-[var(--text-muted)] ml-1.5">
                  ({counts.meterErrors} errors, {counts.realUseConfirmed} real)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Breakdown by issue type */}
        <div className="lg:col-span-5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 flex flex-col justify-between">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)] mb-2">
            Open flags by issue type
          </h2>
          {data.issueBreakdown.length === 0 ? (
            <p className="text-[14px] text-[var(--text-muted)]">
              No open meter issues are waiting for review.
            </p>
          ) : (
            <div className="space-y-2">
              {data.issueBreakdown.map((item) => {
                const maxCount = Math.max(
                  ...data.issueBreakdown.map((i) => i.count),
                  1
                );
                const barWidth = (item.count / maxCount) * 100;
                return (
                  <div key={item.issueType} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="text-[var(--text-primary)] truncate">
                        {item.issueType}
                      </span>
                      <span className="tabular-nums font-semibold text-[var(--text-secondary)] shrink-0">
                        {item.count}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[var(--bg-subtle)] rounded-[1px] overflow-hidden">
                      <div
                        className="h-full"
                        style={{
                          width: `${barWidth}%`,
                          backgroundColor: 'var(--chart-series-2)',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Non-intrusive review confirmation or action error */}
      {confirmation && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-2 rounded-[4px] border flex items-center justify-between gap-3 text-[14px] shrink-0"
          style={{
            backgroundColor: 'var(--status-normal-bg)',
            borderColor: 'var(--status-normal)',
            color: 'var(--status-normal)',
          }}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{confirmation}</span>
          </span>
          <button
            type="button"
            onClick={() => setConfirmation(null)}
            className="text-[12px] underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="px-4 py-2 rounded-[4px] border flex items-center justify-between gap-3 text-[14px] shrink-0"
          style={{
            backgroundColor: 'var(--status-alert-bg)',
            borderColor: 'var(--status-alert)',
            color: 'var(--status-alert)',
          }}
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-[12px] underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Internally scrollable list of flagged hourly readings */}
      <section
        aria-label="Flagged readings queue"
        className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:flex-1 lg:min-h-0 max-h-[460px] lg:max-h-none"
      >
        <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            Flagged hourly readings
          </h2>
          <div
            role="group"
            aria-label="Filter readings by review state"
            className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
          >
            {(
              [
                { id: 'pending', label: `Pending (${counts.flagged})` },
                { id: 'reviewed', label: 'Reviewed' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((opt, idx) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  idx > 0 ? 'border-l border-[var(--border-hairline)]' : ''
                } ${
                  filter === opt.id
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto desk-scroll divide-y divide-[var(--border-hairline)]">
          {visibleFlags.length === 0 ? (
            <div className="p-5 text-[15px] text-[var(--text-secondary)]">
              {filter === 'pending'
                ? 'No flagged readings are waiting for review right now.'
                : 'No meter readings match this filter.'}
            </div>
          ) : (
            visibleFlags.map((flag) => {
              const isBusy = submittingId === flag.id;
              return (
                <div
                  key={flag.id}
                  className="px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[14px]">
                      <button
                        type="button"
                        onClick={() => onSelectBuilding(flag.buildingId)}
                        className="font-semibold text-[var(--accent)] hover:underline text-left cursor-pointer"
                      >
                        {flag.buildingName}
                      </button>
                      <span
                        aria-hidden="true"
                        className="text-[var(--text-muted)]"
                      >
                        ·
                      </span>
                      <span className="text-[13px] text-[var(--text-muted)] tabular-nums">
                        {flag.meterId}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-[var(--text-muted)]"
                      >
                        ·
                      </span>
                      <span className="text-[13px] text-[var(--text-secondary)] tabular-nums">
                        {formatHourlyTimestamp(
                          flag.timestamp,
                          prefs.timeFormat,
                          timezone
                        )}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-[var(--text-muted)]"
                      >
                        ·
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--text-primary)]">
                        {flag.value.toFixed(1)} {flag.unit}
                      </span>
                    </div>
                    <p className="text-[14px] text-[var(--text-secondary)] leading-snug">
                      {flag.reason}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {flag.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleReview(flag, 'meter_error')}
                          className="px-3 py-1.5 text-[13px] font-medium rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? 'Saving...' : 'This is a meter error'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleReview(flag, 'real_use')}
                          className="px-3 py-1.5 text-[13px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? 'Saving...' : 'Keep as real use'}
                        </button>
                      </>
                    ) : (
                      <span
                        className="text-[13px] font-medium whitespace-nowrap"
                        style={{
                          color:
                            flag.status === 'meter_error'
                              ? 'var(--status-watch)'
                              : 'var(--status-normal)',
                        }}
                      >
                        {flag.status === 'meter_error'
                          ? 'Marked as meter error'
                          : 'Kept as real use'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
