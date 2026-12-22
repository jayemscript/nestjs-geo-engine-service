import {
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID } from 'node:crypto';
import { RoutingCacheService } from '../../../infrastructure/cache';
import { ProviderBudgetService } from './provider-budget.service';
import { RoutingProviderRegistry } from './routing-provider-registry.service';
import { RoutingResultStoreService } from './routing-result-store.service';
import { RoutingCircuitBreaker } from './routing-circuit-breaker.service';
import type {
  CalculateRouteDto,
} from '../dto/calculate-route.dto';
import type {
  RoutingAvoid,
  RoutingCacheMode,
  RoutingProviderConnection,
  RoutingProviderRequest,
  RoutingResponse,
} from '../routing.types';
import type {
  CachedRoutingResult,
  RoutingCacheGeneration,
} from './routing-result-store.service';

interface StoredRedisResult {
  response: RoutingResponse;
  sequence: string;
}

interface CachePolicy {
  mode: 'no-store' | 'redis' | 'redis-postgres';
  generation: number;
}

interface ExecutedRoute extends CachedRoutingResult {}

const CACHE_CONTRACT_VERSION = 1;
const LOCAL_IN_FLIGHT = new Map<string, Promise<RoutingResponse>>();

@Injectable()
export class RoutingExecutionService {
  private readonly logger = new Logger(RoutingExecutionService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly budget: ProviderBudgetService,
    private readonly cache: RoutingCacheService,
    private readonly providers: RoutingProviderRegistry,
    private readonly results: RoutingResultStoreService,
    private readonly circuit: RoutingCircuitBreaker,
  ) {}

  async calculate(
    applicationId: string,
    body: CalculateRouteDto,
    requestedProvider?: string,
  ): Promise<RoutingResponse> {
    const deadlineEpochMs = Date.now() + 10_000;
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.calculateWithinDeadline(applicationId, body, requestedProvider, deadlineEpochMs),
        new Promise<never>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(this.deadlineExpired()),
            Math.max(1, deadlineEpochMs - Date.now()),
          );
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async calculateWithinDeadline(
    applicationId: string,
    body: CalculateRouteDto,
    requestedProvider: string | undefined,
    deadlineEpochMs: number,
  ): Promise<RoutingResponse> {
    if (this.config.get<string>('ROUTING_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException({
        code: 'ROUTING_DISABLED',
        message: 'The routing operation is not enabled for this deployment.',
      });
    }
    const provider = this.providers.select(requestedProvider);
    const request = this.normalizeRequest(body);
    this.validateProviderOptions(provider, request);
    const cacheMode: RoutingCacheMode = body.cacheMode ?? 'default';
    if (cacheMode === 'no-store') {
      const result = await this.executeWithSafeRetry(
        provider,
        applicationId,
        request,
        deadlineEpochMs,
      );
      return result.response;
    }

    const policy = this.getCachePolicy();
    if (policy.mode === 'no-store') {
      const result = await this.executeWithSafeRetry(
        provider,
        applicationId,
        request,
        deadlineEpochMs,
      );
      return result.response;
    }

    const connectionIdentity = this.budget.getConnectionIdentity();
    const providerPartitionId = [
      connectionIdentity.connectionId,
      connectionIdentity.billingScopeId,
      connectionIdentity.profileRevision,
      String(CACHE_CONTRACT_VERSION),
    ].join(':');
    const fingerprint = this.fingerprint(
      applicationId,
      providerPartitionId,
      request,
    );
    const currentGeneration = await this.results.getCurrentPolicyGeneration(
      applicationId,
      policy.generation,
    );
    const cacheKey = this.cacheKey(
      applicationId,
      providerPartitionId,
      currentGeneration,
      fingerprint,
    );
    const cached = await this.findCached(
      applicationId,
      providerPartitionId,
      currentGeneration,
      fingerprint,
      cacheKey,
      policy,
      request,
    );
    if (cached) return cached.response;

    const current = LOCAL_IN_FLIGHT.get(cacheKey);
    if (current) return current;

