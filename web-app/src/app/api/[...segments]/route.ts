import { NextResponse } from 'next/server';

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });

const isCode = (value: string | undefined) => /^[A-Za-z0-9._-]+$/.test(value ?? '');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const nullableString = (value: unknown) => typeof value === 'string' ? value : null;
const nullableNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function safeArea(value: unknown) {
  if (!isRecord(value)) return null;
  return {
    id: nullableString(value.id),
    code: nullableString(value.code),
    key: nullableString(value.key),
    hierarchy: nullableNumber(value.hierarchy),
    value: nullableString(value.value),
    country: nullableString(value.country),
    countryCode: nullableString(value.countryCode),
    parentCode: nullableString(value.parentCode),
  };
}

function safeAddressPayload(payload: unknown, segments: string[]) {
  if (segments.length === 2) {
    if (!Array.isArray(payload)) return null;
    return payload.filter(isRecord).map((country) => ({
      countryCode: nullableString(country.countryCode),
      country: nullableString(country.country),
    }));
  }

  const operation = segments[3];
  if (operation === 'area-types') {
    if (!Array.isArray(payload)) return null;
    return payload.filter(isRecord).map((areaType) => ({ key: nullableString(areaType.key) }));
  }
  if (operation === 'areas' && segments.length === 5) {
    if (!isRecord(payload) || !Array.isArray(payload.ancestors)) return null;
    const area = safeArea(payload);
    if (!area) return null;
    return { ...area, ancestors: payload.ancestors.map(safeArea).filter(Boolean) };
  }
  if (operation === 'areas' || operation === 'autocomplete') {
    if (!isRecord(payload) || !Array.isArray(payload.items)) return null;
    return {
      items: payload.items.map(safeArea).filter(Boolean),
      nextOffset: nullableNumber(payload.nextOffset),
    };
  }
  return null;
}

function safeGeocodingPayload(payload: unknown) {
  if (!isRecord(payload) || !isRecord(payload.data) || !Array.isArray(payload.data.results)) return null;
  const addresses = ['houseNumber', 'street', 'district', 'city', 'county', 'state', 'postcode', 'country', 'countryCode'];
  const results = payload.data.results.map((item) => {
    if (!isRecord(item)) return null;
    const rawAddress = isRecord(item.address) ? item.address : {};
    const rawMatch = isRecord(item.match) ? item.match : {};
    const address = Object.fromEntries(addresses.map((key) => [key, nullableString(rawAddress[key])]));
    return {
      name: nullableString(item.name),
      formattedAddress: nullableString(item.formattedAddress),
      latitude: nullableNumber(item.latitude),
      longitude: nullableNumber(item.longitude),
      address,
      match: {
        rank: nullableNumber(rawMatch.rank),
        confidence: nullableNumber(rawMatch.confidence),
        level: nullableString(rawMatch.level),
        coordinateMethod: nullableString(rawMatch.coordinateMethod),
      },
    };
  });
  if (results.some((result) => result === null)) return null;

  const provider = ['self-hosted', 'photon-komoot', 'geoapify'].includes(String(payload.provider))
    ? payload.provider
    : null;
  return { ...(provider ? { provider } : {}), data: { results } };
}

function redactBackendOrigin(value: unknown, baseUrl: string): unknown {
  if (typeof value === 'string') {
    const origin = baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const host = new URL(baseUrl).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return value
      .replace(new RegExp(origin, 'gi'), '[backend]')
      .replace(new RegExp(host, 'gi'), '[backend]');
  }
  if (Array.isArray(value)) return value.map((item) => redactBackendOrigin(item, baseUrl));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactBackendOrigin(item, baseUrl)]));
  }
  return value;
}

function safeUpstreamError(status: number, retryAfter: string | null) {
  if (status === 400) {
    return json({ code: 'UPSTREAM_BAD_REQUEST', message: 'The request could not be processed. Check the supplied parameters.' }, 400);
  }
  if (status === 404) {
    return json({ code: 'UPSTREAM_NOT_FOUND', message: 'The requested resource was not found (404).' }, 404);
  }
  if (status === 429) {
    const seconds = retryAfter && /^\d{1,5}$/.test(retryAfter) ? Number(retryAfter) : null;
    const headers = seconds !== null && seconds >= 1 && seconds <= 86400 ? { 'Retry-After': String(seconds) } : {};
    return json({ code: 'UPSTREAM_RATE_LIMITED', message: 'The request limit was reached. Try again shortly.' }, 429, headers);
  }
  return json({ code: 'GEO_ENGINE_REQUEST_FAILED', message: 'The request could not be completed. Please try again shortly.' }, 503);
}

