import { HttpException } from '@nestjs/common';
import { GeoapifyMatrixProvider } from './geoapify-matrix.provider';
import type { MatrixProviderRequest } from '../../modules/route-matrix/route-matrix.types';

const request: MatrixProviderRequest = {
  sources: [
    { latitude: 14.536, longitude: 121.024 },
    { latitude: 14.54, longitude: 121.039 },
  ],
  targets: [
    { latitude: 14.546, longitude: 121.03 },
    { latitude: 14.55, longitude: 121.04 },
  ],
  mode: 'drive',
  trafficModel: 'freeFlow',
  avoid: ['ferries', 'tolls'],
};

function providerResponse(cells: unknown[][]): object {
  return {
    sources: request.sources.map((point) => ({
      original_location: [point.longitude, point.latitude],
      location: [point.longitude + 0.00001, point.latitude],
    })),
    targets: request.targets.map((point) => ({
      original_location: [point.longitude, point.latitude],
      location: [point.longitude, point.latitude],
    })),
    sources_to_targets: cells,
  };
}

describe('GeoapifyMatrixProvider', () => {
  const provider = new GeoapifyMatrixProvider();
  const connection = {
    id: 'geoapify-default',
    billingScopeId: 'geoapify-default',
    apiKey: 'server-secret',
    profileRevision: 'geoapify-routing-v1',
    deadlineEpochMs: Date.now() + 5_000,
  };
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('translates coordinates and options, then normalizes cells by provider indexes', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(providerResponse([
      [
        { source_index: 0, target_index: 1, distance: 600_000, time: null },
        { source_index: 0, target_index: 0, distance: 0, time: 0 },
      ],
      [
        { source_index: 1, target_index: 0, distance: 500_000, time: 750 },
        { source_index: 1, target_index: 1, distance: 900, time: 120 },
      ],
    ]))));

    const result = await provider.calculateMatrix(request, connection);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(url.searchParams.get('apiKey')).toBe('server-secret');
    expect(JSON.parse(String(init.body))).toMatchObject({
      mode: 'drive',
      type: 'balanced',
      traffic: 'free_flow',
      units: 'metric',
      avoid: ['ferries', 'tolls'],
      sources: [
        { location: [121.024, 14.536] },
        { location: [121.039, 14.54] },
      ],
    });
    expect(result.data.cells[0][0]).toMatchObject({
      sourceIndex: 0,
      targetIndex: 0,
      status: 'reachable',
      distanceMeters: 0,
      durationSeconds: 0,
    });
    expect(result.data.cells[0][1]).toMatchObject({
      sourceIndex: 0,
      targetIndex: 1,
      status: 'unreachable',
      distanceMeters: null,
      durationSeconds: null,
    });
    expect(result.distanceCredits).toBe(2);
    expect(result.data.sources[0].snapped).toEqual({ latitude: 14.536, longitude: 121.02401 });
  });

  it('rejects a response with missing or duplicate matrix cells', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(providerResponse([
      [{ source_index: 0, target_index: 0, distance: 1, time: 2 }],
      [
        { source_index: 1, target_index: 0, distance: 1, time: 2 },
        { source_index: 1, target_index: 0, distance: 1, time: 2 },
      ],
    ]))));

    await expect(provider.calculateMatrix(request, connection)).rejects.toMatchObject({
      response: { code: 'PROVIDER_INVALID_RESPONSE' },
      status: 502,
    });
  });

  it('maps Geoapify dimension and distance rejections to a matrix limit error', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ message: 'distance limit exceeded' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }));

    try {
      await provider.calculateMatrix(request, connection);
      throw new Error('Expected the provider response to fail.');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(422);
      expect((error as HttpException).getResponse()).toMatchObject({ code: 'MATRIX_LIMIT_EXCEEDED' });
    }
  });
});
