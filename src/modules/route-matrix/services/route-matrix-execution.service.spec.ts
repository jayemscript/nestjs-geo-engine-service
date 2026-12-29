import { HttpException } from '@nestjs/common';
import { RouteMatrixExecutionService } from './route-matrix-execution.service';

const applicationId = '11111111-1111-4111-8111-111111111111';
const otherApplicationId = '22222222-2222-4222-8222-222222222222';

function configuration(maximumCreditsPerRoute = 20) {
  return {
    connectionId: 'geoapify-default',
    billingScopeId: 'geoapify-default',
    apiKey: 'server-secret',
    profileRevision: 'geoapify-routing-v1',
    dailyCreditLimit: 3000,
    maximumCreditsPerRoute,
    maximumRouteDistanceMeters: 50_000,
    requestsPerSecond: 5,
    maximumInFlight: 10,
    appRequestsPerSecond: 2,
    budgetResetUtcHour: 0,
  };
}

function createService(maximumCreditsPerRoute = 20) {
  const budget = {
    getConfiguration: jest.fn(() => configuration(maximumCreditsPerRoute)),
    reserve: jest.fn(async () => ({
      attemptId: 'attempt-1',
      budgetWindowId: 'window-1',
      applicationBudgetWindowId: 'application-window-1',
      billingScopeId: 'geoapify-default',
      admittedCredits: 20,
      sequence: '1',
    })),
    markSent: jest.fn(async () => undefined),
    settle: jest.fn(async () => undefined),
    markPossiblyBilled: jest.fn(async () => true),
    releaseConfirmedUnsent: jest.fn(async () => true),
    releaseUnsent: jest.fn(async () => undefined),
  };
  const circuit = {
    assertClosed: jest.fn(async () => false),
    recordSuccess: jest.fn(async () => undefined),
    recordFailure: jest.fn(async () => undefined),
    releaseProbe: jest.fn(async () => undefined),
  };
  const provider = {
    calculateMatrix: jest.fn(async (request) => ({
      data: {
        sourceCount: request.sources.length,
        targetCount: request.targets.length,
        sources: request.sources.map((point, inputIndex) => ({ inputIndex, requested: point })),
        targets: request.targets.map((point, inputIndex) => ({ inputIndex, requested: point })),
        cells: request.sources.map((_, sourceIndex) => request.targets.map((_, targetIndex) => ({
          sourceIndex,
          targetIndex,
          status: 'reachable',
          distanceMeters: 0,
          durationSeconds: 0,
        }))),
      },
      distanceCredits: 0,
      computedAt: new Date().toISOString(),
      attribution: '© Geoapify · © OpenStreetMap contributors',
    })),
  };
  const results = {
    getCurrentGeneration: jest.fn(async () => ({
      policyGeneration: 1,
      applicationGeneration: 0,
      fingerprintSecret: 'a'.repeat(64),
    })),
    findFresh: jest.fn(async () => null),
    storeIfCurrent: jest.fn(async () => true),
    invalidateApplication: jest.fn(async () => 1),
  };
  const cache = {
    get: jest.fn(async () => null),
    acquireDistributedResultLease: jest.fn(async () => true),
    publishDistributedResult: jest.fn(async () => true),
    releaseResultLease: jest.fn(async () => undefined),
    acquireDistributedAdmission: jest.fn(async () => true),
    releaseAdmission: jest.fn(async () => undefined),
    purgeApplicationResults: jest.fn(async () => undefined),
  };
  const service = new RouteMatrixExecutionService(
    { get: jest.fn((key, fallback) => key === 'ROUTING_ENABLED' ? 'true' : fallback) } as any,
    provider as any,
    results as any,
    cache as any,
    budget as any,
    circuit as any,
  );
  return { service, provider, budget, cache, circuit, results };
}

