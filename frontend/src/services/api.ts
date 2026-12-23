import type {
  BuildingSeriesResponse,
  CsvIngestResponse,
  OverviewResponse,
  QualityFlagsResponse,
  QualityReviewRequest,
  QualityReviewResponse,
  SettingsResponse,
  SettingsUpdateRequest,
  TransformersResponse,
} from '../types/energy';

const DEFAULT_TIMEOUT_MS = 15000;

export function validateApiBaseUrl(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed === '') {
    return { valid: true, normalized: '' };
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      return {
        valid: false,
        normalized: '',
        error:
          'Enter a relative path starting with / or a full http:// or https:// address.',
      };
    }
    return { valid: true, normalized: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalized: '',
        error: 'Only http:// and https:// addresses are supported.',
      };
    }
    return { valid: true, normalized: trimmed };
  } catch {
    return {
      valid: false,
      normalized: '',
      error:
        'Enter a valid http:// or https:// URL, or leave blank for the built-in server.',
    };
  }
}

async function requestJson<T>(
  baseUrl: string,
  endpointPath: string,
  friendlySubject: string,
  options?: RequestInit
): Promise<T> {
  const { valid, normalized } = validateApiBaseUrl(baseUrl);
  if (!valid) {
    throw new Error(
      `Could not load ${friendlySubject} from ${endpointPath} — check your API base URL in Settings.`
    );
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  const isFormData = options?.body instanceof FormData;

  try {
    const response = await fetch(`${normalized}${endpointPath}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(!isFormData && options?.body
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...options?.headers,
      },
    });

    if (!response.ok) {
      let detail = '';
      try {
        const errBody = (await response.json()) as { error?: string };
        if (typeof errBody?.error === 'string' && errBody.error.length > 0) {
          detail = ` (${errBody.error})`;
        }
      } catch {
        // Ignore non-JSON error body
      }
      throw new Error(
        `Could not load ${friendlySubject} from ${endpointPath}${detail} — check your connection in Settings.`
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `Request for ${friendlySubject} at ${endpointPath} timed out — check your connection in Settings.`
      );
    }
    if (err instanceof Error && err.message.startsWith('Could not load')) {
      throw err;
    }
    throw new Error(
      `Could not load ${friendlySubject} from ${endpointPath} — check your connection in Settings.`
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export function fetchOverview(baseUrl: string): Promise<OverviewResponse> {
  return requestJson<OverviewResponse>(baseUrl, '/overview', 'campus overview');
}

export function fetchBuildingSeries(
  baseUrl: string,
  buildingId: string
): Promise<BuildingSeriesResponse> {
  const safeId = encodeURIComponent(buildingId);
  return requestJson<BuildingSeriesResponse>(
    baseUrl,
    `/buildings/${safeId}/series`,
    'building load profile'
  );
}

export function fetchTransformers(
  baseUrl: string
): Promise<TransformersResponse> {
  return requestJson<TransformersResponse>(
    baseUrl,
    '/transformers',
    'transformer data'
  );
}

export function fetchQualityFlags(
  baseUrl: string
): Promise<QualityFlagsResponse> {
  return requestJson<QualityFlagsResponse>(
    baseUrl,
    '/quality/flags',
    'flagged readings'
  );
}

export function submitQualityReview(
  baseUrl: string,
  payload: QualityReviewRequest
): Promise<QualityReviewResponse> {
  return requestJson<QualityReviewResponse>(
    baseUrl,
    '/quality/review',
    'reading review',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function fetchSettings(baseUrl: string): Promise<SettingsResponse> {
  return requestJson<SettingsResponse>(
    baseUrl,
    '/settings',
    'campus setup facts'
  );
}

export function updateSettings(
  baseUrl: string,
  payload: SettingsUpdateRequest
): Promise<SettingsResponse> {
  return requestJson<SettingsResponse>(
    baseUrl,
    '/settings',
    'campus setup facts',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
}

export function uploadMeterCsv(
  baseUrl: string,
  file: File
): Promise<CsvIngestResponse> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<CsvIngestResponse>(
    baseUrl,
    '/ingest/csv',
    'meter CSV upload',
    {
      method: 'POST',
      body: form,
    }
  );
}
