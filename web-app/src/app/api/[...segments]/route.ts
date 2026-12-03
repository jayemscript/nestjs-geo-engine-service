import { NextResponse } from 'next/server';

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const isCode = (value: string | undefined) => /^[A-Za-z0-9._-]+$/.test(value ?? '');

export async function GET(request: Request, context: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await context.params;
  const [root, resource, countryCode, operation, areaCode] = segments;
  const country = countryCode?.toUpperCase();

  const isHealth = root === 'health' && segments.length === 1;
  const isAddressCountries = root === 'address' && resource === 'countries' && segments.length === 2;
  const isAreaTypes = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'area-types' && segments.length === 4;
  const isAreaBrowse = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'areas' && segments.length === 4;
  const isAreaLookup = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'areas' && segments.length === 5 && isCode(areaCode);
  const isAreaAutocomplete = root === 'address' && resource === 'countries' && /^[A-Z]{2}$/.test(country ?? '') && operation === 'autocomplete' && segments.length === 4;
  const isOpenGeocoding = root === 'geocoding' && segments.length === 2 && ['forward', 'reverse', 'address-autocomplete'].includes(resource);
  const isByokGeocoding = root === 'geocoding' && segments.length === 2 && ['ip', 'timezone'].includes(resource);

  if (isByokGeocoding) return json({ code: 'BYOK_DOCS_ONLY', message: 'This operation requires a Geoapify BYOK key and is available in the API documentation only.' }, 403);
  if (!(isHealth || isAddressCountries || isAreaTypes || isAreaBrowse || isAreaLookup || isAreaAutocomplete || isOpenGeocoding)) {
    return json({ code: 'NOT_FOUND', message: 'This live API proxy only supports the documented health, Address API, and open-provider Geocoding API reads.' }, 404);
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
  if (!baseUrl) return json({ code: 'LIVE_API_NOT_CONFIGURED', message: 'The live API proxy needs GEO_ENGINE_BASE_URL configured in the web app server environment.' }, 503);

  const requiresAppCredentials = !isHealth;
  const appId = process.env.GEO_ENGINE_APP_ID;
  const apiKey = process.env.GEO_ENGINE_API_KEY;
  if (requiresAppCredentials && (!appId || !apiKey)) {
    return json({ code: 'LIVE_API_NOT_CONFIGURED', message: 'The live API proxy needs GEO_ENGINE_APP_ID and GEO_ENGINE_API_KEY configured in the web app server environment.' }, 503);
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

  const path = isHealth
    ? '/health'
    : isAddressCountries
      ? '/address/countries'
      : isOpenGeocoding
        ? `/geocoding/${resource}`
        : `/address/countries/${country}/${operation === 'areas' && isAreaLookup ? `areas/${encodeURIComponent(areaCode)}` : operation}`;
  const url = `${baseUrl}${path}${query.size ? `?${query.toString()}` : ''}`;

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (appId && apiKey && requiresAppCredentials) {
      headers['x-app-id'] = appId;
      headers['x-api-key'] = apiKey;
    }
    if (isOpenGeocoding && requestedProvider) headers['x-provider-key'] = requestedProvider;
    const upstream = await fetch(url, { method: 'GET', headers, cache: 'no-store', signal: AbortSignal.timeout(14_000) });
    const payload = await upstream.text();
    return new NextResponse(payload, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
        ...(upstream.headers.get('Retry-After') ? { 'Retry-After': upstream.headers.get('Retry-After')! } : {}),
      },
    });
  } catch {
    return json({ code: 'GEO_ENGINE_UNAVAILABLE', message: `Could not reach the Geo Engine at ${baseUrl}. Check GEO_ENGINE_BASE_URL in the web app server environment.` }, 503);
  }
}
