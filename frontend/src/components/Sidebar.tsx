import {
  Activity,
  Building2,
  ClipboardCheck,
  HelpCircle,
  Settings,
  X,
  Zap,
} from 'lucide-react';
import type { CampusMeta, NavTab } from '../types/energy';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  campus: CampusMeta | null;
  campusLoading: boolean;
  pendingFlagCount: number | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const PRIMARY_NAV: Array<{
  id: NavTab;
  label: string;
  icon: typeof Activity;
}> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'buildings', label: 'Buildings', icon: Building2 },
  { id: 'transformers', label: 'Transformers', icon: Zap },
  { id: 'quality', label: 'Data quality', icon: ClipboardCheck },
];

const UTILITY_NAV: Array<{
  id: NavTab;
  label: string;
  icon: typeof Settings;
}> = [
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'help', label: 'Help desk', icon: HelpCircle },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  campus,
  campusLoading,
  pendingFlagCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleNavClick = (tab: NavTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const hasCampusDetails = Boolean(
    campus &&
      (campus.name ||
        campus.locality ||
        campus.streetAddress ||
        campus.latLonBounds ||
        campus.centerCoords ||
        campus.timezone)
  );

  const sidebarBody = (
    <div className="h-full flex flex-col bg-[var(--bg-panel)] border-r border-[var(--border-hairline)] text-[var(--text-primary)] select-none">
      {/* Brand header */}
      <div className="px-5 pt-4 pb-3 flex items-start justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-[19px] font-bold tracking-tight text-[var(--text-primary)] underline underline-offset-4 decoration-[var(--accent)] leading-tight">
            ORViN
          </div>
          <div className="mt-1.5 text-[10.5px] font-semibold tracking-[0.03em] leading-[1.35] text-[var(--text-secondary)] uppercase">
            AI-POWERED ENERGY INTELLIGENCE &amp; WASTE ANALYSIS SYSTEM
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-[4px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Campus context block populated strictly from API */}
      <div className="mx-4 mb-4 px-3 py-3 border-y border-[var(--border-hairline)] text-[13px] leading-[1.45] shrink-0">
        {hasCampusDetails && campus ? (
          <div className="space-y-1">
            {campus.name && (
              <div className="font-semibold text-[var(--text-primary)]">
                {campus.name}
              </div>
            )}
            {campus.locality && (
              <div className="text-[var(--text-secondary)]">{campus.locality}</div>
            )}
            {campus.streetAddress && (
              <div className="text-[var(--text-muted)]">
                {campus.streetAddress}
              </div>
            )}
            {(campus.latLonBounds || campus.centerCoords) && (
              <div className="pt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
                {campus.latLonBounds && (
                  <div>Region covered: {campus.latLonBounds}</div>
                )}
                {campus.centerCoords && (
                  <div>
                    Center {campus.centerCoords}
                    {campus.regionSpan ? ` (${campus.regionSpan})` : ''}
                  </div>
                )}
              </div>
            )}
            {campus.timezone && (
              <div className="text-[12px] text-[var(--text-muted)] tabular-nums">
                Timezone: {campus.timezone}
              </div>
            )}
          </div>
        ) : campusLoading ? (
          <div className="space-y-1.5 text-[var(--text-muted)]">
            <div>Loading campus details...</div>
            <div className="h-3 w-3/4 rounded-[2px] bg-[var(--bg-hover)]" />
            <div className="h-3 w-5/6 rounded-[2px] bg-[var(--bg-hover)]" />
          </div>
        ) : (
          <div className="text-[var(--text-muted)]">
            No campus details configured yet — add setup facts or connect your API in Settings.
          </div>
        )}
      </div>

      {/* Primary navigation */}
      <nav aria-label="Primary sections" className="px-3 space-y-1 shrink-0">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-[4px] text-[15px] transition-colors text-left cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] font-normal'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'quality' &&
                pendingFlagCount !== null &&
                pendingFlagCount > 0 && (
                  <span
                    className="text-[13px] tabular-nums font-medium shrink-0"
                    style={{ color: 'var(--status-watch)' }}
                    aria-label={`${pendingFlagCount} pending`}
                  >
                    {pendingFlagCount}
                  </span>
                )}
            </button>
          );
        })}
      </nav>

      {/* Bottom utility navigation */}
      <div className="mt-auto px-3 py-3 border-t border-[var(--border-hairline)] space-y-1 shrink-0">
        <nav aria-label="Utility sections" className="space-y-1">
          {UTILITY_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[4px] text-[14px] transition-colors text-left cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] font-normal'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[260px] shrink-0 h-full">
        {sidebarBody}
      </aside>

      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 flex"
          role="dialog"
          aria-modal="true"
          aria-label="ORViN navigation"
        >
          <div
            className="fixed inset-0 bg-black/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[280px] max-w-[85vw] h-full">
            {sidebarBody}
          </div>
        </div>
      )}
    </>
  );
}
