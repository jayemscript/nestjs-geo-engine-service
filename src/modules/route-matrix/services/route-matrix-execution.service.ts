import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID } from 'node:crypto';
import { RoutingCacheService } from '../../../infrastructure/cache';
import { ProviderBudgetService } from '../../routing/services/provider-budget.service';
import { RoutingCircuitBreaker } from '../../routing/services/routing-circuit-breaker.service';
import type { ProviderBudgetConfiguration } from '../../routing/services/provider-budget.service';
import { CalculateRouteMatrixDto } from '../dto/calculate-route-matrix.dto';
import { ROUTE_MATRIX_CONTRACT_VERSION } from '../route-matrix.types';
import type {
  MatrixAvoid,
  MatrixProviderRequest,
  MatrixResponse,
} from '../route-matrix.types';
import { RouteMatrixResultStoreService } from './route-matrix-result-store.service';
import { GeoapifyMatrixProvider } from '../../../providers/geoapify/geoapify-matrix.provider';

const MAX_MATRIX_SIDE = 25;
const MAX_MATRIX_CELLS = 400;
const GEOAPIFY_MAX_TOTAL_DISTANCE_METERS = 300_000_000;
const PROVIDER_DEADLINE_MILLISECONDS = 10_000;
const CACHE_LIFETIMES = {
  freeFlow: { redisSeconds: 300, databaseSeconds: 3_600 },
  approximated: { redisSeconds: 60, databaseSeconds: 300 },
} as const;

interface StoredRedisMatrix {
  response: MatrixResponse;
  sequence: string;
}

interface ExecutedMatrix {
  response: MatrixResponse;
  sequence: string;
}

const LOCAL_MATRIX_IN_FLIGHT = new Map<string, Promise<MatrixResponse>>();

@Injectable()
export class RouteMatrixExecutionService {
  private readonly logger = new Logger(RouteMatrixExecutionService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly provider: GeoapifyMatrixProvider,
    private readonly results: RouteMatrixResultStoreService,
    private readonly cache: RoutingCacheService,
    private readonly budget: ProviderBudgetService,
    private readonly circuit: RoutingCircuitBreaker,
  ) {}

  async calculate(
    applicationId: string,
    body: CalculateRouteMatrixDto,
    requestedProvider?: string,
  ): Promise<MatrixResponse> {
    if (this.config.get<string>('ROUTING_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException({
        code: 'ROUTE_MATRIX_DISABLED',
        message: 'The Route Matrix operation is not enabled for this deployment.',
      });
    }
    this.assertProvider(requestedProvider);
    const request = this.normalizeRequest(body);
    const configuration = this.budget.getConfiguration();
    const upperBound = this.validateConfiguredLimits(request, configuration);
    const cacheMode = body.cacheMode ?? 'default';
    if (cacheMode === 'no-store') {
      const executed = await this.executeProvider(applicationId, request, configuration, upperBound);
      return executed.response;
    }

    const generation = await this.results.getCurrentGeneration(applicationId);
    const providerPartitionId = [
      configuration.connectionId,
      configuration.billingScopeId,
      configuration.profileRevision,
      String(ROUTE_MATRIX_CONTRACT_VERSION),
    ].join(':');
    const fingerprint = createHmac('sha256', generation.fingerprintSecret)
      .update(JSON.stringify({
        contractVersion: ROUTE_MATRIX_CONTRACT_VERSION,
        applicationId,
        providerPartitionId,
        operation: 'route-matrix',
        request,
      }))
      .digest('hex');
    const cacheKey = this.cacheKey(
      applicationId,
      providerPartitionId,
      generation.policyGeneration,
      generation.applicationGeneration,
      fingerprint,
    );

    const cached = await this.findCached(
      applicationId,
      providerPartitionId,
      generation,
      fingerprint,
      cacheKey,
      request,
      configuration,
    );
    if (cached) return cached.response;

