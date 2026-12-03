import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  const baseUrl = process.env.GEO_ENGINE_BASE_URL?.replace(/\/$/, '');
  const appId = process.env.GEO_ENGINE_APP_ID;
  const apiKey = process.env.GEO_ENGINE_API_KEY;
  if (!baseUrl || !appId || !apiKey) {
    return NextResponse.json({ code: 'LIVE_API_NOT_CONFIGURED', message: 'Configure the server-side Geo Engine URL and app credentials to use the live calculator.' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ code: 'INVALID_JSON', message: 'Enter valid JSON coordinates.' }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${baseUrl}/distance/calculate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-app-id': appId,
        'x-api-key': apiKey,
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      return NextResponse.json({ code: 'UPSTREAM_ERROR', message: 'The calculation service returned an unexpected response.' }, { status: 502 });
    }

    const payload = await upstream.json().catch(() => null);
    if (upstream.status === 429) {
      const retryAfter = upstream.headers.get('retry-after');
      return NextResponse.json(payload ?? { code: 'RATE_LIMIT_EXCEEDED', message: 'Request limit reached. Try again shortly.' }, {
        status: 429,
        headers: retryAfter ? { 'Retry-After': retryAfter } : {},
      });
    }
    if (!upstream.ok) {
      return NextResponse.json(payload ?? { code: 'DISTANCE_REQUEST_FAILED', message: 'Check the coordinates and try again.' }, { status: upstream.status });
    }
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ code: 'GEO_ENGINE_UNAVAILABLE', message: 'The calculation service could not be reached. Try again shortly.' }, { status: 503 });
  }
}
