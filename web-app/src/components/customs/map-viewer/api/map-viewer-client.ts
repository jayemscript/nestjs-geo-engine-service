import type { MapGeocodingResult, MapViewerClient } from '../types';

export function createMapViewerClient(baseUrl: string, customFetch: typeof fetch = fetch): MapViewerClient {
  const root = baseUrl.replace(/\/$/, '');
  async function request(operation: string, params: Record<string, string>, signal?: AbortSignal) {
    const query = new URLSearchParams(params);
    const response = await customFetch(`${root}/geocoding/${operation}?${query}`, {
      headers: { Accept: 'application/json', 'x-provider-key': 'photon-komoot' }, signal,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { message?: string };
      const retryAfter = response.headers.get('Retry-After');
      throw new Error(response.status === 429
        ? `Request limit reached. Try again in ${retryAfter ?? 'a short time'} seconds.`
        : payload.message ?? `Geocoding request failed (${response.status}).`);
    }
    const payload = await response.json() as { data?: { results?: MapGeocodingResult[] } };
    return payload.data?.results ?? [];
  }
  return {
    forward: (q, countryCode, signal) => request('forward', { q, ...(countryCode ? { countryCode } : {}) }, signal),
    autocomplete: (q, countryCode, signal) => request('address-autocomplete', { q, ...(countryCode ? { countryCode } : {}) }, signal),
    reverse: (lat, lon, signal) => request('reverse', { lat: String(lat), lon: String(lon) }, signal),
  };
}
