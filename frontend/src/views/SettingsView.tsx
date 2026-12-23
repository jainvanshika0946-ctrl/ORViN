import { Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  fetchOverview,
  fetchSettings,
  updateSettings,
  uploadMeterCsv,
  validateApiBaseUrl,
} from '../services/api';
import type {
  BuildingSanctionedSetting,
  DisplayPreferences,
  SettingsResponse,
  TransformerCapacitySetting,
} from '../types/energy';
import { formatHourlyTimestamp } from '../utils/format';

interface SettingsViewProps {
  theme: 'light' | 'dark';
  onSetTheme: (theme: 'light' | 'dark') => void;
  apiBaseUrl: string;
  onSaveApiBaseUrl: (url: string) => void;
  prefs: DisplayPreferences;
  onChangePrefs: (next: DisplayPreferences) => void;
  onDataUpdated: () => void;
  focusImportNonce?: number;
}

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Australia/Sydney',
];

export function SettingsView({
  theme,
  onSetTheme,
  apiBaseUrl,
  onSaveApiBaseUrl,
  prefs,
  onChangePrefs,
  onDataUpdated,
  focusImportNonce = 0,
}: SettingsViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Backend settings state (GET /settings)
  const [settingsData, setSettingsData] = useState<SettingsResponse | null>(
    null
  );
  const [settingsLoading, setSettingsLoading] = useState<boolean>(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Editable Setup facts form state
  const [campusName, setCampusName] = useState<string>('');
  const [campusAddress, setCampusAddress] = useState<string>('');
  const [campusBounds, setCampusBounds] = useState<string>('');
  const [tariffInput, setTariffInput] = useState<string>('');
  const [timezoneInput, setTimezoneInput] = useState<string>('UTC');
  const [pfInput, setPfInput] = useState<string>('');
  const [buildingLimits, setBuildingLimits] = useState<
    BuildingSanctionedSetting[]
  >([]);
  const [transformerRatings, setTransformerRatings] = useState<
    TransformerCapacitySetting[]
  >([]);

  const [savingSetup, setSavingSetup] = useState<boolean>(false);
  const [setupFeedback, setSetupFeedback] = useState<{
    kind: 'idle' | 'ok' | 'error';
    message: string;
  }>({ kind: 'idle', message: '' });

  // CSV upload state (POST /ingest/csv)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadingCsv, setUploadingCsv] = useState<boolean>(false);
  const [csvFeedback, setCsvFeedback] = useState<{
    kind: 'idle' | 'ok' | 'error';
    message: string;
  }>({ kind: 'idle', message: '' });

  // API connection state
  const [draftUrl, setDraftUrl] = useState<string>(apiBaseUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<{
    kind: 'idle' | 'testing' | 'ok' | 'fail';
    message: string;
  }>({ kind: 'idle', message: '' });

  const hydrateForm = (res: SettingsResponse) => {
    setSettingsData(res);
    setCampusName(res.campus?.name ?? '');
    setCampusAddress(res.campus?.streetAddress ?? '');
    setCampusBounds(res.campus?.latLonBounds ?? '');
    setTariffInput(String(res.tariffInrPerKwh));
    setTimezoneInput(res.timezone || 'UTC');
    setPfInput(res.assumedPowerFactor.toFixed(2));
    setBuildingLimits(res.buildingSanctionedKw ?? []);
    setTransformerRatings(res.transformerRatedKva ?? []);
  };

  const loadSettings = async (baseUrl: string) => {
    setSettingsLoading(true);
    setSettingsError(null);
    try {
      const res = await fetchSettings(baseUrl);
      hydrateForm(res);
    } catch (err) {
      setSettingsError(
        err instanceof Error
          ? err.message
          : 'Could not load setup facts from /settings — check your connection below.'
      );
    } finally {
      setSettingsLoading(false);
    }
  };

  useEffect(() => {
    setDraftUrl(apiBaseUrl);
    loadSettings(apiBaseUrl);
  }, [apiBaseUrl]);

  useEffect(() => {
    if (focusImportNonce > 0 && fileInputRef.current) {
      fileInputRef.current.focus();
    }
  }, [focusImportNonce]);

  const handleUploadCsv = async () => {
    if (!selectedFile) {
      setCsvFeedback({
        kind: 'error',
        message: 'Choose a .csv meter file before uploading.',
      });
      return;
    }

    setUploadingCsv(true);
    setCsvFeedback({
      kind: 'idle',
      message: `Uploading ${selectedFile.name} to /ingest/csv...`,
    });

    try {
      const result = await uploadMeterCsv(apiBaseUrl, selectedFile);
      setCsvFeedback({
        kind: 'ok',
        message: result.message,
      });
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      await loadSettings(apiBaseUrl);
      onDataUpdated();
    } catch (err) {
      setCsvFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Could not import meter CSV via /ingest/csv — check the file format and try again.',
      });
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleSaveSetupFacts = async () => {
    const tariffVal = Number(tariffInput);
    const pfVal = Number(pfInput);

    if (!Number.isFinite(tariffVal) || tariffVal < 0 || tariffVal > 500) {
      setSetupFeedback({
        kind: 'error',
        message: 'Enter an electricity tariff between ₹0 and ₹500 per kWh.',
      });
      return;
    }
    if (!Number.isFinite(pfVal) || pfVal < 0.5 || pfVal > 1.0) {
      setSetupFeedback({
        kind: 'error',
        message: 'Enter an assumed power factor between 0.50 and 1.00.',
      });
      return;
    }

    for (const b of buildingLimits) {
      if (!Number.isFinite(b.sanctionedKw) || b.sanctionedKw <= 0) {
        setSetupFeedback({
          kind: 'error',
          message: `Sanctioned load for ${b.name} must be a positive kW value.`,
        });
        return;
      }
    }

    for (const tx of transformerRatings) {
      if (!Number.isFinite(tx.ratedKva) || tx.ratedKva <= 0) {
        setSetupFeedback({
          kind: 'error',
          message: `Rated capacity for ${tx.name} must be a positive kVA value.`,
        });
        return;
      }
    }

    setSavingSetup(true);
    setSetupFeedback({ kind: 'idle', message: '' });

    try {
      const updated = await updateSettings(apiBaseUrl, {
        campus: {
          name: campusName.trim(),
          streetAddress: campusAddress.trim(),
          latLonBounds: campusBounds.trim(),
        },
        tariffInrPerKwh: tariffVal,
        timezone: timezoneInput,
        assumedPowerFactor: pfVal,
        buildingSanctionedKw: buildingLimits.map((b) => ({
          id: b.id,
          sanctionedKw: b.sanctionedKw,
        })),
        transformerRatedKva: transformerRatings.map((t) => ({
          id: t.id,
          ratedKva: t.ratedKva,
        })),
      });
      hydrateForm(updated);
      setSetupFeedback({
        kind: 'ok',
        message:
          'Saved setup facts and recalculated kVA estimates and avoidable ₹ costs across all screens.',
      });
      onDataUpdated();
    } catch (err) {
      setSetupFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Could not save setup facts to /settings — check your connection and try again.',
      });
    } finally {
      setSavingSetup(false);
    }
  };

  const handleTestConnection = async () => {
    const check = validateApiBaseUrl(draftUrl);
    if (!check.valid) {
      setUrlError(check.error ?? 'Invalid URL.');
      setTestStatus({ kind: 'idle', message: '' });
      return;
    }
    setUrlError(null);
    setTestStatus({ kind: 'testing', message: 'Checking /overview endpoint...' });

    try {
      const res = await fetchOverview(check.normalized);
      const countMsg =
        res.buildings.length > 0
          ? `loaded ${res.buildings.length} buildings and ${res.buildingsByTransformer.length} transformers`
          : 'server is reachable (no meter CSV imported yet)';
      setTestStatus({
        kind: 'ok',
        message: `Connected to API — ${countMsg}.`,
      });
    } catch (err) {
      setTestStatus({
        kind: 'fail',
        message:
          err instanceof Error
            ? err.message
            : 'Could not reach /overview at that address — check the URL and try again.',
      });
    }
  };

  const handleSaveUrl = () => {
    const check = validateApiBaseUrl(draftUrl);
    if (!check.valid) {
      setUrlError(check.error ?? 'Invalid URL.');
      return;
    }
    setUrlError(null);
    onSaveApiBaseUrl(check.normalized);
    setTestStatus({
      kind: 'ok',
      message:
        check.normalized === ''
          ? 'Saved built-in server address and refreshed data.'
          : `Saved API base URL (${check.normalized}) and refreshed data.`,
    });
  };

  const handleResetUrl = () => {
    setDraftUrl('');
    setUrlError(null);
    onSaveApiBaseUrl('');
    setTestStatus({
      kind: 'ok',
      message: 'Restored default built-in server address.',
    });
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(timezoneInput)
    ? COMMON_TIMEZONES
    : [timezoneInput, ...COMMON_TIMEZONES];

  const pipeline = settingsData?.pipeline;

  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      <header className="shrink-0">
        <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
          Settings
        </h1>
        <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
          Import hourly meter readings, edit one-time campus setup facts, and manage appearance or API connection.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:flex-1 lg:min-h-0">
        {/* Left column: Section 1 (Data import) + Section 3 (Appearance & connection) */}
        <div className="lg:col-span-5 flex flex-col gap-3 lg:min-h-0 overflow-y-auto desk-scroll pr-0.5">
          {/* 1. Data import (Input 1 — Meter readings) */}
          <section
            aria-label="Data import"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 space-y-3 shrink-0"
          >
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                1. Data import (meter readings)
              </h2>
              <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
                Upload an hourly meter CSV (BDG2 wide or long format, HH:00 intervals) to populate all campus screens.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                ref={fileInputRef}
                id="meter-csv-input"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setSelectedFile(f);
                  setCsvFeedback({ kind: 'idle', message: '' });
                }}
                aria-label="Choose hourly meter CSV file"
                className="block w-full text-[13px] text-[var(--text-secondary)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[4px] file:border file:border-[var(--border-strong)] file:text-[13px] file:font-medium file:bg-[var(--bg-subtle)] file:text-[var(--text-primary)] hover:file:bg-[var(--bg-hover)] file:cursor-pointer cursor-pointer"
              />
              <button
                type="button"
                onClick={handleUploadCsv}
                disabled={uploadingCsv}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {uploadingCsv ? 'Uploading...' : 'Upload meter CSV'}
                </span>
              </button>
            </div>

            {csvFeedback.message && (
              <p
                role="status"
                aria-live="polite"
                className="text-[13px]"
                style={{
                  color:
                    csvFeedback.kind === 'ok'
                      ? 'var(--status-normal)'
                      : csvFeedback.kind === 'error'
                        ? 'var(--status-alert)'
                        : 'var(--text-secondary)',
                }}
              >
                {csvFeedback.message}
              </p>
            )}

            {/* Data pipeline status from backend */}
            <div className="border-t border-[var(--border-hairline)] pt-2.5 space-y-1 text-[12px] text-[var(--text-secondary)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Data source</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {pipeline?.dataSource ??
                    (settingsLoading ? 'Checking...' : 'Unavailable')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Last import</span>
                <span className="tabular-nums text-[var(--text-primary)]">
                  {pipeline?.lastImportAt
                    ? formatHourlyTimestamp(
                        pipeline.lastImportAt,
                        prefs.timeFormat,
                        timezoneInput
                      )
                    : 'Not imported yet'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Granularity</span>
                <span className="text-[var(--text-primary)]">
                  {pipeline?.granularity ?? 'Hourly (HH:00, 1 kW × 1h = 1 kWh)'}
                </span>
              </div>
              {pipeline && pipeline.importedRows > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Loaded rows</span>
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {pipeline.importedRows.toLocaleString()} readings ·{' '}
                    {pipeline.buildingCount} buildings ·{' '}
                    {pipeline.transformerCount} transformers
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* 3. Appearance & connection */}
          <section
            aria-label="Appearance and connection"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 space-y-3.5 shrink-0"
          >
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              3. Appearance and connection
            </h2>

            {/* Light / Dark mode */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Theme
              </span>
              <div
                role="group"
                aria-label="Color theme"
                className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[13px]"
              >
                <button
                  type="button"
                  onClick={() => onSetTheme('light')}
                  aria-pressed={theme === 'light'}
                  className={`px-3 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    theme === 'light'
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  Light mode
                </button>
                <button
                  type="button"
                  onClick={() => onSetTheme('dark')}
                  aria-pressed={theme === 'dark'}
                  className={`px-3 py-1 border-l border-[var(--border-hairline)] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  Dark mode
                </button>
              </div>
            </div>

            {/* Display & unit preferences */}
            <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2.5 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">
                  Building display unit
                </span>
                <div
                  role="group"
                  aria-label="Power unit"
                  className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
                >
                  {(['kW', 'kVA'] as const).map((unit, idx) => (
                    <button
                      key={unit}
                      type="button"
                      onClick={() =>
                        onChangePrefs({ ...prefs, powerUnit: unit })
                      }
                      aria-pressed={prefs.powerUnit === unit}
                      className={`px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx > 0
                          ? 'border-l border-[var(--border-hairline)]'
                          : ''
                      } ${
                        prefs.powerUnit === unit
                          ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                          : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {unit === 'kVA' ? 'kVA est.' : 'kW'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">
                  Decimals and clock
                </span>
                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label="Decimal precision"
                    className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
                  >
                    {([0, 1] as const).map((dec, idx) => (
                      <button
                        key={dec}
                        type="button"
                        onClick={() =>
                          onChangePrefs({ ...prefs, decimals: dec })
                        }
                        aria-pressed={prefs.decimals === dec}
                        className={`px-2 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          idx > 0
                            ? 'border-l border-[var(--border-hairline)]'
                            : ''
                        } ${
                          prefs.decimals === dec
                            ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                            : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {dec === 0 ? '0 dec' : '0.0'}
                      </button>
                    ))}
                  </div>
                  <div
                    role="group"
                    aria-label="Clock format"
                    className="inline-flex border border-[var(--border-hairline)] rounded-[4px] overflow-hidden text-[12px]"
                  >
                    {(['24h', '12h'] as const).map((fmt, idx) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() =>
                          onChangePrefs({ ...prefs, timeFormat: fmt })
                        }
                        aria-pressed={prefs.timeFormat === fmt}
                        className={`px-2 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          idx > 0
                            ? 'border-l border-[var(--border-hairline)]'
                            : ''
                        } ${
                          prefs.timeFormat === fmt
                            ? 'bg-[var(--bg-active)] text-[var(--accent)] font-semibold'
                            : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {fmt === '24h' ? '24h' : '12h'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <p className="text-[12px] text-[var(--text-muted)] leading-snug">
                Transformer load is always compared in estimated kVA against rated kVA (using the assumed power factor in Setup facts).
              </p>
            </div>

            {/* API base URL */}
            <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
              <label
                htmlFor="api-base-url-input"
                className="block text-[13px] font-medium text-[var(--text-primary)]"
              >
                API base URL
              </label>
              <input
                id="api-base-url-input"
                type="text"
                value={draftUrl}
                onChange={(e) => {
                  setDraftUrl(e.target.value);
                  setUrlError(null);
                }}
                placeholder="Blank (same origin) or https://your-api-host"
                className="w-full px-3 py-1.5 text-[13px] rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              {urlError && (
                <p
                  className="text-[12px]"
                  style={{ color: 'var(--status-alert)' }}
                >
                  {urlError}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testStatus.kind === 'testing'}
                  className="px-3 py-1.5 text-[12px] font-medium rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {testStatus.kind === 'testing'
                    ? 'Checking...'
                    : 'Test connection'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveUrl}
                  className="px-3 py-1.5 text-[12px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save and reload
                </button>
                <button
                  type="button"
                  onClick={handleResetUrl}
                  className="px-2 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Reset
                </button>
              </div>
              {testStatus.kind !== 'idle' && (
                <p
                  role="status"
                  aria-live="polite"
                  className="text-[12px]"
                  style={{
                    color:
                      testStatus.kind === 'ok'
                        ? 'var(--status-normal)'
                        : testStatus.kind === 'fail'
                          ? 'var(--status-alert)'
                          : 'var(--text-secondary)',
                  }}
                >
                  {testStatus.message}
                </p>
              )}
            </div>
          </section>
        </div>

        {/* Right column: Section 2 — Setup facts (GET /settings & PUT /settings) */}
        <section
          aria-label="Campus setup facts"
          className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:min-h-0"
        >
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              2. Setup facts (one-time campus configuration)
            </h2>
            <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
              Loaded from /settings and saved via PUT /settings. Used to calculate avoidable ₹ costs and transformer kVA headroom.
            </p>
          </div>

          {settingsLoading && !settingsData ? (
            <div className="p-4 text-[14px] text-[var(--text-secondary)]">
              Loading setup facts from /settings...
            </div>
          ) : settingsError && !settingsData ? (
            <div className="p-4 space-y-2">
              <p
                className="text-[14px]"
                style={{ color: 'var(--status-alert)' }}
              >
                {settingsError}
              </p>
              <button
                type="button"
                onClick={() => loadSettings(apiBaseUrl)}
                className="px-3 py-1.5 text-[13px] font-medium rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Try again
              </button>
            </div>
          ) : (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto desk-scroll p-4 space-y-4">
                {/* Tariff, Timezone, Assumed PF */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="setup-tariff"
                      className="block text-[13px] font-medium text-[var(--text-primary)] mb-1"
                    >
                      Electricity tariff (₹/kWh)
                    </label>
                    <input
                      id="setup-tariff"
                      type="number"
                      min={0}
                      max={500}
                      step={0.1}
                      value={tariffInput}
                      onChange={(e) => setTariffInput(e.target.value)}
                      className="w-full px-3 py-1.5 text-[14px] tabular-nums rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-timezone"
                      className="block text-[13px] font-medium text-[var(--text-primary)] mb-1"
                    >
                      Campus timezone
                    </label>
                    <select
                      id="setup-timezone"
                      value={timezoneInput}
                      onChange={(e) => setTimezoneInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-[14px] rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)] cursor-pointer"
                    >
                      {timezoneOptions.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="setup-pf"
                      className="block text-[13px] font-medium text-[var(--text-primary)] mb-1"
                    >
                      Assumed power factor
                    </label>
                    <input
                      id="setup-pf"
                      type="number"
                      min={0.5}
                      max={1.0}
                      step={0.01}
                      value={pfInput}
                      onChange={(e) => setPfInput(e.target.value)}
                      className="w-full px-3 py-1.5 text-[14px] tabular-nums rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)]"
                    />
                  </div>
                </div>
                <p className="text-[12px] text-[var(--text-muted)] -mt-2">
                  Assumed PF is simulated — BDG2 hourly meters do not measure power factor. Apparent load is estimated as kVA = kW ÷ PF.
                </p>

                {/* Optional Campus site metadata */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[var(--border-hairline)] pt-3">
                  <div>
                    <label
                      htmlFor="setup-campus-name"
                      className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Campus name
                    </label>
                    <input
                      id="setup-campus-name"
                      type="text"
                      value={campusName}
                      onChange={(e) => setCampusName(e.target.value)}
                      placeholder="Site name from facility records"
                      className="w-full px-2.5 py-1.5 text-[13px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-campus-address"
                      className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Street address
                    </label>
                    <input
                      id="setup-campus-address"
                      type="text"
                      value={campusAddress}
                      onChange={(e) => setCampusAddress(e.target.value)}
                      placeholder="Campus street address"
                      className="w-full px-2.5 py-1.5 text-[13px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-campus-bounds"
                      className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Region (lat / lon)
                    </label>
                    <input
                      id="setup-campus-bounds"
                      type="text"
                      value={campusBounds}
                      onChange={(e) => setCampusBounds(e.target.value)}
                      placeholder="Latitude / longitude bounds"
                      className="w-full px-2.5 py-1.5 text-[13px] rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                </div>

                {/* Sanctioned load (kW) per building */}
                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                      Sanctioned load (kW) per building
                    </h3>
                    <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                      {buildingLimits.length}{' '}
                      {buildingLimits.length === 1 ? 'building' : 'buildings'}
                    </span>
                  </div>
                  {buildingLimits.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-muted)]">
                      No buildings loaded yet — import a meter CSV to edit sanctioned limits.
                    </p>
                  ) : (
                    <div className="max-h-[148px] overflow-y-auto desk-scroll border border-[var(--border-hairline)] rounded-[4px]">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead className="sticky top-0 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                          <tr>
                            <th scope="col" className="py-1.5 px-3 font-medium">
                              Building
                            </th>
                            <th
                              scope="col"
                              className="py-1.5 px-3 font-medium text-right"
                            >
                              Sanctioned load (kW)
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {buildingLimits.map((b) => (
                            <tr key={b.id}>
                              <td className="py-1.5 px-3 text-[var(--text-primary)]">
                                {b.name}
                              </td>
                              <td className="py-1 px-3 text-right">
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  aria-label={`Sanctioned load in kW for ${b.name}`}
                                  value={b.sanctionedKw}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setBuildingLimits((prev) =>
                                      prev.map((item) =>
                                        item.id === b.id
                                          ? { ...item, sanctionedKw: val }
                                          : item
                                      )
                                    );
                                  }}
                                  className="w-24 px-2 py-1 text-right text-[13px] tabular-nums rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)]"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Transformer rated capacity (kVA) per transformer */}
                <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                      Transformer rated capacity (kVA)
                    </h3>
                    <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                      {transformerRatings.length}{' '}
                      {transformerRatings.length === 1
                        ? 'transformer'
                        : 'transformers'}
                    </span>
                  </div>
                  {transformerRatings.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-muted)]">
                      No transformers loaded yet — import a meter CSV to edit rated kVA capacities.
                    </p>
                  ) : (
                    <div className="max-h-[126px] overflow-y-auto desk-scroll border border-[var(--border-hairline)] rounded-[4px]">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead className="sticky top-0 bg-[var(--bg-subtle)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                          <tr>
                            <th scope="col" className="py-1.5 px-3 font-medium">
                              Transformer
                            </th>
                            <th
                              scope="col"
                              className="py-1.5 px-3 font-medium text-right"
                            >
                              Rated capacity (kVA)
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)]">
                          {transformerRatings.map((tx) => (
                            <tr key={tx.id}>
                              <td className="py-1.5 px-3 text-[var(--text-primary)]">
                                {tx.name}
                              </td>
                              <td className="py-1 px-3 text-right">
                                <input
                                  type="number"
                                  min={1}
                                  step={5}
                                  aria-label={`Rated capacity in kVA for ${tx.name}`}
                                  value={tx.ratedKva}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setTransformerRatings((prev) =>
                                      prev.map((item) =>
                                        item.id === tx.id
                                          ? { ...item, ratedKva: val }
                                          : item
                                      )
                                    );
                                  }}
                                  className="w-24 px-2 py-1 text-right text-[13px] tabular-nums rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--text-primary)]"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Pinned save bar inside Setup facts panel */}
              <div className="px-4 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="text-[13px] min-w-0 flex-1">
                  {setupFeedback.message ? (
                    <span
                      role="status"
                      aria-live="polite"
                      style={{
                        color:
                          setupFeedback.kind === 'ok'
                            ? 'var(--status-normal)'
                            : setupFeedback.kind === 'error'
                              ? 'var(--status-alert)'
                              : 'var(--text-secondary)',
                      }}
                    >
                      {setupFeedback.message}
                    </span>
                  ) : (
                    <span className="text-[var(--text-muted)]">
                      Saving updates tariff, assumed PF, and capacity thresholds immediately.
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleSaveSetupFacts}
                  disabled={savingSetup}
                  className="px-4 py-1.5 text-[13px] font-medium rounded-[4px] bg-[var(--accent)] text-[var(--accent-text-on)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {savingSetup ? 'Saving...' : 'Save setup facts'}
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
