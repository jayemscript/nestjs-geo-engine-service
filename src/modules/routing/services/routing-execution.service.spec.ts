import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoutingExecutionService } from './routing-execution.service';
import type { CalculateRouteDto } from '../dto/calculate-route.dto';
import type { RoutingProvider } from '../routing.types';

describe('RoutingExecutionService', () => {
  it('uses the authenticated application id and provider admission for no-store routes', async () => {
    const configuration = {
      apiKey: 'server-secret',
      billingScopeId: 'account-project',
      connectionId: 'geoapify-default',
      profileRevision: 'geoapify-routing-v1',
      dailyCreditLimit: 100,
      maximumCreditsPerRoute: 2,
      maximumRouteDistanceMeters: 10_000,
      requestsPerSecond: 5,
      maximumInFlight: 10,
      appRequestsPerSecond: 2,
      budgetResetUtcHour: 0,
    };
    const reservation = {
      attemptId: 'attempt-1',
      budgetWindowId: 'budget-window-1',
      billingScopeId: 'account-project',
      admittedCredits: 1,
      sequence: '1',
    };
    const routeData = {
      distanceMeters: 1200,
      durationSeconds: 300,
      geometry: {
        type: 'MultiLineString' as const,
        coordinates: [[[121.024, 14.536], [121.03, 14.54]]],
      },
      waypoints: [
        {
          inputIndex: 0,
          requested: { latitude: 14.536, longitude: 121.024 },
        },
        {
          inputIndex: 1,
          requested: { latitude: 14.54, longitude: 121.03 },
        },
      ],
      legs: [{ distanceMeters: 1200, durationSeconds: 300, geometryPartIndex: 0 }],
    };
    const provider: RoutingProvider = {
      name: 'geoapify',
      capabilities: {
        modes: ['drive', 'walk', 'bicycle'],
        trafficModels: ['freeFlow', 'approximated'],
        avoidByMode: { drive: ['tolls', 'highways', 'ferries'], walk: ['ferries'], bicycle: ['ferries'] },
        supportsSteps: true,
        maximumWaypoints: 25,
      },
      calculateRoute: jest.fn().mockResolvedValue({ data: routeData, distanceCredits: 0 }),
    };
    const providers = { select: jest.fn().mockReturnValue(provider), assertCapabilities: jest.fn() };
    const budget = {
      getConfiguration: jest.fn().mockReturnValue(configuration),
      calculateMaximumReservation: jest.fn().mockReturnValue(1),
      reserve: jest.fn().mockResolvedValue(reservation),
      markSent: jest.fn().mockResolvedValue(undefined),
      settle: jest.fn().mockResolvedValue(undefined),
      markPossiblyBilled: jest.fn().mockResolvedValue(false),
      releaseUnsent: jest.fn().mockResolvedValue(undefined),
    };
    const cache = {
      acquireAdmission: jest.fn().mockResolvedValue(true),
      releaseAdmission: jest.fn().mockResolvedValue(undefined),
    };
    const values = new Map([['ROUTING_ENABLED', 'true']]);
    const config = {
      get: jest.fn((key: string, fallback?: string) => values.get(key) ?? fallback),
    };
    const service = new RoutingExecutionService(
      config as unknown as ConfigService,
      budget as never,
      cache as never,
      providers as never,
      {} as never,
      {
        assertClosed: jest.fn().mockResolvedValue(undefined),
        recordSuccess: jest.fn().mockResolvedValue(undefined),
        recordFailure: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
    const body = {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.54, longitude: 121.03 },
      ],
      mode: 'drive',
      cacheMode: 'no-store',
    } as CalculateRouteDto;

    const response = await service.calculate('authenticated-application-uuid', body);

    expect(budget.reserve).toHaveBeenCalledWith(
      'authenticated-application-uuid',
      1,
      configuration,
    );
    expect(cache.acquireAdmission).toHaveBeenCalledWith(
      'account-project', 'authenticated-application-uuid', 'routing',
      'attempt-1', 5, 10, 15_000, 2,
    );
    expect(provider.calculateRoute).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'drive', trafficModel: 'freeFlow' }),
      expect.objectContaining({ apiKey: 'server-secret' }),
    );
    expect(response.meta).toEqual(
      expect.objectContaining({ provider: 'geoapify', freshUntil: null }),
    );
    expect(budget.settle).toHaveBeenCalledWith(reservation, 1);
  });

  it('keeps route calculation disabled until the deployment enables it', async () => {
    const providers = { select: jest.fn() };
    const service = new RoutingExecutionService(
      { get: jest.fn((_key, fallback) => fallback) } as never,
      {} as never,
      {} as never,
      providers as never,
      {} as never,
      {} as never,
    );
    const body = {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.54, longitude: 121.03 },
      ],
      mode: 'drive',
    } as CalculateRouteDto;

    await expect(service.calculate('authenticated-application-uuid', body)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ROUTING_DISABLED' }),
    });
    expect(providers.select).not.toHaveBeenCalled();
  });

  it('retries a confirmed pre-connect failure with a fresh metered attempt', async () => {
    const configuration = {
      apiKey: 'server-secret',
      billingScopeId: 'account-project',
      connectionId: 'geoapify-default',
      profileRevision: 'geoapify-routing-v1',
      dailyCreditLimit: 100,
      maximumCreditsPerRoute: 2,
      maximumRouteDistanceMeters: 10_000,
      requestsPerSecond: 5,
      maximumInFlight: 10,
      appRequestsPerSecond: 2,
      budgetResetUtcHour: 0,
    };
    const reservations = [
      { attemptId: 'attempt-1', budgetWindowId: 'global-1', applicationBudgetWindowId: 'app-1', billingScopeId: 'account-project', admittedCredits: 2, sequence: '1' },
      { attemptId: 'attempt-2', budgetWindowId: 'global-1', applicationBudgetWindowId: 'app-1', billingScopeId: 'account-project', admittedCredits: 2, sequence: '2' },
    ];
    const routeResult = {
      data: {
        distanceMeters: 1200,
        durationSeconds: 300,
        geometry: { type: 'MultiLineString' as const, coordinates: [[[121.024, 14.536], [121.03, 14.54]]] },
        waypoints: [
          { inputIndex: 0, requested: { latitude: 14.536, longitude: 121.024 } },
          { inputIndex: 1, requested: { latitude: 14.54, longitude: 121.03 } },
        ],
        legs: [{ distanceMeters: 1200, durationSeconds: 300, geometryPartIndex: 0 }],
      },
      distanceCredits: 0,
    };
    const provider: RoutingProvider = {
      name: 'geoapify',
      capabilities: {
        modes: ['drive', 'walk', 'bicycle'],
        trafficModels: ['freeFlow', 'approximated'],
        avoidByMode: { drive: ['tolls', 'highways', 'ferries'], walk: ['ferries'], bicycle: ['ferries'] },
        supportsSteps: true,
        maximumWaypoints: 25,
      },
      calculateRoute: jest.fn()
        .mockRejectedValueOnce(new ServiceUnavailableException({ code: 'PROVIDER_CONNECT_FAILED' }))
        .mockResolvedValueOnce(routeResult),
    };
    const budget = {
      getConfiguration: jest.fn().mockReturnValue(configuration),
      calculateMaximumReservation: jest.fn().mockReturnValue(2),
      reserve: jest.fn().mockImplementation(() => Promise.resolve(reservations.shift())),
      markSent: jest.fn().mockResolvedValue(undefined),
      settle: jest.fn().mockResolvedValue(undefined),
      releaseConfirmedUnsent: jest.fn().mockResolvedValue(true),
      markPossiblyBilled: jest.fn().mockResolvedValue(false),
      releaseUnsent: jest.fn().mockResolvedValue(undefined),
    };
    const cache = {
      acquireAdmission: jest.fn().mockResolvedValue(true),
      releaseAdmission: jest.fn().mockResolvedValue(undefined),
    };
    const service = new RoutingExecutionService(
      { get: jest.fn((_key, fallback) => fallback === 'false' ? 'true' : fallback) } as never,
      budget as never,
      cache as never,
      { select: jest.fn().mockReturnValue(provider), assertCapabilities: jest.fn() } as never,
      {} as never,
      {
        assertClosed: jest.fn().mockResolvedValue(undefined),
        recordFailure: jest.fn().mockResolvedValue(undefined),
        recordSuccess: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
    const body = {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.54, longitude: 121.03 },
      ],
      mode: 'drive',
      cacheMode: 'no-store',
    } as CalculateRouteDto;

    await expect(service.calculate('app-uuid', body)).resolves.toMatchObject({
      data: { distanceMeters: 1200 },
    });

    expect(provider.calculateRoute).toHaveBeenCalledTimes(2);
    expect(budget.reserve).toHaveBeenCalledTimes(2);
    expect(budget.releaseConfirmedUnsent).toHaveBeenCalledTimes(1);
    expect(budget.markPossiblyBilled).not.toHaveBeenCalled();
  });

  it('returns an app scoped Redis hit without spending provider credits', async () => {
    const freshUntil = new Date(Date.now() + 60_000).toISOString();
    const cachedResponse = {
      data: { distanceMeters: 1200, durationSeconds: 300 },
      meta: { provider: 'geoapify', freshUntil },
    };
    const provider: RoutingProvider = {
      name: 'geoapify',
      capabilities: {
        modes: ['drive', 'walk', 'bicycle'],
        trafficModels: ['freeFlow', 'approximated'],
        avoidByMode: { drive: ['tolls', 'highways', 'ferries'], walk: ['ferries'], bicycle: ['ferries'] },
        supportsSteps: true,
        maximumWaypoints: 25,
      },
      calculateRoute: jest.fn(),
    };
    const providers = { select: jest.fn().mockReturnValue(provider), assertCapabilities: jest.fn() };
    const budget = {
      getConnectionIdentity: jest.fn().mockReturnValue({
        connectionId: 'geoapify-default',
        billingScopeId: 'account-project',
        profileRevision: 'geoapify-routing-v1',
      }),
      getConfiguration: jest.fn().mockReturnValue({
        apiKey: 'server-secret',
        billingScopeId: 'account-project',
        connectionId: 'geoapify-default',
        profileRevision: 'geoapify-routing-v1',
        dailyCreditLimit: 100,
        maximumCreditsPerRoute: 2,
        maximumRouteDistanceMeters: 10_000,
        requestsPerSecond: 5,
        maximumInFlight: 10,
        appRequestsPerSecond: 2,
        budgetResetUtcHour: 0,
      }),
      reserve: jest.fn(),
    };
    const cache = {
      get: jest.fn().mockResolvedValue(JSON.stringify({ response: cachedResponse, sequence: '9' })),
      acquireResultLease: jest.fn(),
    };
    const results = {
      getCurrentPolicyGeneration: jest.fn().mockResolvedValue({
        policyGeneration: 1,
        applicationGeneration: 2,
      }),
      findFresh: jest.fn(),
    };
    const configValues = new Map([
      ['ROUTING_ENABLED', 'true'],
      ['ROUTING_CACHE_POLICY', 'redis-postgres'],
      ['ROUTING_CACHE_HMAC_SECRET', 'a'.repeat(32)],
    ]);
    const config = {
      get: jest.fn((key: string, fallback?: string) => configValues.get(key) ?? fallback),
    };
    const service = new RoutingExecutionService(
      config as unknown as ConfigService,
      budget as never,
      cache as never,
      providers as never,
      results as never,
      {
        assertClosed: jest.fn().mockResolvedValue(undefined),
        recordSuccess: jest.fn().mockResolvedValue(undefined),
        recordFailure: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
    const body = {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.54, longitude: 121.03 },
      ],
      mode: 'drive',
    } as CalculateRouteDto;

    await expect(service.calculate('app-one', body)).resolves.toEqual(cachedResponse);

    expect(results.getCurrentPolicyGeneration).toHaveBeenCalledWith('app-one', 1);
    expect(cache.get).toHaveBeenCalledWith(expect.stringContaining(':app-one:routing:'));
    expect(budget.reserve).not.toHaveBeenCalled();
    expect(provider.calculateRoute).not.toHaveBeenCalled();
    expect(cache.acquireResultLease).not.toHaveBeenCalled();

    budget.getConfiguration.mockReturnValue({
      apiKey: 'server-secret',
      billingScopeId: 'account-project',
      connectionId: 'geoapify-default',
      profileRevision: 'geoapify-routing-v1',
      dailyCreditLimit: 100,
      maximumCreditsPerRoute: 2,
      maximumRouteDistanceMeters: 1_000,
      requestsPerSecond: 5,
      maximumInFlight: 10,
      appRequestsPerSecond: 2,
      budgetResetUtcHour: 0,
    });
    await expect(service.calculate('app-one', body)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ROUTE_DISTANCE_LIMIT_EXCEEDED' }),
    });
  });
});