export async function GET(request: Request, context: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await context.params;
  const [root, resource, countryCode, operation, areaCode] = segments;
  const country = countryCode?.toUpperCase();

  const isAddressCountries = root === 'address' && resource === 'countries' && segments.length === 2;
  const isAreaTypes = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'area-types' && segments.length === 4;
  const isAreaBrowse = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'areas' && segments.length === 4;
  const isAreaLookup = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'areas' && segments.length === 5 && isCode(areaCode);
  const isAreaAutocomplete = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'autocomplete' && segments.length === 4;
  const isOpenGeocoding = root === 'geocoding' && segments.length === 2 && ['forward', 'reverse', 'address-autocomplete'].includes(resource);
  const isByokGeocoding = root === 'geocoding' && segments.length === 2 && ['ip', 'timezone'].includes(resource);

  if (isByokGeocoding) return json({ code: 'BYOK_DOCS_ONLY', message: 'This operation requires a Geoapify BYOK key and is available in the API documentation only.' }, 403);
  if (!(isAddressCountries || isAreaTypes || isAreaBrowse || isAreaLookup || isAreaAutocomplete || isOpenGeocoding)) {
    return json({ code: 'NOT_FOUND', message: 'This live API proxy only supports the documented Address API and open-provider Geocoding API reads.' }, 404);
  }

  const incoming = new URL(request.url);
  const requestedProvider = request.headers.get('x-provider-key') ?? request.headers.get('x-provide-key');
  if (isOpenGeocoding && requestedProvider === 'geoapify') {
    return json({ code: 'BYOK_DOCS_ONLY', message: 'Geoapify requests use a BYOK key and are available in the API documentation only.' }, 403);
  }
  if (isOpenGeocoding && requestedProvider && !['self-hosted', 'photon-komoot', 'maplibre'].includes(requestedProvider)) {
    return json({ code: 'UNKNOWN_PROVIDER', message: 'The public live tester supports self-hosted geocoding, photon-komoot, and its maplibre alias.' }, 400);
  }

  const baseUrl = process.env.GEO_ENGINE_BASE_URL?.replace(/\/$/, '');
  if (!baseUrl) return json({ code: 'LIVE_API_NOT_CONFIGURED', message: 'The live API is not configured. Please try again later.' }, 503);

  const appId = process.env.GEO_ENGINE_APP_ID;
  const apiKey = process.env.GEO_ENGINE_API_KEY;
  if (!appId || !apiKey) {
    return json({ code: 'LIVE_API_NOT_CONFIGURED', message: 'The live API is not configured. Please try again later.' }, 503);
  }

  const allowedQueryKeys = isAreaBrowse || isAreaAutocomplete
    ? ['parentCode', 'offset', 'limit', 'key', 'hierarchy', 'q']
    : isOpenGeocoding && resource === 'forward'
      ? ['q', 'countryCode', 'limit']
      : isOpenGeocoding && resource === 'reverse'
        ? ['lat', 'lon', 'limit']
        : isOpenGeocoding
          ? ['q', 'countryCode', 'limit']
          : [];
  const query = new URLSearchParams();
  for (const key of allowedQueryKeys) {
    for (const value of incoming.searchParams.getAll(key)) query.append(key, value);
  }

  const path = isAddressCountries
    ? '/address/countries'
    : isOpenGeocoding
      ? `/geocoding/${resource}`
      : `/address/countries/${country}/${operation === 'areas' && isAreaLookup ? `areas/${encodeURIComponent(areaCode)}` : operation}`;
  const url = `${baseUrl}${path}${query.size ? `?${query.toString()}` : ''}`;

  try {
    const headers: Record<string, string> = { Accept: 'application/json', 'x-app-id': appId, 'x-api-key': apiKey };
    if (isOpenGeocoding && requestedProvider) headers['x-provider-key'] = requestedProvider;
    const upstream = await fetch(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(14_000),
    });
    if (upstream.redirected || (upstream.status >= 300 && upstream.status < 400) || upstream.headers.has('location')) {
      return json({ code: 'GEO_ENGINE_REDIRECT_REJECTED', message: 'The upstream service returned an unexpected response.' }, 502);
    }
    if (!upstream.ok) return safeUpstreamError(upstream.status, upstream.headers.get('retry-after'));

    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      return json({ code: 'GEO_ENGINE_INVALID_RESPONSE', message: 'The upstream service returned an unexpected response.' }, 502);
    }
    const safePayload = isOpenGeocoding
      ? safeGeocodingPayload(payload)
      : safeAddressPayload(payload, segments);
    if (safePayload === null) {
      return json({ code: 'GEO_ENGINE_INVALID_RESPONSE', message: 'The upstream service returned an unexpected response.' }, 502);
    }
    return json(redactBackendOrigin(safePayload, baseUrl), 200);
  } catch {
    return json({ code: 'GEO_ENGINE_UNAVAILABLE', message: 'The request could not reach the service. Please try again shortly.' }, 503);
  }
}
