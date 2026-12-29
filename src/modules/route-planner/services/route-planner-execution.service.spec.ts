import { HttpException } from '@nestjs/common';
import { RoutePlannerExecutionService } from './route-planner-execution.service';

const applicationId = '11111111-1111-4111-8111-111111111111';

function horizon() {
  const start = new Date(Math.ceil(Date.now() / 1_000) * 1_000 + 60_000);
  const end = new Date(start.getTime() + 3_600_000);
  const isoSecond = (value: Date) => value.toISOString().replace('.000Z', 'Z');
  return { startAt: isoSecond(start), endAt: isoSecond(end) };
}

function createService(
  providerResult: unknown,
  maximumCredits = 8,
  cachePolicy = 'no-store',
) {
  const provider = {
    optimizePlan: jest.fn(async () => providerResult),
  };
  const budget = {
    getConfiguration: jest.fn(() => ({
      connectionId: 'geoapify-default',
      billingScopeId: 'geoapify-default',
      apiKey: 'server-key',
      profileRevision: 'geoapify-routing-v1',
      dailyCreditLimit: 100,
      maximumCreditsPerRoute: maximumCredits,
      maximumRouteDistanceMeters: 50_000,
      requestsPerSecond: 5,
      maximumInFlight: 10,
      appRequestsPerSecond: 2,
      budgetResetUtcHour: 0,
    })),
    reserve: jest.fn(async () => ({
      attemptId: 'attempt-1',
      budgetWindowId: 'window-1',
      applicationBudgetWindowId: 'app-window-1',
      billingScopeId: 'geoapify-default',
      admittedCredits: maximumCredits,
      sequence: '1',
    })),
    markSent: jest.fn(async () => undefined),
    settle: jest.fn(async () => undefined),
    releaseConfirmedUnsent: jest.fn(async () => true),
    releaseUnsent: jest.fn(async () => undefined),
    markPossiblyBilled: jest.fn(async () => true),
  };
  const cache = {
    acquireDistributedAdmission: jest.fn(async () => true),
    releaseAdmission: jest.fn(async () => undefined),
    acquireDistributedResultLease: jest.fn(async () => true),
    publishDistributedResult: jest.fn(async () => true),
    releaseResultLease: jest.fn(async () => undefined),
    purgeApplicationResults: jest.fn(async () => undefined),
    get: jest.fn(async () => null),
  };
  const circuit = {
    assertClosed: jest.fn(async () => false),
    recordSuccess: jest.fn(async () => undefined),
    recordFailure: jest.fn(async () => undefined),
    releaseProbe: jest.fn(async () => undefined),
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
  const config = {
    get: jest.fn((key: string, fallback?: string) => {
      if (key === 'ROUTING_ENABLED') return 'true';
      if (key === 'ROUTING_CACHE_POLICY') return cachePolicy;
      return fallback;
    }),
  };
  const service = new RoutePlannerExecutionService(
    config as any,
    provider as any,
    results as any,
    cache as any,
    budget as any,
    circuit as any,
  );
  return { service, provider, budget, cache, circuit, results };
}

function singleJobResponse(): object {
  return {
    agentPlans: [{
      agentIndex: 0,
      distanceMeters: 2_500,
      travelSeconds: 200,
      elapsedSeconds: 260,
      actions: [
        {
          kind: 'start',
          arrivalSeconds: 0,
          serviceStartSeconds: 0,
          serviceSeconds: 0,
        },
        {
          kind: 'job',
          jobIndex: 0,
          arrivalSeconds: 180,
          serviceStartSeconds: 200,
          serviceSeconds: 60,
        },
      ],
    }],
    unassignedJobIndexes: [],
    unassignedShipmentIndexes: [],
    unusedAgentIndexes: [],
  };
}

function oneJobBody() {
  const time = horizon();
  return {
    planStartAt: time.startAt,
    planEndAt: time.endAt,
    mode: 'drive' as const,
    agents: [{
      id: 'agent-1',
      start: { latitude: 14.536, longitude: 121.024 },
    }],
    jobs: [{
      id: 'job-1',
      point: {
        location: { latitude: 14.54, longitude: 121.03 },
        serviceSeconds: 60,
      },
    }],
    cacheMode: 'no-store' as const,
  };
}

describe('RoutePlannerExecutionService', () => {
  it('normalizes a generic job plan and uses the shared provider budget', async () => {
    const { service, provider, budget, cache } = createService(singleJobResponse());

    const response = await service.optimize(applicationId, oneJobBody());

    expect(response.data.status).toBe('complete');
    expect(response.data.agentPlans[0]).toMatchObject({
      agentId: 'agent-1',
      travelSeconds: 200,
      actions: [
        { kind: 'start' },
        { kind: 'job', taskId: 'job-1', departsAt: expect.any(String) },
      ],
    });
    expect(budget.reserve).toHaveBeenCalledWith(
      applicationId,
      8,
      expect.objectContaining({ billingScopeId: 'geoapify-default' }),
      'route-planner',
    );
    expect(cache.acquireDistributedAdmission).toHaveBeenCalledWith(
      'geoapify-default',
      applicationId,
      'route-planner',
      'attempt-1',
      5,
      10,
      30_000,
      2,
    );
    expect(provider.optimizePlan).toHaveBeenCalledTimes(1);
  });

  it('rejects a three-coordinate shipment at the existing eight-credit ceiling before admission', async () => {
    const { service, provider, budget } = createService(singleJobResponse(), 8);
    const time = horizon();
    const body = {
      planStartAt: time.startAt,
      planEndAt: time.endAt,
      mode: 'drive' as const,
      agents: [{
        id: 'agent-1',
        start: { latitude: 14.536, longitude: 121.024 },
      }],
      shipments: [{
        id: 'shipment-1',
        pickup: { location: { latitude: 14.54, longitude: 121.03 } },
        dropoff: { location: { latitude: 14.55, longitude: 121.04 } },
      }],
      cacheMode: 'no-store' as const,
    };

    await expect(service.optimize(applicationId, body)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PLANNER_CREDIT_LIMIT_EXCEEDED' }),
      status: 422,
    });
    expect(provider.optimizePlan).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it('returns a partial multi-agent plan with normalized unassigned task IDs', async () => {
    const time = horizon();
    const result = {
      agentPlans: [{
        agentIndex: 0,
        distanceMeters: 2_000,
        travelSeconds: 150,
        elapsedSeconds: 210,
        actions: [{
          kind: 'job',
          jobIndex: 0,
          arrivalSeconds: 120,
          serviceStartSeconds: 150,
          serviceSeconds: 60,
        }],
      }],
      unassignedJobIndexes: [1],
      unassignedShipmentIndexes: [],
      unusedAgentIndexes: [1],
    };
    const { service } = createService(result, 50);
    const body = {
      planStartAt: time.startAt,
      planEndAt: time.endAt,
      mode: 'drive' as const,
      agents: [
        { id: 'agent-a', start: { latitude: 14.536, longitude: 121.024 } },
        { id: 'agent-b', start: { latitude: 14.537, longitude: 121.025 } },
      ],
      jobs: [
        { id: 'job-a', point: { location: { latitude: 14.54, longitude: 121.03 }, serviceSeconds: 60 } },
        { id: 'job-b', point: { location: { latitude: 14.55, longitude: 121.04 } } },
      ],
      cacheMode: 'no-store' as const,
    };

    const response = await service.optimize(applicationId, body);

    expect(response.data).toMatchObject({
      status: 'partial',
      agentPlans: [{ agentId: 'agent-a' }],
      unusedAgentIds: ['agent-b'],
      unassignedTasks: [{ taskId: 'job-b', type: 'job', reason: 'unassigned' }],
    });
  });

  it('keeps a shipment on one agent with pickup before delivery', async () => {
    const time = horizon();
    const result = {
      agentPlans: [{
        agentIndex: 0,
        distanceMeters: 2_500,
        travelSeconds: 300,
        elapsedSeconds: 360,
        actions: [
          {
            kind: 'pickup',
            shipmentIndex: 0,
            arrivalSeconds: 100,
            serviceStartSeconds: 100,
            serviceSeconds: 60,
          },
          {
            kind: 'delivery',
            shipmentIndex: 0,
            arrivalSeconds: 280,
            serviceStartSeconds: 300,
            serviceSeconds: 60,
          },
        ],
      }],
      unassignedJobIndexes: [],
      unassignedShipmentIndexes: [],
      unusedAgentIndexes: [],
    };
    const { service } = createService(result, 20);
    const body = {
      planStartAt: time.startAt,
      planEndAt: time.endAt,
      mode: 'drive' as const,
      agents: [{ id: 'agent-1', start: { latitude: 14.536, longitude: 121.024 } }],
      shipments: [{
        id: 'shipment-1',
        pickup: { location: { latitude: 14.54, longitude: 121.03 }, serviceSeconds: 60 },
        dropoff: { location: { latitude: 14.55, longitude: 121.04 }, serviceSeconds: 60 },
      }],
      cacheMode: 'no-store' as const,
    };

    const response = await service.optimize(applicationId, body);

    expect(response.data.status).toBe('complete');
    expect(response.data.agentPlans[0].actions.map((action) => [action.kind, action.taskId]))
      .toEqual([['pickup', 'shipment-1'], ['delivery', 'shipment-1']]);
  });

  it('uses a fresh exact cached scenario without reserving provider credits', async () => {
    const { service, provider, budget, results, cache } = createService(
      singleJobResponse(),
      8,
      'redis-postgres',
    );
    const freshUntil = new Date(Date.now() + 60_000).toISOString();
    results.findFresh.mockImplementation(async () => ({
      sequence: '9',
      response: {
        data: {
          status: 'complete',
          agentPlans: [{
            agentId: 'agent-1',
            distanceMeters: 1_000,
            travelSeconds: 100,
            elapsedSeconds: 160,
            actions: [],
          }],
          unusedAgentIds: [],
          unassignedTasks: [],
        },
        meta: {
          provider: 'geoapify',
          profileRevision: 'geoapify-routing-v1',
          computedAt: new Date().toISOString(),
          freshUntil,
          attribution: '© Geoapify · © OpenStreetMap contributors',
        },
      },
    } as any));

    const response = await service.optimize(applicationId, {
      ...oneJobBody(),
      cacheMode: 'default',
    });

    expect(response.meta.freshUntil).toBe(freshUntil);
    expect(provider.optimizePlan).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
    expect(cache.publishDistributedResult).toHaveBeenCalled();
  });

  it('stores a validated plan under the approved short cache policy', async () => {
    const { service, results, cache } = createService(
      singleJobResponse(),
      8,
      'redis-postgres',
    );

    const response = await service.optimize(applicationId, {
      ...oneJobBody(),
      cacheMode: 'default',
    });

    expect(Date.parse(response.meta.freshUntil ?? '')).toBeGreaterThan(Date.now());
    expect(results.storeIfCurrent).toHaveBeenCalledWith(
      applicationId,
      expect.any(String),
      expect.objectContaining({ policyGeneration: 1, applicationGeneration: 0 }),
      expect.any(String),
      expect.objectContaining({
        meta: expect.objectContaining({ freshUntil: expect.any(String) }),
      }),
      '1',
    );
    expect(cache.publishDistributedResult).toHaveBeenCalled();
  });

  it('fails closed when shared provider admission is unavailable', async () => {
    const { service, provider, budget, cache } = createService(singleJobResponse());
    cache.acquireDistributedAdmission.mockResolvedValue(false);

    await expect(service.optimize(applicationId, oneJobBody())).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_ADMISSION_UNAVAILABLE' }),
      status: 503,
    });
    expect(provider.optimizePlan).not.toHaveBeenCalled();
    expect(budget.releaseUnsent).toHaveBeenCalled();
  });

  it('rejects a shipment split across agents as an invalid provider response', async () => {
    const time = horizon();
    const result = {
      agentPlans: [
        {
          agentIndex: 0,
          distanceMeters: 1_000,
          travelSeconds: 100,
          elapsedSeconds: 160,
          actions: [{
            kind: 'pickup',
            shipmentIndex: 0,
            arrivalSeconds: 100,
            serviceStartSeconds: 100,
            serviceSeconds: 60,
          }],
        },
        {
          agentIndex: 1,
          distanceMeters: 1_000,
          travelSeconds: 100,
          elapsedSeconds: 160,
          actions: [{
            kind: 'delivery',
            shipmentIndex: 0,
            arrivalSeconds: 100,
            serviceStartSeconds: 100,
            serviceSeconds: 60,
          }],
        },
      ],
      unassignedJobIndexes: [],
      unassignedShipmentIndexes: [],
      unusedAgentIndexes: [],
    };
    const { service } = createService(result, 50);
    const body = {
      planStartAt: time.startAt,
      planEndAt: time.endAt,
      mode: 'drive' as const,
      agents: [
        { id: 'agent-a', start: { latitude: 14.536, longitude: 121.024 } },
        { id: 'agent-b', start: { latitude: 14.537, longitude: 121.025 } },
      ],
      shipments: [{
        id: 'shipment-1',
        pickup: { location: { latitude: 14.54, longitude: 121.03 }, serviceSeconds: 60 },
        dropoff: { location: { latitude: 14.55, longitude: 121.04 }, serviceSeconds: 60 },
      }],
      cacheMode: 'no-store' as const,
    };

    try {
      await service.optimize(applicationId, body);
      throw new Error('Expected split shipment to be rejected.');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(502);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'PROVIDER_INVALID_RESPONSE',
      });
    }
  });
});