describe('RouteMatrixExecutionService', () => {
  it('uses the shared provider budget for a no-store matrix calculation', async () => {
    const { service, provider, budget, cache } = createService();
    const response = await service.calculate(applicationId, {
      sources: [{ latitude: 14.536, longitude: 121.024 }],
      targets: [{ latitude: 14.546, longitude: 121.03 }],
      mode: 'drive',
      cacheMode: 'no-store',
    });

    expect(response.data.cells[0][0]).toMatchObject({
      status: 'reachable',
      distanceMeters: 0,
      durationSeconds: 0,
    });
    expect(response.meta.freshUntil).toBeNull();
    expect(budget.reserve).toHaveBeenCalledWith(
      applicationId,
      1,
      expect.objectContaining({ billingScopeId: 'geoapify-default' }),
      'route-matrix',
    );
    expect(cache.acquireDistributedAdmission).toHaveBeenCalledWith(
      'geoapify-default', applicationId, 'route-matrix', 'attempt-1', 5, 10, 15_000, 2,
    );
    expect(provider.calculateMatrix).toHaveBeenCalledTimes(1);
  });

  it('rejects a matrix above the existing credit ceiling before provider admission', async () => {
    const { service, provider, budget } = createService(8);
    const sources = Array.from({ length: 10 }, () => ({ latitude: 14.536, longitude: 121.024 }));

    try {
      await service.calculate(applicationId, {
        sources,
        targets: [{ latitude: 14.546, longitude: 121.03 }],
        mode: 'drive',
        cacheMode: 'no-store',
      });
      throw new Error('Expected matrix credit limit to reject the request.');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(422);
      expect((error as HttpException).getResponse()).toMatchObject({ code: 'MATRIX_LIMIT_EXCEEDED' });
    }
    expect(provider.calculateMatrix).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it('stores a complete matrix and starts Redis freshness from the computation time', async () => {
    const { service, provider, cache, results } = createService();
    const response = await service.calculate(applicationId, {
      sources: [{ latitude: 14.536, longitude: 121.024 }],
      targets: [{ latitude: 14.546, longitude: 121.03 }],
      mode: 'drive',
    });

    expect(provider.calculateMatrix).toHaveBeenCalledTimes(1);
    expect(results.storeIfCurrent).toHaveBeenCalledWith(
      applicationId,
      expect.any(String),
      expect.objectContaining({ policyGeneration: 1, applicationGeneration: 0 }),
      expect.any(String),
      expect.objectContaining({ meta: expect.objectContaining({ freshUntil: expect.any(String) }) }),
      '1',
    );
    expect(cache.publishDistributedResult).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      '1',
      expect.any(Number),
      expect.any(String),
    );
    expect(Date.parse(response.meta.freshUntil ?? '') - Date.parse(response.meta.computedAt))
      .toBe(3_600_000);
  });

  it.each([
    { trafficModel: 'freeFlow' as const, redisSeconds: 300, databaseSeconds: 3_600 },
    { trafficModel: 'approximated' as const, redisSeconds: 60, databaseSeconds: 300 },
  ])('applies the $trafficModel matrix-specific cache windows', async ({
    trafficModel,
    redisSeconds,
    databaseSeconds,
  }) => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T10:00:00.000Z'));
    try {
      const { service, cache } = createService();
      const response = await service.calculate(applicationId, {
        sources: [{ latitude: 14.536, longitude: 121.024 }],
        targets: [{ latitude: 14.546, longitude: 121.03 }],
        mode: 'drive',
        trafficModel,
      });

      expect(response.meta.freshUntil).toBe(
        new Date(Date.parse(response.meta.computedAt) + databaseSeconds * 1_000).toISOString(),
      );
      expect(cache.publishDistributedResult.mock.calls[0][3]).toBe(redisSeconds);
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses a PostgreSQL hit without calling the paid provider', async () => {
    const { service, provider, budget, results } = createService();
    const computedAt = new Date().toISOString();
    results.findFresh.mockResolvedValue({
      sequence: '9',
      response: {
        data: {
          sourceCount: 1,
          targetCount: 1,
          sources: [{ inputIndex: 0, requested: { latitude: 14.536, longitude: 121.024 } }],
          targets: [{ inputIndex: 0, requested: { latitude: 14.546, longitude: 121.03 } }],
          cells: [[{
            sourceIndex: 0,
            targetIndex: 0,
            status: 'reachable',
            distanceMeters: 100,
            durationSeconds: 10,
          }]],
        },
        meta: {
          provider: 'geoapify',
          profileRevision: 'geoapify-routing-v1',
          computedAt,
          freshUntil: new Date(Date.now() + 3_500_000).toISOString(),
          attribution: '© Geoapify · © OpenStreetMap contributors',
        },
      },
    });

    const response = await service.calculate(applicationId, {
      sources: [{ latitude: 14.536, longitude: 121.024 }],
      targets: [{ latitude: 14.546, longitude: 121.03 }],
      mode: 'drive',
    });

    expect(response.data.cells[0][0].distanceMeters).toBe(100);
    expect(provider.calculateMatrix).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it('isolates identical matrix requests across registered applications', async () => {
    const { service, provider, cache, results } = createService();
    const request = {
      sources: [{ latitude: 14.536, longitude: 121.024 }],
      targets: [{ latitude: 14.546, longitude: 121.03 }],
      mode: 'drive' as const,
    };

    await service.calculate(applicationId, request);
    await service.calculate(otherApplicationId, request);

    expect(provider.calculateMatrix).toHaveBeenCalledTimes(2);
    expect(results.storeIfCurrent.mock.calls.map(([id]) => id)).toEqual([
      applicationId,
      otherApplicationId,
    ]);
    const leaseKeys = cache.acquireDistributedResultLease.mock.calls.map(([key]) => key);
    expect(leaseKeys[0]).not.toBe(leaseKeys[1]);
  });
});
