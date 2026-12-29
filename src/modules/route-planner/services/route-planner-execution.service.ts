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
import { GeoapifyRoutePlannerProvider } from '../../../providers/geoapify/geoapify-route-planner.provider';
import { ProviderBudgetService } from '../../routing/services/provider-budget.service';
import type { ProviderBudgetConfiguration } from '../../routing/services/provider-budget.service';
import { RoutingCircuitBreaker } from '../../routing/services/routing-circuit-breaker.service';
import { OptimizeRoutePlanDto } from '../dto/optimize-route-plan.dto';
import type {
  PlannerAction,
  PlannerAgent,
  PlannerCoordinate,
  PlannerPoint,
  PlannerProviderResult,
  PlannerScenario,
  RoutePlannerResponse,
} from '../route-planner.types';
import { ROUTE_PLANNER_CONTRACT_VERSION } from '../route-planner.types';
import { RoutePlannerResultStoreService } from './route-planner-result-store.service';
import type { PlannerCacheGeneration } from './route-planner-result-store.service';

const PROVIDER_DEADLINE_MILLISECONDS = 25_000;
const REDIS_CACHE_SECONDS = 30;
const DATABASE_CACHE_SECONDS = 120;

interface StoredRedisPlan {
  response: RoutePlannerResponse;
  sequence: string;
}

interface ExecutedPlan {
  response: RoutePlannerResponse;
  sequence: string;
}

interface PlannerCachePolicy {
  mode: 'redis' | 'redis-postgres';
}

interface TaskAssignment {
  agentIndex: number;
  actionIndex: number;
}

const LOCAL_PLANNER_IN_FLIGHT = new Map<string, Promise<RoutePlannerResponse>>();

@Injectable()
export class RoutePlannerExecutionService {
  private readonly logger = new Logger(RoutePlannerExecutionService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly provider: GeoapifyRoutePlannerProvider,
    private readonly results: RoutePlannerResultStoreService,
    private readonly cache: RoutingCacheService,
    private readonly budget: ProviderBudgetService,
    private readonly circuit: RoutingCircuitBreaker,
  ) {}

