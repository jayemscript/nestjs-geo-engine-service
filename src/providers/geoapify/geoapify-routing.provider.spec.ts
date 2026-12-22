import { BadGatewayException } from '@nestjs/common';
import { GeoapifyRoutingProvider } from './geoapify-routing.provider';
import type {
  RoutingProviderConnection,
  RoutingProviderRequest,
} from '../../modules/routing/routing.types';

const routePayload = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'MultiLineString',
        coordinates: [[[121.024, 14.536], [121.03, 14.54]]],
      },
      properties: {
        distance: 1200,
        time: 300,
        legs: [
          {
            distance: 1200,
            time: 300,
            steps: [
              {
                distance: 1200,
                time: 300,
                from_index: 0,
                to_index: 1,
                instruction: { text: 'Continue north' },
              },
            ],
          },
        ],
      },
    },
  ],
};

const request: RoutingProviderRequest = {
  waypoints: [
    { latitude: 14.536, longitude: 121.024 },
    { latitude: 14.54, longitude: 121.03 },
  ],
  mode: 'drive',
  trafficModel: 'freeFlow',
  avoid: [],
  includeSteps: true,
  language: 'en',
};

const connection: RoutingProviderConnection = {
  id: 'geoapify-default',
  billingScopeId: 'test-project',
  apiKey: 'server-secret',
  profileRevision: 'geoapify-routing-v1',
};

describe('GeoapifyRoutingProvider', () => {
  const provider = new GeoapifyRoutingProvider();
  let fetch: jest.SpyInstance;

  beforeEach(() => {
    fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(routePayload)));
  });

  afterEach(() => {
    fetch.mockRestore();
  });

  it('maps WGS 84 waypoints, metric geometry, legs, and instructions', async () => {
    const result = await provider.calculateRoute(request, connection);

    expect(result.data.geometry.coordinates[0][0]).toEqual([121.024, 14.536]);
    expect(result.data.legs[0].steps?.[0]).toEqual({
      instruction: 'Continue north',
      distanceMeters: 1200,
      durationSeconds: 300,
      fromIndex: 0,
      toIndex: 1,
    });
    expect(result.data.waypoints[0]).toEqual({
      inputIndex: 0,
      requested: { latitude: 14.536, longitude: 121.024 },
    });
    const requestedUrl = new URL(fetch.mock.calls[0][0] as string);
    expect(requestedUrl.origin).toBe('https://api.geoapify.com');
    expect(requestedUrl.searchParams.get('waypoints')).toBe('14.536,121.024|14.54,121.03');
    expect(requestedUrl.searchParams.get('apiKey')).toBe('server-secret');
    expect(requestedUrl.searchParams.get('lang')).toBe('en');
  });

  it('returns the provider snap when a route endpoint is far from the requested stop', async () => {
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...routePayload,
          features: [
            {
              ...routePayload.features[0],
              geometry: {
                type: 'MultiLineString',
                coordinates: [[[121.024, 14.536], [121.05, 14.56]]],
              },
            },
          ],
        }),
      ),
    );

    const result = await provider.calculateRoute(request, connection);

    expect(result.data.waypoints[1]).toEqual({
      inputIndex: 1,
      requested: request.waypoints[1],
      snapped: { latitude: 14.56, longitude: 121.05 },
    });
  });

  it.each(['walk', 'bicycle'] as const)(
    'translates the %s mode and avoids unsupported live traffic fields',
    async (mode) => {
      const result = await provider.calculateRoute(
        {
          ...request,
          mode,
          trafficModel: 'freeFlow',
          avoid: ['ferries'],
          includeSteps: false,
          language: undefined,
        },
        connection,
      );

      const requestedUrl = new URL(fetch.mock.calls[0][0] as string);
      expect(requestedUrl.searchParams.get('mode')).toBe(mode);
      expect(requestedUrl.searchParams.get('avoid')).toBe('ferries');
      expect(requestedUrl.searchParams.has('lang')).toBe(false);
      expect(result.data.legs[0].steps).toBeUndefined();
    },
  );

  it('preserves reversed waypoint order from the matching route geometry', async () => {
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({
        ...routePayload,
        features: [
          {
            ...routePayload.features[0],
            geometry: {
              type: 'MultiLineString',
              coordinates: [[[121.03, 14.54], [121.024, 14.536]]],
            },
          },
        ],
      })),
    );
    const reversedRequest = { ...request, waypoints: [...request.waypoints].reverse() };

    const result = await provider.calculateRoute(reversedRequest, connection);

    expect(result.data.geometry.coordinates[0][0]).toEqual([121.03, 14.54]);
    expect(result.data.waypoints.map((waypoint) => waypoint.requested)).toEqual(
      reversedRequest.waypoints,
    );
  });

  it('keeps interior stop order and verifies continuity on both sides of each stop', async () => {
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'MultiLineString',
              coordinates: [
                [[121.024, 14.536], [121.03, 14.54]],
                [[121.03, 14.54], [121.039, 14.546]],
              ],
            },
            properties: {
              distance: 2200,
              time: 600,
              legs: [
                { distance: 1000, time: 250 },
                { distance: 1200, time: 350 },
              ],
            },
          },
        ],
      })),
    );
    const waypoints = [
      request.waypoints[0],
      { latitude: 14.54, longitude: 121.03 },
      { latitude: 14.546, longitude: 121.039 },
    ];

    const result = await provider.calculateRoute(
      { ...request, waypoints, includeSteps: false },
      connection,
    );

    expect(result.data.legs.map((leg) => leg.geometryPartIndex)).toEqual([0, 1]);
    expect(result.data.waypoints.map((waypoint) => waypoint.inputIndex)).toEqual([0, 1, 2]);
    expect(result.data.waypoints.map((waypoint) => waypoint.requested)).toEqual(waypoints);
  });

  it('maps provider quota errors to a bounded retry time without exposing provider text', async () => {
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'secret response server-secret' }), {
        status: 429,
        headers: { 'retry-after': '5' },
      }),
    );

    await expect(provider.calculateRoute(request, connection)).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'PROVIDER_RATE_LIMITED',
        retryAfterSeconds: 5,
      }),
    });
  });

  it('maps an upstream deadline to a sanitized gateway timeout', async () => {
    const timeout = new Error('request failed with server-secret');
    timeout.name = 'TimeoutError';
    fetch.mockRejectedValueOnce(timeout);

    await expect(provider.calculateRoute(request, connection)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_TIMEOUT' }),
    });
  });

  it('identifies connection failures that are safe to retry', async () => {
    const connectionFailure = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ECONNREFUSED' },
    });
    fetch.mockRejectedValueOnce(connectionFailure);

    await expect(provider.calculateRoute(request, connection)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_CONNECT_FAILED' }),
    });
  });

  it('does not dispatch after the shared operation deadline expires', async () => {
    await expect(provider.calculateRoute(request, {
      ...connection,
      deadlineEpochMs: Date.now() - 1,
    })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_DEADLINE_EXPIRED' }),
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns a sanitized provider error when the response shape is invalid', async () => {
    fetch.mockResolvedValueOnce(new Response('{"features":[]}'));

    await expect(provider.calculateRoute(request, connection)).rejects.toThrow(
      BadGatewayException,
    );
  });
});