    const current = LOCAL_MATRIX_IN_FLIGHT.get(cacheKey);
    if (current) return current;
    const operation = this.acquireLeaseAndCalculate(
      applicationId,
      request,
      configuration,
      upperBound,
      generation,
      providerPartitionId,
      fingerprint,
      cacheKey,
    );
    LOCAL_MATRIX_IN_FLIGHT.set(cacheKey, operation);
    try {
      return await operation;
    } finally {
      if (LOCAL_MATRIX_IN_FLIGHT.get(cacheKey) === operation) {
        LOCAL_MATRIX_IN_FLIGHT.delete(cacheKey);
      }
    }
  }

  async invalidateApplicationCache(applicationId: string): Promise<number> {
    const generation = await this.results.invalidateApplication(applicationId);
    const namespace = (this.config.get<string>('NODE_ENV', 'production') ?? 'production')
      .replace(/[^a-z0-9_-]/gi, '_');
    await this.cache.purgeApplicationResults(namespace, applicationId, 'route-matrix');
    return generation;
  }

  private async acquireLeaseAndCalculate(
    applicationId: string,
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
    upperBound: number,
    generation: Awaited<ReturnType<RouteMatrixResultStoreService['getCurrentGeneration']>>,
    providerPartitionId: string,
    fingerprint: string,
    cacheKey: string,
  ): Promise<MatrixResponse> {
    const leaseToken = randomUUID();
    let acquired = false;
    try {
      acquired = await this.cache.acquireDistributedResultLease(cacheKey, leaseToken, 14);
    } catch {
      throw new ServiceUnavailableException({
        code: 'MATRIX_CACHE_UNAVAILABLE',
        message: 'Shared matrix cache coordination is unavailable.',
      });
    }
    if (!acquired) {
      const afterWait = await this.waitForCachedResult(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        request,
        configuration,
      );
      if (afterWait) return afterWait.response;
      throw new ServiceUnavailableException({
        code: 'COMPUTE_IN_PROGRESS',
        message: 'A matching matrix calculation is already running. Retry shortly.',
      });
    }

    try {
      const cached = await this.findCached(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        request,
        configuration,
      );
      if (cached) return cached.response;
      const executed = await this.executeProvider(applicationId, request, configuration, upperBound);
      const storedResponse = this.responseWithFreshness(executed.response, request.trafficModel);
      try {
        const stored = await this.results.storeIfCurrent(
          applicationId,
          providerPartitionId,
          generation,
          fingerprint,
          storedResponse,
          executed.sequence,
        );
        if (!stored) return executed.response;
      } catch {
        this.logger.warn('Matrix result persistence failed after a metered calculation.');
        return executed.response;
      }
      const ttlSeconds = this.remainingRedisLifetime(storedResponse, request.trafficModel);
      if (ttlSeconds > 0) {
        await this.cache.publishDistributedResult(
          cacheKey,
          JSON.stringify({
            response: storedResponse,
            sequence: executed.sequence,
          } satisfies StoredRedisMatrix),
          executed.sequence,
          ttlSeconds,
          leaseToken,
        ).catch(() => false);
      }
      return storedResponse;
    } finally {
      await this.cache.releaseResultLease(cacheKey, leaseToken).catch(() => undefined);
    }
  }

  private async executeProvider(
    applicationId: string,
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
    creditUpperBound: number,
  ): Promise<ExecutedMatrix> {
    if (!configuration.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The Geoapify provider credential is not configured.',
      });
    }
    const reservation = await this.budget.reserve(
      applicationId,
      creditUpperBound,
      configuration,
      'route-matrix',
    );
    let admittedToRedis = false;
    let providerCallStarted = false;
    let circuitProbe = false;
    const circuitIdentity = {
      billingScopeId: configuration.billingScopeId,
      connectionId: configuration.connectionId,
      operation: 'route-matrix' as const,
    };
    const circuitToken = randomUUID();
    const deadlineEpochMs = Date.now() + PROVIDER_DEADLINE_MILLISECONDS;
    try {
      admittedToRedis = await this.cache.acquireDistributedAdmission(
        configuration.billingScopeId,
        applicationId,
        'route-matrix',
        reservation.attemptId,
        configuration.requestsPerSecond,
        configuration.maximumInFlight,
        15_000,
        configuration.appRequestsPerSecond,
      );
      circuitProbe = await this.circuit.assertClosed(circuitIdentity, circuitToken);
      await this.budget.markSent(reservation);
      providerCallStarted = true;
      const result = await this.provider.calculateMatrix(request, {
        id: configuration.connectionId,
        billingScopeId: configuration.billingScopeId,
        apiKey: configuration.apiKey,
        profileRevision: configuration.profileRevision,
        deadlineEpochMs,
      });
      const actualCredits =
        Math.max(request.sources.length, request.targets.length) *
          Math.min(request.sources.length, request.targets.length, 10) +
        request.avoid.length +
        result.distanceCredits;
      await this.budget.settle(reservation, actualCredits);
      await this.circuit.recordSuccess(circuitIdentity, circuitToken).catch(() => {
        this.logger.warn('Matrix provider circuit success could not be recorded.');
      });
      this.assertProviderResultWithinLimits(result.data, request, configuration, actualCredits, reservation.admittedCredits);
      return {
        sequence: reservation.sequence,
        response: {
          data: result.data,
          meta: {
            provider: 'geoapify',
            profileRevision: configuration.profileRevision,
            computedAt: result.computedAt,
            freshUntil: null,
            attribution: result.attribution,
          },
        },
      };
    } catch (error) {
      const code = this.exceptionCode(error);
      if (
        circuitProbe &&
        (!providerCallStarted || code === 'PROVIDER_DEADLINE_EXPIRED')
      ) {
        await this.circuit.releaseProbe(circuitIdentity, circuitToken).catch(() => undefined);
      }
      if (providerCallStarted && code !== 'PROVIDER_DEADLINE_EXPIRED') {
        if (error instanceof HttpException && error.getStatus() >= 500) {
          await this.circuit.recordFailure(circuitIdentity, circuitToken).catch(() => undefined);
        } else {
          await this.circuit.recordSuccess(circuitIdentity, circuitToken).catch(() => undefined);
        }
      }
      if (code === 'PROVIDER_CONNECT_FAILED' || code === 'PROVIDER_DEADLINE_EXPIRED') {
        const released = await this.budget.releaseConfirmedUnsent(reservation).catch(() => false);
        if (!released) {
          throw new ServiceUnavailableException({
            code: 'PROVIDER_ADMISSION_UNAVAILABLE',
            message: 'The matrix attempt could not be safely released.',
          });
        }
        throw error;
      }
      if (providerCallStarted) {
        await this.budget.markPossiblyBilled(reservation).catch(() => false);
      } else {
        await this.budget.releaseUnsent(reservation).catch(() => undefined);
      }
      throw error;
    } finally {
      if (admittedToRedis) {
        await this.cache.releaseAdmission(
          configuration.billingScopeId,
          'route-matrix',
          reservation.attemptId,
        ).catch(() => undefined);
      }
    }
  }

  private async findCached(
    applicationId: string,
    providerPartitionId: string,
    generation: Awaited<ReturnType<RouteMatrixResultStoreService['getCurrentGeneration']>>,
    fingerprint: string,
    cacheKey: string,
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
  ) {
    try {
      const value = await this.cache.get(`${cacheKey}:result`);
      if (value) {
        const cached = JSON.parse(value) as StoredRedisMatrix;
        if (this.isFresh(cached.response) && cached.sequence) {
          this.assertCachedResultWithinLimits(cached.response, request, configuration);
          return cached;
        }
      }
    } catch {
      // PostgreSQL can still provide a fresh exact result during a Redis outage.
    }
    const cached = await this.results.findFresh(
      applicationId,
      providerPartitionId,
      generation,
      fingerprint,
    );
    if (!cached) return null;
    this.assertCachedResultWithinLimits(cached.response, request, configuration);
    const ttlSeconds = this.remainingRedisLifetime(cached.response, request.trafficModel);
    if (ttlSeconds > 0) {
      await this.cache.publishDistributedResult(
        cacheKey,
        JSON.stringify(cached),
        cached.sequence,
        ttlSeconds,
      ).catch(() => false);
    }
    return cached;
  }

  private async waitForCachedResult(
    applicationId: string,
    providerPartitionId: string,
    generation: Awaited<ReturnType<RouteMatrixResultStoreService['getCurrentGeneration']>>,
    fingerprint: string,
    cacheKey: string,
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
  ) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 150 + attempt * 50));
      const result = await this.findCached(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
        request,
        configuration,
      );
      if (result) return result;
    }
    return null;
  }

  private normalizeRequest(body: CalculateRouteMatrixDto): MatrixProviderRequest {
    const mode = body.mode;
    const trafficModel = body.trafficModel ?? 'freeFlow';
    const avoid = [...(body.avoid ?? [])].sort() as MatrixAvoid[];
    if (trafficModel === 'approximated' && mode !== 'drive') {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_FEATURE_UNAVAILABLE',
        message: 'Approximated traffic is supported for drive mode only.',
      });
    }
    if (mode !== 'drive' && avoid.some((item) => item !== 'ferries')) {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_FEATURE_UNAVAILABLE',
        message: 'Walk and bicycle modes support ferry avoidance only.',
      });
    }
    return {
      sources: body.sources.map((point) => ({
        latitude: Object.is(point.latitude, -0) ? 0 : point.latitude,
        longitude: Object.is(point.longitude, -0) ? 0 : point.longitude,
      })),
      targets: body.targets.map((point) => ({
        latitude: Object.is(point.latitude, -0) ? 0 : point.latitude,
        longitude: Object.is(point.longitude, -0) ? 0 : point.longitude,
      })),
      mode,
      trafficModel,
      avoid,
    };
  }

  private validateConfiguredLimits(
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
  ): number {
    const sourceCount = request.sources.length;
    const targetCount = request.targets.length;
    const pairCount = sourceCount * targetCount;
    if (
      sourceCount < 1 || targetCount < 1 ||
      sourceCount > MAX_MATRIX_SIDE || targetCount > MAX_MATRIX_SIDE ||
      pairCount > MAX_MATRIX_CELLS
    ) {
      throw new UnprocessableEntityException({
        code: 'MATRIX_LIMIT_EXCEEDED',
        message: 'The matrix exceeds the configured service dimension or pair limit.',
      });
    }
    const maximumDistanceMeters = configuration.maximumRouteDistanceMeters;
    for (const source of request.sources) {
      for (const target of request.targets) {
        if (this.distanceMeters(source, target) > maximumDistanceMeters) {
          throw new UnprocessableEntityException({
            code: 'MATRIX_LIMIT_EXCEEDED',
            message: 'At least one requested pair exceeds the configured distance limit.',
          });
        }
      }
    }
    const totalDistanceUpperBound = pairCount * maximumDistanceMeters;
    if (totalDistanceUpperBound > GEOAPIFY_MAX_TOTAL_DISTANCE_METERS) {
      throw new UnprocessableEntityException({
        code: 'MATRIX_LIMIT_EXCEEDED',
        message: 'The matrix may exceed Geoapify’s aggregate distance limit.',
      });
    }
    const baselineCredits = Math.max(sourceCount, targetCount) * Math.min(sourceCount, targetCount, 10);
    const distanceCreditsUpperBound = pairCount * Math.floor(maximumDistanceMeters / 500_000);
    const creditUpperBound = baselineCredits + request.avoid.length + distanceCreditsUpperBound;
    if (creditUpperBound > configuration.maximumCreditsPerRoute) {
      throw new UnprocessableEntityException({
        code: 'MATRIX_LIMIT_EXCEEDED',
        message: 'The matrix exceeds the configured per-request credit limit.',
      });
    }
    return creditUpperBound;
  }

  private assertProviderResultWithinLimits(
    data: MatrixResponse['data'],
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
    actualCredits: number,
    reservedCredits: number,
  ): void {
    const totalDistance = data.cells.flat().reduce((sum, cell) => {
      if (cell.distanceMeters !== null && cell.distanceMeters > configuration.maximumRouteDistanceMeters) {
        throw new UnprocessableEntityException({
          code: 'MATRIX_LIMIT_EXCEEDED',
          message: 'The provider returned a pair beyond the configured distance limit.',
        });
      }
      return sum + (cell.distanceMeters ?? 0);
    }, 0);
    if (totalDistance > GEOAPIFY_MAX_TOTAL_DISTANCE_METERS || actualCredits > reservedCredits) {
      throw new UnprocessableEntityException({
        code: 'MATRIX_LIMIT_EXCEEDED',
        message: 'The provider returned a matrix beyond the configured distance or credit limit.',
      });
    }
    if (data.sourceCount !== request.sources.length || data.targetCount !== request.targets.length) {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The provider returned a matrix with different dimensions.',
      });
    }
  }

  private assertCachedResultWithinLimits(
    response: MatrixResponse,
    request: MatrixProviderRequest,
    configuration: ProviderBudgetConfiguration,
  ): void {
    if (!this.isFresh(response) || response.meta.provider !== 'geoapify') {
      throw new ServiceUnavailableException({
        code: 'MATRIX_RESULT_INVALID',
        message: 'The cached matrix result is invalid or expired.',
      });
    }
    this.assertProviderResultWithinLimits(
      response.data,
      request,
      configuration,
      this.validateConfiguredLimits(request, configuration),
      configuration.maximumCreditsPerRoute,
    );
  }

  private responseWithFreshness(response: MatrixResponse, trafficModel: MatrixProviderRequest['trafficModel']): MatrixResponse {
    const lifetime = CACHE_LIFETIMES[trafficModel].databaseSeconds * 1000;
    const computedAt = Date.parse(response.meta.computedAt);
    const freshUntil = new Date(computedAt + lifetime).toISOString();
    return { ...response, meta: { ...response.meta, freshUntil } };
  }

  private remainingRedisLifetime(
    response: MatrixResponse,
    trafficModel: MatrixProviderRequest['trafficModel'],
  ): number {
    if (!response.meta.freshUntil) return 0;
    const redisDeadline = Date.parse(response.meta.computedAt) +
      CACHE_LIFETIMES[trafficModel].redisSeconds * 1000;
    const remainingSeconds = Math.floor((redisDeadline - Date.now()) / 1000);
    const databaseRemainingSeconds = Math.floor(
      (Date.parse(response.meta.freshUntil) - Date.now()) / 1000,
    );
    return Math.max(0, Math.min(remainingSeconds, databaseRemainingSeconds));
  }

  private isFresh(response: MatrixResponse | undefined): response is MatrixResponse {
    return Boolean(
      response?.meta?.freshUntil &&
      Number.isFinite(Date.parse(response.meta.freshUntil)) &&
      Date.parse(response.meta.freshUntil) > Date.now(),
    );
  }

  private cacheKey(
    applicationId: string,
    providerPartitionId: string,
    policyGeneration: number,
    applicationGeneration: number,
    fingerprint: string,
  ): string {
    const namespace = (this.config.get<string>('NODE_ENV', 'production') ?? 'production')
      .replace(/[^a-z0-9_-]/gi, '_');
    return [
      'geo:route', namespace, ROUTE_MATRIX_CONTRACT_VERSION, applicationId,
      'route-matrix', providerPartitionId, policyGeneration, applicationGeneration, fingerprint,
    ].join(':');
  }

  private distanceMeters(first: MatrixProviderRequest['sources'][number], second: MatrixProviderRequest['targets'][number]): number {
    const radians = (degrees: number) => degrees * Math.PI / 180;
    const latitudeDifference = radians(second.latitude - first.latitude);
    const longitudeDifference = radians(second.longitude - first.longitude);
    const a = Math.sin(latitudeDifference / 2) ** 2 +
      Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDifference / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  private assertProvider(requestedProvider?: string): void {
    const provider = requestedProvider?.trim().toLowerCase();
    if (!provider || provider === 'geoapify') return;
    if (!['google-maps', 'google-map', 'here', 'mapbox', 'osrm', 'valhalla', 'self-hosted'].includes(provider)) {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested provider selector is not recognized.',
      });
    }
    throw new UnprocessableEntityException({
      code: 'PROVIDER_FEATURE_UNAVAILABLE',
      message: 'The requested provider is not enabled for Route Matrix.',
    });
  }

  private exceptionCode(error: unknown): unknown {
    if (!(error instanceof HttpException)) return undefined;
    const response = error.getResponse();
    return typeof response === 'object' && response !== null && 'code' in response
      ? response.code
      : undefined;
  }
}