  async optimize(
    applicationId: string,
    body: OptimizeRoutePlanDto,
    requestedProvider?: string,
  ): Promise<RoutePlannerResponse> {
    if (this.config.get<string>('ROUTING_ENABLED', 'false') !== 'true') {
      throw new ServiceUnavailableException({
        code: 'ROUTE_PLANNER_DISABLED',
        message: 'The Route Planner operation is not enabled for this deployment.',
      });
    }
    this.assertProvider(requestedProvider);
    const request = this.normalizeScenario(body);
    const configuration = this.budget.getConfiguration();
    const minimumCredits = this.minimumCredits(request);
    const conservativeCreditBound = minimumCredits +
      Math.floor(configuration.maximumRouteDistanceMeters / 500_000);
    if (conservativeCreditBound > configuration.maximumCreditsPerRoute) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_CREDIT_LIMIT_EXCEEDED',
        message: 'The route plan exceeds the configured per-request provider credit ceiling.',
      });
    }

    const cachePolicy = body.cacheMode === 'no-store' ? null : this.getCachePolicy();
    if (!cachePolicy) {
      return (await this.executeProvider(applicationId, request, configuration, minimumCredits)).response;
    }

    const generation = await this.results.getCurrentGeneration(applicationId);
    const providerPartitionId = [
      configuration.connectionId,
      configuration.billingScopeId,
      configuration.profileRevision,
      String(ROUTE_PLANNER_CONTRACT_VERSION),
    ].join(':');
    const fingerprint = createHmac('sha256', generation.fingerprintSecret)
      .update(JSON.stringify({
        contractVersion: ROUTE_PLANNER_CONTRACT_VERSION,
        applicationId,
        providerPartitionId,
        operation: 'route-planner',
        request,
      }))
      .digest('hex');
    const cacheKey = this.cacheKey(
      applicationId,
      providerPartitionId,
      generation,
      fingerprint,
    );

    const cached = await this.findCached(
      applicationId,
      providerPartitionId,
      generation,
      fingerprint,
      cacheKey,
    );
    if (cached) return cached.response;

    const current = LOCAL_PLANNER_IN_FLIGHT.get(cacheKey);
    if (current) return current;
    const operation = this.acquireLeaseAndOptimize(
      applicationId,
      request,
      configuration,
      minimumCredits,
      generation,
      providerPartitionId,
      fingerprint,
      cacheKey,
      cachePolicy,
    );
    LOCAL_PLANNER_IN_FLIGHT.set(cacheKey, operation);
    try {
      return await operation;
    } finally {
      if (LOCAL_PLANNER_IN_FLIGHT.get(cacheKey) === operation) {
        LOCAL_PLANNER_IN_FLIGHT.delete(cacheKey);
      }
    }
  }

  async invalidateApplicationCache(applicationId: string): Promise<number> {
    const generation = await this.results.invalidateApplication(applicationId);
    const namespace = (this.config.get<string>('NODE_ENV', 'production') ?? 'production')
      .replace(/[^a-z0-9_-]/gi, '_');
    await this.cache.purgeApplicationResults(namespace, applicationId, 'route-planner');
    return generation;
  }

  private async acquireLeaseAndOptimize(
    applicationId: string,
    request: PlannerScenario,
    configuration: ProviderBudgetConfiguration,
    minimumCredits: number,
    generation: PlannerCacheGeneration,
    providerPartitionId: string,
    fingerprint: string,
    cacheKey: string,
    cachePolicy: PlannerCachePolicy,
  ): Promise<RoutePlannerResponse> {
    const leaseToken = randomUUID();
    let acquired: boolean;
    try {
      acquired = await this.cache.acquireDistributedResultLease(cacheKey, leaseToken, 35);
    } catch {
      throw new ServiceUnavailableException({
        code: 'PLANNER_CACHE_UNAVAILABLE',
        message: 'Shared route planner cache coordination is unavailable.',
      });
    }
    if (!acquired) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 150 + attempt * 50));
        const cached = await this.findCached(
          applicationId,
          providerPartitionId,
          generation,
          fingerprint,
          cacheKey,
        );
        if (cached) return cached.response;
      }
      throw new ServiceUnavailableException({
        code: 'COMPUTE_IN_PROGRESS',
        message: 'A matching route plan is already being calculated. Retry shortly.',
      });
    }

    try {
      const secondCheck = await this.findCached(
        applicationId,
        providerPartitionId,
        generation,
        fingerprint,
        cacheKey,
      );
      if (secondCheck) return secondCheck.response;

      const executed = await this.executeProvider(
        applicationId,
        request,
        configuration,
        minimumCredits,
      );
      const storedResponse = this.responseWithFreshness(executed.response, request, cachePolicy);
      if (!storedResponse.meta.freshUntil) return executed.response;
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
        this.logger.warn('Planner result persistence failed after a metered calculation.');
        return executed.response;
      }
      const ttlSeconds = this.remainingRedisLifetime(storedResponse);
      if (ttlSeconds > 0) {
        await this.cache.publishDistributedResult(
          cacheKey,
          JSON.stringify({
            response: storedResponse,
            sequence: executed.sequence,
          } satisfies StoredRedisPlan),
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
    request: PlannerScenario,
    configuration: ProviderBudgetConfiguration,
    minimumCredits: number,
  ): Promise<ExecutedPlan> {
    if (!configuration.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The Geoapify provider credential is not configured.',
      });
    }
    const reservation = await this.budget.reserve(
      applicationId,
      configuration.maximumCreditsPerRoute,
      configuration,
      'route-planner',
    );
    let admittedToRedis = false;
    let providerCallStarted = false;
    let circuitProbe = false;
    const circuitIdentity = {
      billingScopeId: configuration.billingScopeId,
      connectionId: configuration.connectionId,
      operation: 'route-planner' as const,
    };
    const circuitToken = randomUUID();
    const deadlineEpochMs = Date.now() + PROVIDER_DEADLINE_MILLISECONDS;
    try {
      admittedToRedis = await this.cache.acquireDistributedAdmission(
        configuration.billingScopeId,
        applicationId,
        'route-planner',
        reservation.attemptId,
        configuration.requestsPerSecond,
        configuration.maximumInFlight,
        30_000,
        configuration.appRequestsPerSecond,
      );
      if (!admittedToRedis) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_ADMISSION_UNAVAILABLE',
          message: 'Shared route planner provider admission is unavailable.',
        });
      }
      circuitProbe = await this.circuit.assertClosed(circuitIdentity, circuitToken);
      await this.budget.markSent(reservation);
      providerCallStarted = true;
      const result = await this.provider.optimizePlan(request, {
        id: configuration.connectionId,
        billingScopeId: configuration.billingScopeId,
        apiKey: configuration.apiKey,
        profileRevision: configuration.profileRevision,
        deadlineEpochMs,
      });
      const actualCredits = minimumCredits + result.agentPlans.reduce(
        (sum, plan) => sum + Math.floor(plan.distanceMeters / 500_000),
        0,
      );
      await this.budget.settle(reservation, actualCredits);
      await this.circuit.recordSuccess(circuitIdentity, circuitToken).catch(() => {
        this.logger.warn('Planner provider circuit success could not be recorded.');
      });
      if (actualCredits > reservation.admittedCredits) {
        throw new UnprocessableEntityException({
          code: 'PLANNER_CREDIT_LIMIT_EXCEEDED',
          message: 'The provider result exceeded the configured per-request credit ceiling.',
        });
      }
      const totalDistanceMeters = result.agentPlans.reduce(
        (sum, plan) => sum + plan.distanceMeters,
        0,
      );
      if (totalDistanceMeters > configuration.maximumRouteDistanceMeters) {
        throw new UnprocessableEntityException({
          code: 'PLANNER_DISTANCE_LIMIT_EXCEEDED',
          message: 'The planned fleet distance exceeds the configured route distance limit.',
        });
      }
      return {
        sequence: reservation.sequence,
        response: this.normalizeProviderResult(request, result, configuration.profileRevision),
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
            message: 'The planner attempt could not be safely released.',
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
          'route-planner',
          reservation.attemptId,
        ).catch(() => undefined);
      }
    }
  }

  private normalizeProviderResult(
    request: PlannerScenario,
    result: PlannerProviderResult,
    profileRevision: string,
  ): RoutePlannerResponse {
    const taskAssignments = new Map<string, TaskAssignment>();
    const normalizedPlans: RoutePlannerResponse['data']['agentPlans'] = [];
    const unassignedJobs = new Set(result.unassignedJobIndexes);
    const unassignedShipments = new Set(result.unassignedShipmentIndexes);
    const unusedAgents = new Set(result.unusedAgentIndexes);
    if (
      new Set(result.agentPlans.map((plan) => plan.agentIndex)).size !== result.agentPlans.length ||
      [...unassignedJobs].some((index) => !request.jobs[index]) ||
      [...unassignedShipments].some((index) => !request.shipments[index]) ||
      [...unusedAgents].some((index) => !request.agents[index])
    ) {
      throw this.invalidProviderResult();
    }

    for (const plan of result.agentPlans) {
      const agent = request.agents[plan.agentIndex];
      if (
        !agent ||
        !Number.isFinite(plan.distanceMeters) ||
        plan.distanceMeters < 0 ||
        !Number.isFinite(plan.travelSeconds) ||
        plan.travelSeconds < 0 ||
        !Number.isFinite(plan.elapsedSeconds) ||
        plan.elapsedSeconds < plan.travelSeconds
      ) {
        throw this.invalidProviderResult();
      }
      const normalizedActions: PlannerAction[] = plan.actions.map((action, actionIndex) => {
        if (
          !Number.isFinite(action.arrivalSeconds) ||
          !Number.isFinite(action.serviceStartSeconds) ||
          !Number.isFinite(action.serviceSeconds) ||
          action.arrivalSeconds < 0 ||
          action.serviceStartSeconds < action.arrivalSeconds ||
          action.serviceSeconds < 0
        ) {
          throw this.invalidProviderResult();
        }

        let taskId: string | undefined;
        let point: PlannerPoint | undefined;
        let requiredSkills: string[] = [];
        let assignmentKey: string | undefined;
        if (action.kind === 'job') {
          const index = action.jobIndex;
          const job = index === undefined ? undefined : request.jobs[index];
          if (!job || unassignedJobs.has(index!)) throw this.invalidProviderResult();
          taskId = job.id;
          point = job.point;
          requiredSkills = job.requirements;
          assignmentKey = 'job:' + index;
        } else if (action.kind === 'pickup' || action.kind === 'delivery') {
          const index = action.shipmentIndex;
          const shipment = index === undefined ? undefined : request.shipments[index];
          if (!shipment || unassignedShipments.has(index!)) throw this.invalidProviderResult();
          taskId = shipment.id;
          point = action.kind === 'pickup' ? shipment.pickup : shipment.dropoff;
          requiredSkills = shipment.requirements;
          assignmentKey = 'shipment:' + index + ':' + action.kind;
        } else if (action.kind !== 'start' && action.kind !== 'end') {
          throw this.invalidProviderResult();
        }

        const actionEnd = action.serviceStartSeconds + action.serviceSeconds;
        if (actionEnd > this.horizonSeconds(request) + 1) throw this.invalidProviderResult();
        if (point) {
          if (Math.abs(action.serviceSeconds - point.serviceSeconds) > 1) {
            throw this.invalidProviderResult();
          }
          const skills = new Set(agent.skills);
          if (requiredSkills.some((skill) => !skills.has(skill))) {
            throw this.invalidProviderResult();
          }
          this.assertWithinPointWindow(action.arrivalSeconds, point.timeWindows, request);
        }
        this.assertWithinAgentAvailability(
          action.arrivalSeconds,
          action.serviceStartSeconds,
          actionEnd,
          agent.availabilityWindows,
          request,
        );
        if (assignmentKey) {
          if (taskAssignments.has(assignmentKey)) throw this.invalidProviderResult();
          taskAssignments.set(assignmentKey, {
            agentIndex: plan.agentIndex,
            actionIndex,
          });
        }

        const requestedLocation = point?.location ??
          (action.kind === 'start' ? agent.start : action.kind === 'end' ? agent.end : undefined);
        const reportedLocation = action.location;
        if (
          requestedLocation &&
          action.originalLocation &&
          this.distanceMeters(requestedLocation, action.originalLocation) > 1
        ) {
          throw this.invalidProviderResult();
        }
        return {
          kind: action.kind,
          ...(taskId ? { taskId } : {}),
          ...(requestedLocation ? { location: requestedLocation } : {}),
          ...(requestedLocation && reportedLocation &&
            this.distanceMeters(requestedLocation, reportedLocation) > 1
            ? { snappedLocation: reportedLocation }
            : {}),
          arrivalAt: this.atOffset(request, action.arrivalSeconds),
          serviceStartsAt: this.atOffset(request, action.serviceStartSeconds),
          departsAt: this.atOffset(request, actionEnd),
        };
      });
      normalizedPlans.push({
        agentId: agent.id,
        distanceMeters: Math.round(plan.distanceMeters),
        travelSeconds: Math.round(plan.travelSeconds),
        elapsedSeconds: Math.round(plan.elapsedSeconds),
        actions: normalizedActions,
      });
    }

    for (const index of unassignedJobs) {
      if (taskAssignments.has('job:' + index)) throw this.invalidProviderResult();
    }
    for (const index of unassignedShipments) {
      if (
        taskAssignments.has('shipment:' + index + ':pickup') ||
        taskAssignments.has('shipment:' + index + ':delivery')
      ) {
        throw this.invalidProviderResult();
      }
    }
    const unassignedTasks: RoutePlannerResponse['data']['unassignedTasks'] = [];
    request.jobs.forEach((job, index) => {
      const assigned = taskAssignments.has('job:' + index);
      const unassigned = unassignedJobs.has(index);
      if (assigned === unassigned) throw this.invalidProviderResult();
      if (unassigned) unassignedTasks.push({ taskId: job.id, type: 'job', reason: 'unassigned' });
    });
    request.shipments.forEach((shipment, index) => {
      const pickup = taskAssignments.get('shipment:' + index + ':pickup');
      const delivery = taskAssignments.get('shipment:' + index + ':delivery');
      const unassigned = unassignedShipments.has(index);
      if (unassigned) {
        if (pickup || delivery) throw this.invalidProviderResult();
        unassignedTasks.push({ taskId: shipment.id, type: 'shipment', reason: 'unassigned' });
      } else if (
        !pickup ||
        !delivery ||
        pickup.agentIndex !== delivery.agentIndex ||
        pickup.actionIndex >= delivery.actionIndex
      ) {
        throw this.invalidProviderResult();
      }
    });
    const assignedAgentIndexes = new Set(
      [...taskAssignments.values()].map((assignment) => assignment.agentIndex),
    );
    const unusedAgentIds = request.agents
      .map((agent, index) => ({ agent, index }))
      .filter(({ index }) => unusedAgents.has(index) || !assignedAgentIndexes.has(index))
      .map(({ agent, index }) => {
        if (unusedAgents.has(index) && assignedAgentIndexes.has(index)) {
          throw this.invalidProviderResult();
        }
        return agent.id;
      });
    const assignedTaskCount = request.jobs.length + request.shipments.length - unassignedTasks.length;
    const status = assignedTaskCount === 0
      ? 'unassigned'
      : unassignedTasks.length === 0
        ? 'complete'
        : 'partial';
    return {
      data: { status, agentPlans: normalizedPlans, unusedAgentIds, unassignedTasks },
      meta: {
        provider: 'geoapify',
        profileRevision,
        computedAt: new Date().toISOString(),
        freshUntil: null,
        attribution: '© Geoapify · © OpenStreetMap contributors',
      },
    };
  }

  private assertWithinPointWindow(
    arrivalSeconds: number,
    windows: PlannerPoint['timeWindows'],
    request: PlannerScenario,
  ): void {
    if (!windows.length) return;
    const arrival = Date.parse(request.planStartAt) + arrivalSeconds * 1000;
    if (!windows.some((window) => (
      arrival >= Date.parse(window.startAt) && arrival <= Date.parse(window.endAt)
    ))) {
      throw this.invalidProviderResult();
    }
  }

  private assertWithinAgentAvailability(
    arrivalSeconds: number,
    serviceStartSeconds: number,
    departureSeconds: number,
    windows: PlannerAgent['availabilityWindows'],
    request: PlannerScenario,
  ): void {
    const anchor = Date.parse(request.planStartAt);
    const arrival = anchor + arrivalSeconds * 1000;
    const serviceStart = anchor + serviceStartSeconds * 1000;
    const departure = anchor + departureSeconds * 1000;
    if (!windows.some((window) => (
      arrival >= Date.parse(window.startAt) &&
      serviceStart >= Date.parse(window.startAt) &&
      departure <= Date.parse(window.endAt)
    ))) {
      throw this.invalidProviderResult();
    }
  }

  private responseWithFreshness(
    response: RoutePlannerResponse,
    request: PlannerScenario,
    policy: PlannerCachePolicy,
  ): RoutePlannerResponse {
    const computedAt = Date.parse(response.meta.computedAt);
    const maximumLifetime = policy.mode === 'redis-postgres'
      ? DATABASE_CACHE_SECONDS
      : REDIS_CACHE_SECONDS;
    const boundaries = [request.planStartAt, request.planEndAt];
    for (const agent of request.agents) {
      for (const window of agent.availabilityWindows) boundaries.push(window.startAt, window.endAt);
    }
    for (const job of request.jobs) {
      for (const window of job.point.timeWindows) boundaries.push(window.startAt, window.endAt);
    }
    for (const shipment of request.shipments) {
      for (const point of [shipment.pickup, shipment.dropoff]) {
        for (const window of point.timeWindows) boundaries.push(window.startAt, window.endAt);
      }
    }
    const nextBoundary = boundaries
      .map((value) => Date.parse(value))
      .filter((value) => value > computedAt)
      .sort((left, right) => left - right)[0];
    const remainingSeconds = nextBoundary === undefined
      ? maximumLifetime
      : Math.floor((nextBoundary - computedAt) / 1000);
    const lifetimeSeconds = Math.min(maximumLifetime, remainingSeconds);
    if (lifetimeSeconds < 1) return response;
    return {
      ...response,
      meta: {
        ...response.meta,
        freshUntil: new Date(computedAt + lifetimeSeconds * 1000).toISOString(),
      },
    };
  }

  private remainingRedisLifetime(response: RoutePlannerResponse): number {
    const freshUntil = response.meta.freshUntil
      ? Date.parse(response.meta.freshUntil)
      : Number.NaN;
    if (!Number.isFinite(freshUntil)) return 0;
    return Math.max(
      0,
      Math.min(REDIS_CACHE_SECONDS, Math.floor((freshUntil - Date.now()) / 1000)),
    );
  }

  private async findCached(
    applicationId: string,
    providerPartitionId: string,
    generation: PlannerCacheGeneration,
    fingerprint: string,
    cacheKey: string,
  ) {
    try {
      const value = await this.cache.get(cacheKey + ':result');
      if (value) {
        const cached = JSON.parse(value) as StoredRedisPlan;
        if (this.isFresh(cached.response) && cached.sequence) return cached;
      }
    } catch {
      // PostgreSQL is an independent exact-match cache.
    }
    const cached = await this.results.findFresh(
      applicationId,
      providerPartitionId,
      generation,
      fingerprint,
    );
    if (!cached || !this.isFresh(cached.response)) return null;
    const ttlSeconds = this.remainingRedisLifetime(cached.response);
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

  private cacheKey(
    applicationId: string,
    providerPartitionId: string,
    generation: PlannerCacheGeneration,
    fingerprint: string,
  ): string {
    const namespace = (this.config.get<string>('NODE_ENV', 'production') ?? 'production')
      .replace(/[^a-z0-9_-]/gi, '_');
    return [
      'geo:route',
      namespace,
      ROUTE_PLANNER_CONTRACT_VERSION,
      applicationId,
      'route-planner',
      providerPartitionId,
      generation.policyGeneration,
      generation.applicationGeneration,
      fingerprint,
    ].join(':');
  }

  private getCachePolicy(): PlannerCachePolicy | null {
    const mode = this.config.get<string>('ROUTING_CACHE_POLICY', 'no-store');
    if (mode === 'no-store') return null;
    if (mode !== 'redis' && mode !== 'redis-postgres') {
      throw new ServiceUnavailableException({
        code: 'ROUTING_CACHE_POLICY_INVALID',
        message: 'The route planner result policy is not configured correctly.',
      });
    }
    const generation = Number(
      this.config.get<string>('ROUTING_CACHE_POLICY_GENERATION', '1'),
    );
    if (!Number.isSafeInteger(generation) || generation < 1) {
      throw new ServiceUnavailableException({
        code: 'ROUTING_CACHE_POLICY_INVALID',
        message: 'The route planner result policy is not configured correctly.',
      });
    }
    return { mode };
  }

  private normalizeScenario(body: OptimizeRoutePlanDto): PlannerScenario {
    const startEpoch = this.parseTimestamp(body.planStartAt);
    const endEpoch = this.parseTimestamp(body.planEndAt);
    if (
      endEpoch <= startEpoch ||
      endEpoch - startEpoch > 86_400_000 ||
      endEpoch <= Date.now()
    ) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_INVALID_HORIZON',
        message: 'The plan horizon must be positive, at most 24 hours, and not already ended.',
      });
    }
    const planStartAt = new Date(startEpoch).toISOString();
    const planEndAt = new Date(endEpoch).toISOString();
    const normalizeWindows = (
      values: Array<{ startAt: string; endAt: string }> | undefined,
      label: string,
      defaultToHorizon: boolean,
    ) => {
      if (!values) {
        return defaultToHorizon
          ? [{ startAt: planStartAt, endAt: planEndAt }]
          : [];
      }
      let previousEnd = Number.NEGATIVE_INFINITY;
      return values.map((window) => {
        const windowStart = this.parseTimestamp(window.startAt);
        const windowEnd = this.parseTimestamp(window.endAt);
        if (
          windowStart < startEpoch ||
          windowEnd > endEpoch ||
          windowEnd <= windowStart ||
          windowStart < previousEnd
        ) {
          throw new UnprocessableEntityException({
            code: 'PLANNER_INVALID_TIME_WINDOW',
            message: label + ' windows must be ordered, disjoint, and within the plan horizon.',
          });
        }
        previousEnd = windowEnd;
        return {
          startAt: new Date(windowStart).toISOString(),
          endAt: new Date(windowEnd).toISOString(),
        };
      });
    };
    const coordinate = (point: { latitude: number; longitude: number }): PlannerCoordinate => ({
      latitude: Object.is(point.latitude, -0) ? 0 : point.latitude,
      longitude: Object.is(point.longitude, -0) ? 0 : point.longitude,
    });
    const normalizePoint = (value: {
      location: { latitude: number; longitude: number };
      serviceSeconds?: number;
      timeWindows?: Array<{ startAt: string; endAt: string }>;
    }, label: string): PlannerPoint => ({
      location: coordinate(value.location),
      serviceSeconds: value.serviceSeconds ?? 0,
      timeWindows: normalizeWindows(value.timeWindows, label, false),
    });
    const agents: PlannerAgent[] = body.agents.map((agent) => ({
      id: agent.id,
      start: coordinate(agent.start),
      ...(agent.end ? { end: coordinate(agent.end) } : {}),
      availabilityWindows: normalizeWindows(agent.availabilityWindows, 'Agent availability', true),
      skills: [...(agent.skills ?? [])].sort(),
    }));
    const jobs = (body.jobs ?? []).map((job) => ({
      id: job.id,
      point: normalizePoint(job.point, 'Job'),
      requirements: [...(job.requirements ?? [])].sort(),
      priority: job.priority ?? 0,
    }));
    const shipments = (body.shipments ?? []).map((shipment) => ({
      id: shipment.id,
      pickup: normalizePoint(shipment.pickup, 'Shipment pickup'),
      dropoff: normalizePoint(shipment.dropoff, 'Shipment drop-off'),
      requirements: [...(shipment.requirements ?? [])].sort(),
      priority: shipment.priority ?? 0,
    }));
    if (jobs.length + shipments.length < 1 || jobs.length + shipments.length > 40) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_TASK_LIMIT_EXCEEDED',
        message: 'A route plan must contain between 1 and 40 jobs and shipments.',
      });
    }
    if (
      new Set(agents.map((agent) => agent.id)).size !== agents.length ||
      new Set([...jobs.map((job) => job.id), ...shipments.map((shipment) => shipment.id)]).size !==
        jobs.length + shipments.length
    ) {
      throw new BadRequestException({
        code: 'PLANNER_DUPLICATE_ID',
        message: 'Agent IDs must be unique and job and shipment IDs must be unique across both task lists.',
      });
    }
    const points = [
      ...agents.flatMap((agent) => [agent.start, ...(agent.end ? [agent.end] : [])]),
      ...jobs.map((job) => job.point.location),
      ...shipments.flatMap((shipment) => [shipment.pickup.location, shipment.dropoff.location]),
    ];
    if (points.length > 100) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_COORDINATE_LIMIT_EXCEEDED',
        message: 'A route plan may contain at most 100 submitted coordinate occurrences.',
      });
    }
    return {
      planStartAt,
      planEndAt,
      mode: body.mode,
      trafficModel: body.trafficModel ?? 'freeFlow',
      avoid: [...(body.avoid ?? [])].sort(),
      agents,
      jobs,
      shipments,
    };
  }

  private parseTimestamp(value: string): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    const parsed = Date.parse(value);
    const [year = Number.NaN, month = Number.NaN, day = Number.NaN,
      hour = Number.NaN, minute = Number.NaN, second = Number.NaN] =
      match?.slice(1).map(Number) ?? [];
    const calendar = new Date(0);
    if (match) {
      calendar.setUTCFullYear(year, month - 1, day);
      calendar.setUTCHours(hour, minute, second, 0);
    }
    const validCalendar = Boolean(
      match &&
      month >= 1 && month <= 12 &&
      day >= 1 && day <= 31 &&
      hour >= 0 && hour <= 23 &&
      minute >= 0 && minute <= 59 &&
      second >= 0 && second <= 59 &&
      calendar.getUTCFullYear() === year &&
      calendar.getUTCMonth() === month - 1 &&
      calendar.getUTCDate() === day &&
      calendar.getUTCHours() === hour &&
      calendar.getUTCMinutes() === minute &&
      calendar.getUTCSeconds() === second
    );
    if (!Number.isFinite(parsed) || !validCalendar) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_INVALID_TIMESTAMP',
        message: 'Plan timestamps must be valid RFC 3339 whole-second values with an explicit offset.',
      });
    }
    return parsed;
  }

  private minimumCredits(request: PlannerScenario): number {
    const points = [
      ...request.agents.flatMap((agent) => [agent.start, ...(agent.end ? [agent.end] : [])]),
      ...request.jobs.map((job) => job.point.location),
      ...request.shipments.flatMap((shipment) => [
        shipment.pickup.location,
        shipment.dropoff.location,
      ]),
    ];
    const unique = new Set(points.map((point) =>
      JSON.stringify([point.longitude, point.latitude]),
    ));
    return unique.size * Math.min(unique.size, 10) + request.avoid.length;
  }

  private isFresh(response: RoutePlannerResponse | undefined): response is RoutePlannerResponse {
    return Boolean(
      response?.meta?.freshUntil &&
      Number.isFinite(Date.parse(response.meta.freshUntil)) &&
      Date.parse(response.meta.freshUntil) > Date.now() &&
      response.meta.provider === 'geoapify' &&
      typeof response.meta.profileRevision === 'string' &&
      Number.isFinite(Date.parse(response.meta.computedAt)) &&
      ['complete', 'partial', 'unassigned'].includes(response.data?.status) &&
      Array.isArray(response.data?.agentPlans) &&
      response.data.agentPlans.every((plan) =>
        typeof plan.agentId === 'string' && Array.isArray(plan.actions),
      ) &&
      Array.isArray(response.data?.unusedAgentIds) &&
      Array.isArray(response.data?.unassignedTasks),
    );
  }

  private exceptionCode(error: unknown): unknown {
    if (!(error instanceof HttpException)) return undefined;
    const response = error.getResponse();
    return typeof response === 'object' && response !== null && 'code' in response
      ? response.code
      : undefined;
  }

  private invalidProviderResult(): HttpException {
    return new HttpException({
      code: 'PROVIDER_INVALID_RESPONSE',
      message: 'Geoapify returned an inconsistent route plan.',
    }, 502);
  }

  private assertProvider(requestedProvider?: string): void {
    const provider = requestedProvider?.trim().toLowerCase();
    if (!provider || provider === 'geoapify') return;
    if (!['google-maps', 'google-map', 'here', 'mapbox', 'osrm', 'valhalla', 'self-hosted'].includes(provider)) {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested planner provider selector is not recognized.',
      });
    }
    throw new UnprocessableEntityException({
      code: 'PROVIDER_FEATURE_UNAVAILABLE',
      message: 'The requested provider is not enabled for Route Planner.',
    });
  }

  private horizonSeconds(request: PlannerScenario): number {
    return (Date.parse(request.planEndAt) - Date.parse(request.planStartAt)) / 1000;
  }

  private atOffset(request: PlannerScenario, seconds: number): string {
    return new Date(Date.parse(request.planStartAt) + seconds * 1000).toISOString();
  }

  private distanceMeters(first: PlannerCoordinate, second: PlannerCoordinate): number {
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const latitudeDifference = radians(second.latitude - first.latitude);
    const longitudeDifference = radians(second.longitude - first.longitude);
    const a = Math.sin(latitudeDifference / 2) ** 2 +
      Math.cos(radians(first.latitude)) *
      Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDifference / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
  }
}

