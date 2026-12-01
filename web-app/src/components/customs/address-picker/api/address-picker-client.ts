import type { AddressPickerClient } from '../types';

export function createAddressPickerClient(baseUrl: string, customFetch: typeof fetch = fetch): AddressPickerClient {
  const root = baseUrl.replace(/\/$/, '');

  async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await customFetch(`${root}${path}`, { headers: { Accept: 'application/json' }, signal });
    if (!response.ok) {
      let message = `Address API request failed (${response.status}).`;
      try {
        const payload = await response.json() as { message?: string | string[] };
        if (payload.message) message = Array.isArray(payload.message) ? payload.message.join(' ') : payload.message;
      } catch {}
      throw new Error(message);
    }
    return response.json() as Promise<T>;
  }

  return {
    listCountries: (signal) => request('/address/countries', signal),
    browseAreas: (countryCode, options, signal) => {
      const query = new URLSearchParams({ limit: String(options.limit ?? 100), offset: String(options.offset ?? 0) });
      if (options.parentCode) query.set('parentCode', options.parentCode);
      return request(`/address/countries/${encodeURIComponent(countryCode)}/areas?${query}`, signal);
    },
    getArea: (countryCode, areaCode, signal) => request(`/address/countries/${encodeURIComponent(countryCode)}/areas/${encodeURIComponent(areaCode)}`, signal),
  };
}