    const operation = this.acquireLeaseAndCompute(
      provider,
      applicationId,
      request,
      providerPartitionId,
      fingerprint,
      cacheKey,
      currentGeneration,
      policy,
      deadlineEpochMs,
    );
    LOCAL_IN_FLIGHT.set(cacheKey, operation);
    try {
      return await operation;
    } finally {
      if (LOCAL_IN_FLIGHT.get(cacheKey) === operation) {
        LOCAL_IN_FLIGHT.delete(cacheKey);
      }
    }
  }

  async invalidateApplicationCache(applicationId: string): Promise<number> {
    const { generation } = this.getCachePolicy();
    const applicationGeneration = await this.results.invalidateApplication(
      applicationId,
      generation,
    );
    const namespace = this.cacheNamespace();
    await this.cache.purgeApplicationResults(namespace, applicationId);
    return applicationGeneration;
  }

  private async acquireLeaseAndCompute(
    provider: ReturnType<RoutingProviderRegistry['select']>,
    applicationId: string,
    request: RoutingProviderRequest,
    providerPartitionId: string,
    fingerprint: string,
    cacheKey: string,
    generation: RoutingCacheGeneration,
    policy: CachePolicy,
    deadlineEpochMs: number,
  ): Promise<RoutingResponse> {
    const leaseToken = randomUUID();
    let acquired = false;
    try {
      acquired = await this.cache.acquireResultLease(cacheKey, leaseToken, 14);
    } catch {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_ADMISSION_UNAVAILABLE',
        message: 'Shared provider admission is unavailable for route calculation.',
      });
    }
    if (!acquired) {
      const afterWait = await this.waitForCachedResult(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        policy,
        request,
      );
      if (afterWait) return afterWait.response;
      throw new ServiceUnavailableException({
        code: 'COMPUTE_IN_PROGRESS',
        message: 'A matching route calculation is already running. Please retry shortly.',
      });
    }

    try {
      const cached = await this.findCached(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        policy,
        request,
      );
      if (cached) return cached.response;
      const executed = await this.executeWithSafeRetry(
        provider,
        applicationId,
        request,
        deadlineEpochMs,
      );
      const result = executed.response;
      const settings = this.getCacheLifetime(request.trafficModel, policy.mode);
      if (!settings) return result;
      const response: RoutingResponse = {
        ...result,
        meta: {
          ...result.meta,
          freshUntil: new Date(Date.now() + settings.databaseSeconds * 1000).toISOString(),
        },
      };

      if (policy.mode === 'redis-postgres') {
        try {
          await this.results.storeIfCurrent(
            applicationId,
            providerPartitionId,
            generation.policyGeneration,
            generation.applicationGeneration,
            fingerprint,
            response,
            executed.sequence,
            settings.physicalRetentionSeconds,
          );
        } catch {
          this.logger.warn('Routing result persistence failed after a metered calculation.');
          return result;
        }
      }

      const redisFreshness = Math.min(
        settings.redisSeconds,
        Math.max(1, Math.floor((Date.parse(response.meta.freshUntil ?? '') - Date.now()) / 1000)),
      );
      try {
        await this.cache.publishResult(
          cacheKey,
          JSON.stringify({ response, sequence: executed.sequence } satisfies StoredRedisResult),
          executed.sequence,
          redisFreshness,
          leaseToken,
        );
      } catch {
        this.logger.warn('Routing result could not be published to Redis.');
      }
      return response;
    } finally {
      try {
        await this.cache.releaseResultLease(cacheKey, leaseToken);
      } catch {
        this.logger.warn('Routing result lease release was deferred until expiry.');
      }
    }
  }

  private async waitForCachedResult(
    applicationId: string,
    providerPartitionId: string,
    generation: RoutingCacheGeneration,
    fingerprint: string,
    cacheKey: string,
    policy: CachePolicy,
    request: RoutingProviderRequest,
  ): Promise<CachedRoutingResult | null> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 150 + attempt * 50));
      const result = await this.findCached(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        policy,
        request,
      );
      if (result) return result;
    }
    return null;
  }

  private async findCached(
    applicationId: string,
    providerPartitionId: string,
    generation: RoutingCacheGeneration,
    fingerprint: string,
    cacheKey: string,
    policy: CachePolicy,
    request: RoutingProviderRequest,
  ): Promise<CachedRoutingResult | null> {
    let cachedRedis: StoredRedisResult | undefined;
    try {
      const value = await this.cache.get(`${cacheKey}:result`);
      if (value) {
        const cached = JSON.parse(value) as StoredRedisResult;
        if (
          cached.response.meta.freshUntil &&
          Date.parse(cached.response.meta.freshUntil) > Date.now() &&
          cached.sequence
        ) {
          cachedRedis = cached;
        }
      }
    } catch {
      if (policy.mode === 'redis') return null;
    }
    if (cachedRedis) {
      this.assertCachedResultWithinLimits(cachedRedis.response, request);
      return cachedRedis;
    }
    if (policy.mode !== 'redis-postgres') return null;
    let result: CachedRoutingResult | null;
    try {
      result = await this.results.findFresh(
        applicationId,
        providerPartitionId,
        generation.policyGeneration,
        generation.applicationGeneration,
        fingerprint,
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'ROUTING_RESULT_STORE_UNAVAILABLE',
        message: 'The routing result store is temporarily unavailable.',
      });
    }
    if (!result) return null;
    this.assertCachedResultWithinLimits(result.response, request);
    const redisSeconds = this.getCacheLifetime(
      request.trafficModel,
      'redis-postgres',
    )?.redisSeconds ?? 600;
    try {
      await this.cache.publishResult(
        cacheKey,
        JSON.stringify(result satisfies StoredRedisResult),
        result.sequence,
        Math.min(
          redisSeconds,
          Math.max(1, Math.floor((Date.parse(result.response.meta.freshUntil ?? '') - Date.now()) / 1000)),
        ),
      );
    } catch {
      // A PostgreSQL hit remains valid while Redis is unavailable.
    }
    return result;
  }

  private assertCachedResultWithinLimits(
    response: RoutingResponse,
    request: RoutingProviderRequest,
  ): void {
    const configuration = this.budget.getConfiguration();
    if (response.data.distanceMeters > configuration.maximumRouteDistanceMeters) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_DISTANCE_LIMIT_EXCEEDED',
        message: 'The cached route exceeds the configured route distance limit.',
      });
    }
    const actualCredits = request.waypoints.length - 1 + request.avoid.length +
      Math.floor(response.data.distanceMeters / 500_000);
    if (actualCredits > configuration.maximumCreditsPerRoute) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_CREDIT_BOUND_EXCEEDED',
        message: 'The cached route exceeds the configured credit allowance.',
      });
    }
  }

  private async executeRoute(
    provider: ReturnType<RoutingProviderRegistry['select']>,
    applicationId: string,
    request: RoutingProviderRequest,
    deadlineEpochMs: number,
  ): Promise<ExecutedRoute> {
    if (Date.now() >= deadlineEpochMs) throw this.deadlineExpired();
    const configuration = this.budget.getConfiguration();
    if (!configuration.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The routing provider credential is not configured.',
      });
    }
    const circuitIdentity = {
      billingScopeId: configuration.billingScopeId,
      connectionId: configuration.connectionId,
      operation: 'routing' as const,
    };
    const circuitToken = randomUUID();
    const maximumReservation = this.budget.calculateMaximumReservation(
      configuration,
    );
    const reservation = await this.budget.reserve(
      applicationId,
      maximumReservation,
      configuration,
    );
    let admittedToRedis = false;
    let providerCallStarted = false;
    let circuitProbe = false;
    try {
      admittedToRedis = await this.cache.acquireAdmission(
        configuration.billingScopeId,
        applicationId,
        'routing',
        reservation.attemptId,
        configuration.requestsPerSecond,
        configuration.maximumInFlight,
        15_000,
        configuration.appRequestsPerSecond,
      );
      if (Date.now() >= deadlineEpochMs) throw this.deadlineExpired();
      circuitProbe = await this.circuit.assertClosed(circuitIdentity, circuitToken);
      await this.budget.markSent(reservation);
      if (Date.now() >= deadlineEpochMs) throw this.deadlineExpired();
      const connection: RoutingProviderConnection = {
        id: configuration.connectionId,
        billingScopeId: configuration.billingScopeId,
        apiKey: configuration.apiKey,
        profileRevision: configuration.profileRevision,
        deadlineEpochMs,
      };
      providerCallStarted = true;
      const result = await provider.calculateRoute(request, connection);
      await this.circuit.recordSuccess(circuitIdentity, circuitToken).catch(() => {
        this.logger.warn('Routing circuit success could not be recorded.');
      });
      const actualCredits =
        request.waypoints.length -
        1 +
        request.avoid.length +
        result.distanceCredits;
      await this.budget.settle(reservation, actualCredits);
      if (actualCredits > reservation.admittedCredits) {
        throw new UnprocessableEntityException({
          code: 'ROUTE_CREDIT_BOUND_EXCEEDED',
          message: 'The provider returned a route above the configured credit bound.',
        });
      }
      if (result.data.distanceMeters > configuration.maximumRouteDistanceMeters) {
        throw new UnprocessableEntityException({
          code: 'ROUTE_DISTANCE_LIMIT_EXCEEDED',
          message: 'The calculated route exceeds the configured route distance limit.',
        });
      }
      const computedAt = new Date().toISOString();
      return {
        sequence: reservation.sequence,
        response: {
          data: result.data,
          meta: {
            provider: 'geoapify',
            profileRevision: configuration.profileRevision,
            computedAt,
            freshUntil: null,
            attribution: '© Geoapify · © OpenStreetMap contributors',
          },
        },
      };
    } catch (error) {
      if (
        circuitProbe &&
        (!providerCallStarted || this.exceptionCode(error) === 'PROVIDER_DEADLINE_EXPIRED')
      ) {
        await this.circuit.releaseProbe(circuitIdentity, circuitToken).catch(() => {
          this.logger.warn('Routing circuit probe release could not be recorded.');
        });
      }
      if (
        providerCallStarted &&
        this.exceptionCode(error) !== 'PROVIDER_DEADLINE_EXPIRED'
      ) {
        if (error instanceof HttpException && error.getStatus() >= 500) {
          await this.circuit.recordFailure(circuitIdentity, circuitToken).catch(() => {
            this.logger.warn('Routing circuit failure could not be recorded.');
          });
        } else {
          await this.circuit.recordSuccess(circuitIdentity, circuitToken).catch(() => {
            this.logger.warn('Routing circuit outcome could not be recorded.');
          });
        }
      }
      if (this.isConfirmedUnsent(error)) {
        const released = await this.budget
          .releaseConfirmedUnsent(reservation)
          .catch(() => false);
        if (!released) {
          throw new ServiceUnavailableException({
            code: 'PROVIDER_ADMISSION_UNAVAILABLE',
            message: 'The routing attempt could not be safely released for retry.',
          });
        }
        throw error;
      }
      const isSent = await this.budget
        .markPossiblyBilled(reservation)
        .catch(() => false);
      if (!isSent) await this.budget.releaseUnsent(reservation).catch(() => undefined);
      throw error;
    } finally {
      if (admittedToRedis) {
        await this.cache
          .releaseAdmission(configuration.billingScopeId, 'routing', reservation.attemptId)
          .catch(() => undefined);
      }
    }
  }

  private async executeWithSafeRetry(
    provider: ReturnType<RoutingProviderRegistry['select']>,
    applicationId: string,
    request: RoutingProviderRequest,
    deadlineEpochMs: number,
  ): Promise<ExecutedRoute> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        if (Date.now() >= deadlineEpochMs) throw this.deadlineExpired();
        return await this.executeRoute(provider, applicationId, request, deadlineEpochMs);
      } catch (error) {
        if (attempt > 0 || !this.isConfirmedConnectionFailure(error)) throw error;
        const backoffMilliseconds = 100 + Math.floor(Math.random() * 200);
        const remainingMilliseconds = deadlineEpochMs - Date.now();
        if (remainingMilliseconds <= 0) throw this.deadlineExpired();
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(backoffMilliseconds, remainingMilliseconds)),
        );
      }
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'The routing provider is temporarily unavailable.',
    });
  }

  private isConfirmedConnectionFailure(error: unknown): boolean {
    return this.exceptionCode(error) === 'PROVIDER_CONNECT_FAILED';
  }

  private isConfirmedUnsent(error: unknown): boolean {
    const code = this.exceptionCode(error);
    return code === 'PROVIDER_CONNECT_FAILED' || code === 'PROVIDER_DEADLINE_EXPIRED';
  }

  private exceptionCode(error: unknown): unknown {
    if (!(error instanceof HttpException)) return false;
    const response = error.getResponse();
    return typeof response === 'object' && response !== null && 'code' in response
      ? response.code
      : undefined;
  }

  private deadlineExpired(): GatewayTimeoutException {
    return new GatewayTimeoutException({
      code: 'PROVIDER_DEADLINE_EXPIRED',
      message: 'The routing request exceeded its execution deadline.',
    });
  }

  private normalizeRequest(body: CalculateRouteDto): RoutingProviderRequest {
    const request: RoutingProviderRequest = {
      waypoints: body.waypoints.map((point) => ({
        latitude: Object.is(point.latitude, -0) ? 0 : point.latitude,
        longitude: Object.is(point.longitude, -0) ? 0 : point.longitude,
      })),
      mode: body.mode,
      trafficModel: body.trafficModel ?? 'freeFlow',
      avoid: [...new Set(body.avoid ?? [])] as RoutingAvoid[],
      includeSteps: body.includeSteps ?? false,
      ...(body.includeSteps ? { language: body.language ?? 'en' } : {}),
    };
    return request;
  }

  private validateProviderOptions(
    provider: ReturnType<RoutingProviderRegistry['select']>,
    request: RoutingProviderRequest,
  ): void {
    this.providers.assertCapabilities(provider, request);
    const settings = this.budget.getConfiguration();
    const directDistance = request.waypoints.slice(1).reduce((sum, point, index) => {
      return sum + this.distanceBetween(
        request.waypoints[index].latitude,
        request.waypoints[index].longitude,
        point.latitude,
        point.longitude,
      );
    }, 0);
    if (directDistance > settings.maximumRouteDistanceMeters) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_DISTANCE_LIMIT_EXCEEDED',
        message: 'The requested waypoints exceed the configured route distance limit.',
      });
    }
    const minimumCredits =
      request.waypoints.length - 1 +
      request.avoid.length +
      Math.floor(directDistance / 500_000);
    if (minimumCredits > settings.maximumCreditsPerRoute) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_CREDIT_BOUND_EXCEEDED',
        message: 'The requested route exceeds the configured credit allowance.',
      });
    }
  }

  private getCachePolicy(): CachePolicy {
    const value = this.config.get<string>('ROUTING_CACHE_POLICY', 'no-store');
    if (value !== 'redis' && value !== 'redis-postgres' && value !== 'no-store') {
      throw new ServiceUnavailableException({
        code: 'ROUTING_CACHE_POLICY_INVALID',
        message: 'The routing result policy is not configured correctly.',
      });
    }
    const generation = Number(
      this.config.get<string>('ROUTING_CACHE_POLICY_GENERATION', '1'),
    );
    if (!Number.isSafeInteger(generation) || generation < 1) {
      throw new ServiceUnavailableException({
        code: 'ROUTING_CACHE_POLICY_INVALID',
        message: 'The routing result policy is not configured correctly.',
      });
    }
    if (value !== 'no-store') this.assertHmacSecret();
    return { mode: value, generation };
  }

  private assertHmacSecret(): string {
    const secret = this.config.get<string>('ROUTING_CACHE_HMAC_SECRET') ?? '';
    if (secret.length < 32) {
      throw new ServiceUnavailableException({
        code: 'ROUTING_CACHE_POLICY_INVALID',
        message: 'The configured routing fingerprint secret is unavailable.',
      });
    }
    return secret;
  }

  private fingerprint(
    applicationId: string,
    providerPartitionId: string,
    request: RoutingProviderRequest,
  ): string {
    return createHmac('sha256', this.assertHmacSecret())
      .update(JSON.stringify({
        contractVersion: CACHE_CONTRACT_VERSION,
        applicationId,
        providerPartitionId,
        operation: 'routing',
        request,
      }))
      .digest('hex');
  }

  private cacheKey(
    applicationId: string,
    providerPartitionId: string,
    generation: RoutingCacheGeneration,
    fingerprint: string,
  ): string {
    return [
      'geo:route', this.cacheNamespace(), CACHE_CONTRACT_VERSION,
      applicationId, 'routing', providerPartitionId,
      generation.policyGeneration, generation.applicationGeneration, fingerprint,
    ].join(':');
  }

  private cacheNamespace(): string {
    const environment = this.config.get<string>('NODE_ENV', 'production');
    return environment.replace(/[^a-z0-9_-]/gi, '_');
  }

  private getCacheLifetime(
    trafficModel: RoutingProviderRequest['trafficModel'],
    policy: CachePolicy['mode'],
  ): { redisSeconds: number; databaseSeconds: number; physicalRetentionSeconds: number } | null {
    if (policy === 'no-store') return null;
    const redisSeconds = trafficModel === 'approximated' ? 120 : 600;
    const databaseSeconds =
      policy === 'redis-postgres'
        ? trafficModel === 'approximated' ? 900 : 86_400
        : redisSeconds;
    const configuredRetention = Number(
      this.config.get<string>('ROUTING_CACHE_PHYSICAL_RETENTION_SECONDS'),
    );
    const physicalRetentionSeconds =
      Number.isSafeInteger(configuredRetention) && configuredRetention >= databaseSeconds
        ? configuredRetention
        : databaseSeconds;
    return {
      redisSeconds,
      databaseSeconds,
      physicalRetentionSeconds,
    };
  }

  private distanceBetween(
    firstLatitude: number,
    firstLongitude: number,
    secondLatitude: number,
    secondLongitude: number,
  ): number {
    const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
    const latitudeDifference = toRadians(secondLatitude - firstLatitude);
    const longitudeDifference = toRadians(secondLongitude - firstLongitude);
    const a =
      Math.sin(latitudeDifference / 2) ** 2 +
      Math.cos(toRadians(firstLatitude)) *
      Math.cos(toRadians(secondLatitude)) *
      Math.sin(longitudeDifference / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
  }
}
