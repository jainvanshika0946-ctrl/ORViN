import { Menu } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { fetchOverview } from './services/api';
import type {
  DisplayPreferences,
  NavTab,
  OverviewResponse,
} from './types/energy';
import { BuildingsView } from './views/BuildingsView';
import { DataQualityView } from './views/DataQualityView';
import { HelpDeskView } from './views/HelpDeskView';
import { OverviewView } from './views/OverviewView';
import { SettingsView } from './views/SettingsView';
import { TransformersView } from './views/TransformersView';

const STORAGE_THEME_KEY = 'ced_theme';
const STORAGE_API_KEY = 'ced_api_base_url';
const STORAGE_PREFS_KEY = 'ced_display_prefs';

const TAB_TITLES: Record<NavTab, string> = {
  overview: 'Overview',
  buildings: 'Buildings',
  transformers: 'Transformers',
  quality: 'Data quality',
  settings: 'Settings',
  help: 'Help desk',
};

function readInitialTheme(): 'light' | 'dark' {
  try {
    const saved = window.localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'light';
}

function readInitialApiBaseUrl(): string {
  try {
    return window.localStorage.getItem(STORAGE_API_KEY) ?? '';
  } catch {
    return '';
  }
}

function readInitialPrefs(): DisplayPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DisplayPreferences>;
      return {
        powerUnit: parsed.powerUnit === 'kVA' ? 'kVA' : 'kW',
        decimals: parsed.decimals === 1 ? 1 : 0,
        timeFormat: parsed.timeFormat === '12h' ? '12h' : '24h',
      };
    }
  } catch {
    // Ignore malformed preferences
  }
  return { powerUnit: 'kW', decimals: 0, timeFormat: '24h' };
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(readInitialTheme);
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(readInitialApiBaseUrl);
  const [prefs, setPrefs] = useState<DisplayPreferences>(readInitialPrefs);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedBuildingId, setSelectedBuildingId] = useState<string | null>(
    null
  );
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [focusImportNonce, setFocusImportNonce] = useState<number>(0);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const handleChangePrefs = useCallback((next: DisplayPreferences) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadOverview = useCallback(async (baseUrl: string) => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const res = await fetchOverview(baseUrl);
      setOverview(res);
      setSelectedBuildingId((prev) => {
        if (prev && res.buildings.some((b) => b.id === prev)) return prev;
        return res.buildings[0]?.id ?? null;
      });
    } catch (err) {
      setOverviewError(
        err instanceof Error
          ? err.message
          : 'Could not load campus overview from /overview — check your connection in Settings.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview(apiBaseUrl);
  }, [apiBaseUrl, loadOverview]);

  const handleSaveApiBaseUrl = useCallback((url: string) => {
    setApiBaseUrl(url);
    try {
      window.localStorage.setItem(STORAGE_API_KEY, url);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleNavigateToBuilding = useCallback((buildingId: string) => {
    setSelectedBuildingId(buildingId);
    setActiveTab('buildings');
  }, []);

  const handleOpenSettingsImport = useCallback(() => {
    setActiveTab('settings');
    setFocusImportNonce((n) => n + 1);
  }, []);

  const pendingFlagCount =
    overview?.keyMetrics.find((m) => m.id === 'flags')?.value ?? null;
  const campusTimezone = overview?.campus?.timezone ?? 'UTC';
  const tariffInrPerKwh = overview?.tariffInrPerKwh ?? 0;
  const assumedPowerFactor = overview?.assumedPowerFactor ?? 1;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Mobile compact header (hidden on desktop) */}
      <div className="lg:hidden h-12 px-4 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="p-1.5 -ml-1.5 rounded-[4px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex items-baseline gap-2 truncate">
            <span className="text-[16px] font-bold tracking-tight underline underline-offset-2 decoration-[var(--accent)] shrink-0">
              ORViN
            </span>
            <span className="hidden sm:inline text-[11px] font-medium text-[var(--text-muted)] truncate uppercase tracking-wide">
              AI-Powered Energy Intelligence &amp; Waste Analysis System
            </span>
          </div>
        </div>
        <span className="text-[13px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
          {TAB_TITLES[activeTab]}
        </span>
      </div>

      {/* Left sidebar */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        campus={overview?.campus ?? null}
        campusLoading={overviewLoading && !overview}
        pendingFlagCount={pendingFlagCount}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      {/* Right main workspace */}
      <main className="flex-1 min-w-0 min-h-0 overflow-y-auto lg:overflow-hidden desk-scroll">
        {activeTab === 'overview' && (
          <OverviewView
            data={overview}
            loading={overviewLoading}
            error={overviewError}
            prefs={prefs}
            onRefresh={() => loadOverview(apiBaseUrl)}
            onSelectBuilding={handleNavigateToBuilding}
            onOpenSettings={handleOpenSettingsImport}
          />
        )}

        {activeTab === 'buildings' && (
          <BuildingsView
            apiBaseUrl={apiBaseUrl}
            buildings={overview?.buildings ?? []}
            selectedBuildingId={selectedBuildingId}
            onSelectBuilding={setSelectedBuildingId}
            tariffInrPerKwh={tariffInrPerKwh}
            assumedPowerFactor={assumedPowerFactor}
            prefs={prefs}
            onOpenSettings={handleOpenSettingsImport}
          />
        )}

        {activeTab === 'transformers' && (
          <TransformersView
            apiBaseUrl={apiBaseUrl}
            prefs={prefs}
            onSelectBuilding={handleNavigateToBuilding}
            onOpenSettings={handleOpenSettingsImport}
          />
        )}

        {activeTab === 'quality' && (
          <DataQualityView
            apiBaseUrl={apiBaseUrl}
            timezone={campusTimezone}
            prefs={prefs}
            onSelectBuilding={handleNavigateToBuilding}
            onOpenSettings={handleOpenSettingsImport}
            onFlagsChanged={() => loadOverview(apiBaseUrl)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            theme={theme}
            onSetTheme={setTheme}
            apiBaseUrl={apiBaseUrl}
            onSaveApiBaseUrl={handleSaveApiBaseUrl}
            prefs={prefs}
            onChangePrefs={handleChangePrefs}
            onDataUpdated={() => loadOverview(apiBaseUrl)}
            focusImportNonce={focusImportNonce}
          />
        )}

        {activeTab === 'help' && (
          <HelpDeskView
            support={overview?.support ?? null}
            campusName={overview?.campus?.name ?? null}
          />
        )}
      </main>
    </div>
  );
}
