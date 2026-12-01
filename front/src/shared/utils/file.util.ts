/**
 * File & API URL Resolution Utilities
 * Dynamically resolves API and static asset URLs from VITE_API_URL (or relative /api/v1 proxy)
 * without hardcoding localhost:5000.
 */

export function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_URL || '/api/v1').trim().replace(/\/+$/, '');
  if (!raw) return '/api/v1';
  // If an absolute backend origin was configured without /api/v1 (e.g. https://eurotech-api.onrender.com), append /api/v1
  if (/^https?:\/\/[^/]+$/i.test(raw)) {
    return `${raw}/api/v1`;
  }
  return raw;
}

export function getBackendOrigin(): string {
  const apiUrl = getApiBaseUrl();
  // Strip trailing /api/v1 or /api; returns '' for relative '/api/v1' so Vite/Nginx proxies work cleanly
  const origin = apiUrl.replace(/\/api(\/v\d+)?\/?$/, '');
  return origin;
}

export function getFileUrl(fileUrl?: string | null): string {
  if (!fileUrl) return '';
  const trimmed = fileUrl.trim();
  if (!trimmed) return '';

  // Already an absolute external or blob URL
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }

  const backendOrigin = getBackendOrigin();
  // Normalize Windows backslashes and ensure leading slash
  const normalized = trimmed.replace(/\\/g, '/');
  const cleanPath = normalized.startsWith('/') ? normalized : `/${normalized}`;

  return `${backendOrigin}${cleanPath}`;
}

