interface StateNoticeProps {
  kind: 'loading' | 'empty' | 'error';
  message: string;
  onRetry?: () => void;
  onOpenSettings?: () => void;
}

export function StateNotice({
  kind,
  message,
  onRetry,
  onOpenSettings,
}: StateNoticeProps) {
  if (kind === 'loading') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-5 flex flex-col gap-3"
      >
        <p className="text-[15px] text-[var(--text-secondary)]">{message}</p>
        <div className="space-y-2.5" aria-hidden="true">
          <div className="h-3.5 w-2/3 rounded-[2px] bg-[var(--bg-hover)]" />
          <div className="h-3.5 w-1/2 rounded-[2px] bg-[var(--bg-hover)]" />
          <div className="h-3.5 w-3/4 rounded-[2px] bg-[var(--bg-hover)]" />
        </div>
      </div>
    );
  }

  const isError = kind === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
    >
      <p
        className="text-[15px] leading-relaxed"
        style={{
          color: isError ? 'var(--status-alert)' : 'var(--text-secondary)',
        }}
      >
        {message}
      </p>
      {(onRetry || onOpenSettings) && (
        <div className="flex items-center gap-2 shrink-0">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-2 text-[14px] font-medium rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Try again
            </button>
          )}
          {onOpenSettings && isError && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3.5 py-2 text-[14px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open settings
            </button>
          )}
        </div>
      )}
    </div>
  );
}
