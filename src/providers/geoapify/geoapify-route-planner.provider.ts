import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  PlannerCoordinate,
  PlannerProvider,
  PlannerProviderAction,
  PlannerProviderConnection,
  PlannerProviderResult,
  PlannerScenario,
} from '../../modules/route-planner/route-planner.types';

const GEOAPIFY_PLANNER_URL = 'https://api.geoapify.com/v1/routeplanner';
const MAX_UPSTREAM_RESPONSE_BYTES = 1_500_000;

interface UnknownRecord {
  [key: string]: unknown;
}

@Injectable()
export class GeoapifyRoutePlannerProvider implements PlannerProvider {
  readonly name = 'geoapify' as const;

  async optimizePlan(
    request: PlannerScenario,
    connection: PlannerProviderConnection,
  ): Promise<PlannerProviderResult> {
    if (!connection.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The configured Geoapify credential is unavailable.',
      });
    }

    const startEpoch = Date.parse(request.planStartAt);
    const relativeWindows = (windows: PlannerScenario['agents'][number]['availabilityWindows']) =>
      windows.map((window) => [
        Math.round((Date.parse(window.startAt) - startEpoch) / 1000),
        Math.round((Date.parse(window.endAt) - startEpoch) / 1000),
      ]);
    const coordinate = (point: PlannerCoordinate) => [point.longitude, point.latitude];
    const body = {
      mode: request.mode,
      type: 'balanced',
      traffic: request.trafficModel === 'approximated' ? 'approximated' : 'free_flow',
      units: 'metric',
      avoid: request.avoid.length ? request.avoid.map((type) => ({ type })) : undefined,
      agents: request.agents.map((agent) => ({
        id: agent.id,
        start_location: coordinate(agent.start),
        ...(agent.end ? { end_location: coordinate(agent.end) } : {}),
        time_windows: relativeWindows(agent.availabilityWindows),
        ...(agent.skills.length ? { capabilities: agent.skills } : {}),
      })),
      jobs: request.jobs.length ? request.jobs.map((job) => ({
        id: job.id,
        location: coordinate(job.point.location),
        duration: job.point.serviceSeconds,
        priority: job.priority,
        requirements: job.requirements.length ? job.requirements : undefined,
        ...(job.point.timeWindows.length
          ? { time_windows: relativeWindows(job.point.timeWindows) }
          : {}),
      })) : undefined,
      shipments: request.shipments.length ? request.shipments.map((shipment) => ({
        id: shipment.id,
        pickup: {
          location: coordinate(shipment.pickup.location),
          duration: shipment.pickup.serviceSeconds,
          ...(shipment.pickup.timeWindows.length
            ? { time_windows: relativeWindows(shipment.pickup.timeWindows) }
            : {}),
        },
        delivery: {
          location: coordinate(shipment.dropoff.location),
          duration: shipment.dropoff.serviceSeconds,
          ...(shipment.dropoff.timeWindows.length
            ? { time_windows: relativeWindows(shipment.dropoff.timeWindows) }
            : {}),
        },
        priority: shipment.priority,
        requirements: shipment.requirements.length ? shipment.requirements : undefined,
      })) : undefined,
    };
    const serializedBody = JSON.stringify(body);
    if (serializedBody.length > 60_000) {
      throw new UnprocessableEntityException({
        code: 'PLANNER_REQUEST_TOO_LARGE',
        message: 'The route plan request exceeds the supported size.',
      });
    }

    const url = new URL(GEOAPIFY_PLANNER_URL);
    url.searchParams.set('apiKey', connection.apiKey);
    const remainingMilliseconds = connection.deadlineEpochMs - Date.now();
    if (remainingMilliseconds <= 0) {
      throw new GatewayTimeoutException({
        code: 'PROVIDER_DEADLINE_EXPIRED',
        message: 'The planner request deadline expired before provider dispatch.',
      });
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: serializedBody,
        signal: AbortSignal.timeout(Math.min(25_000, Math.max(1, Math.floor(remainingMilliseconds)))),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new GatewayTimeoutException({
          code: 'PROVIDER_TIMEOUT',
          message: 'Geoapify exceeded the route plan response deadline.',
        });
      }
      const causeCode = (error as { cause?: { code?: unknown } }).cause?.code;
      if (causeCode === 'ECONNREFUSED' || causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_CONNECT_FAILED',
          message: 'The Geoapify connection could not be established.',
        });
      }
      throw new ServiceUnavailableException({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'Geoapify is temporarily unavailable.',
      });
    }

    if (
      response.redirected ||
      (response.status >= 300 && response.status < 400) ||
      response.headers.has('location')
    ) {
      throw this.invalidResponse();
    }
    if (!response.ok) {
      const message = await this.readProviderError(response);
      this.throwProviderError(response.status, message, response.headers.get('retry-after'));
    }

    const bytes = await this.readBoundedBody(response);
    let payload: unknown;
    try {
      payload = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw this.invalidResponse();
    }
    return this.normalizeResponse(payload, request);
  }

  private normalizeResponse(
    payload: unknown,
    request: PlannerScenario,
  ): PlannerProviderResult {
    const document = this.record(payload);
    if (document?.type !== 'FeatureCollection' || !Array.isArray(document.features)) {
      throw this.invalidResponse();
    }
    const properties = this.record(document.properties);
    const issues = this.record(properties?.issues);
    if (!properties || document.features.length > request.agents.length) {
      throw this.invalidResponse();
    }
    const agentPlans = document.features.map((value) => {
      const feature = this.record(value);
      const featureProperties = this.record(feature?.properties);
      const agentIndex = featureProperties?.agent_index;
      if (
        !featureProperties ||
        !Number.isInteger(agentIndex) ||
        (agentIndex as number) < 0 ||
        (agentIndex as number) >= request.agents.length
      ) {
        throw this.invalidResponse();
      }
      const waypoints = featureProperties.waypoints;
      const rawActions = featureProperties.actions;
      if (!Array.isArray(waypoints) || !Array.isArray(rawActions)) {
        throw this.invalidResponse();
      }
      const actions: PlannerProviderAction[] = rawActions.map((rawAction, index): PlannerProviderAction => {
        const action = this.record(rawAction);
        const kind = action?.type;
        const actionKind = kind as PlannerProviderAction['kind'];
        const serviceStartSeconds = this.nonnegativeNumber(action?.start_time);
        const serviceSeconds = this.nonnegativeNumber(action?.duration);
        const waypointIndex = action?.waypoint_index;
        if (
          !action ||
          !['start', 'end', 'job', 'pickup', 'delivery'].includes(String(kind)) ||
          serviceStartSeconds === undefined ||
          serviceSeconds === undefined ||
          typeof kind !== 'string'
        ) throw this.invalidResponse();

        // An open route can end with a time marker at the last stop.
        if (actionKind === 'end' && waypointIndex === undefined &&
            index === rawActions.length - 1 && !request.agents[agentIndex as number].end) {
          return { kind: 'end', arrivalSeconds: serviceStartSeconds, serviceStartSeconds, serviceSeconds };
        }
        if (
          !Number.isInteger(waypointIndex) ||
          (waypointIndex as number) < 0 ||
          (waypointIndex as number) >= waypoints.length
        ) {
          throw this.invalidResponse();
        }

        const waypoint = this.record(waypoints[waypointIndex as number]);
        const waypointStart = waypoint?.start_time === undefined
          ? serviceStartSeconds
          : this.nonnegativeNumber(waypoint.start_time);
        const rawOriginalLocation = waypoint?.original_location;
        const originalLocation = rawOriginalLocation === undefined
          ? undefined
          : this.coordinate(rawOriginalLocation);
        const rawLocation = waypoint?.location;
        const location = rawLocation === undefined ? undefined : this.coordinate(rawLocation);
        if (
          waypointStart === undefined ||
          (rawLocation !== undefined && !location) ||
          (rawOriginalLocation !== undefined && !originalLocation)
        ) {
          throw this.invalidResponse();
        }

        if (actionKind === 'job') {
          const jobIndex = action.job_index;
          if (
            !Number.isInteger(jobIndex) ||
            (jobIndex as number) < 0 ||
            (jobIndex as number) >= request.jobs.length ||
            (action.job_id !== undefined && action.job_id !== request.jobs[jobIndex as number].id)
          ) {
            throw this.invalidResponse();
          }
          return {
            kind: actionKind,
            jobIndex: jobIndex as number,
            waypointIndex: waypointIndex as number,
            arrivalSeconds: waypointStart,
            serviceStartSeconds,
            serviceSeconds,
            ...(originalLocation ? { originalLocation } : {}),
            ...(location ? { location } : {}),
          };
        }
        if (actionKind === 'pickup' || actionKind === 'delivery') {
          const shipmentIndex = action.shipment_index;
          const shipmentId = action.shipment_id ?? action.shopment_id;
          if (
            !Number.isInteger(shipmentIndex) ||
            (shipmentIndex as number) < 0 ||
            (shipmentIndex as number) >= request.shipments.length ||
            (shipmentId !== undefined && shipmentId !== request.shipments[shipmentIndex as number].id)
          ) {
            throw this.invalidResponse();
          }
          return {
            kind: actionKind,
            shipmentIndex: shipmentIndex as number,
            waypointIndex: waypointIndex as number,
            arrivalSeconds: waypointStart,
            serviceStartSeconds,
            serviceSeconds,
            ...(originalLocation ? { originalLocation } : {}),
            ...(location ? { location } : {}),
          };
        }
        return {
          kind: actionKind,
          waypointIndex: waypointIndex as number,
          arrivalSeconds: waypointStart,
          serviceStartSeconds,
          serviceSeconds,
          ...(originalLocation ? { originalLocation } : {}),
          ...(location ? { location } : {}),
        };
      });

      const distanceMeters = this.nonnegativeNumber(featureProperties.distance);
      if (distanceMeters === undefined) throw this.invalidResponse();

      // Geoapify can include service and waiting in the route-level time.
      const start = this.nonnegativeNumber(featureProperties.start_time)
        ?? actions[0]?.arrivalSeconds ?? 0;
      const lastDeparture = actions.reduce(
        (latest, action) => Math.max(latest, action.serviceStartSeconds + action.serviceSeconds),
        start,
      );
      const end = this.nonnegativeNumber(featureProperties.end_time);
      const elapsedSeconds = end === undefined
        ? this.nonnegativeNumber(featureProperties.total_time) ?? lastDeparture - start
        : end - start;
      const legs = featureProperties.legs;
      let travelSeconds = 0;
      if (legs !== undefined && !Array.isArray(legs)) throw this.invalidResponse();
      if (legs?.length) {
        for (const leg of legs) {
          const seconds = this.nonnegativeNumber(this.record(leg)?.time);
          if (seconds === undefined) throw this.invalidResponse();
          travelSeconds += seconds;
        }
      } else {
        // For plans without legs, count only gaps between departure and arrival.
        let departure = start;
        for (const action of actions) {
          if (action.serviceStartSeconds < departure) throw this.invalidResponse();
          travelSeconds += Math.max(0, action.arrivalSeconds - departure);
          departure = action.serviceStartSeconds + action.serviceSeconds;
        }
      }
      if (elapsedSeconds < travelSeconds || elapsedSeconds < lastDeparture - start) {
        throw this.invalidResponse();
      }
      return {
        agentIndex: agentIndex as number,
        distanceMeters,
        travelSeconds,
        elapsedSeconds,
        actions,
      };
    });

    const jobIndexes = this.issueIndexes(
      issues?.unassigned_jobs ?? issues?.unassignedJobs,
      request.jobs.length,
    );
    const shipmentIndexes = this.issueIndexes(
      issues?.unassigned_shipments ?? issues?.unassignedShipments,
      request.shipments.length,
    );
    const agentIndexes = this.issueIndexes(
      issues?.unassigned_agents ?? issues?.unassignedAgents,
      request.agents.length,
    );
    if (
      new Set(agentPlans.map((plan) => plan.agentIndex)).size !== agentPlans.length
    ) {
      throw this.invalidResponse();
    }
    return {
      agentPlans,
      unassignedJobIndexes: jobIndexes,
      unassignedShipmentIndexes: shipmentIndexes,
      unusedAgentIndexes: agentIndexes,
    };
  }

  private issueIndexes(value: unknown, maximum: number): number[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw this.invalidResponse();
    const indexes = value.map((item) => {
      if (!Number.isInteger(item) || (item as number) < 0 || (item as number) >= maximum) {
        throw this.invalidResponse();
      }
      return item as number;
    });
    if (new Set(indexes).size !== indexes.length) throw this.invalidResponse();
    return indexes;
  }

  private coordinate(value: unknown): PlannerCoordinate | undefined {
    if (!Array.isArray(value) || value.length !== 2) return undefined;
    const [longitude, latitude] = value;
    if (
      typeof longitude !== 'number' ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180 ||
      typeof latitude !== 'number' ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90
    ) {
      return undefined;
    }
    return { latitude, longitude };
  }

  private async readProviderError(response: Response): Promise<string> {
    try {
      const bytes = await this.readBoundedBody(response, 16_384);
      const parsed = this.record(JSON.parse(bytes.toString('utf8')));
      const message = parsed?.message ?? parsed?.error;
      return typeof message === 'string' ? message.slice(0, 500) : '';
    } catch {
      return '';
    }
  }

  private throwProviderError(
    status: number,
    message: string,
    retryAfterHeader: string | null,
  ): never {
    if (status === 401 || status === 403) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_INVALID',
        message: 'Geoapify rejected its configured credential.',
      });
    }
    if (status === 429) {
      const retryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader)
        ? Number(retryAfterHeader)
        : undefined;
      throw new HttpException({
        code: 'PROVIDER_RATE_LIMITED',
        message: 'Geoapify rate limited the route plan request.',
        ...(retryAfter && retryAfter <= 86_400 ? { retryAfterSeconds: retryAfter } : {}),
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (status === 400 || status === 422) {
      // Only expose recognized field names. Provider messages may echo request data.
      const field = /^"(agents|jobs|shipments|avoid|mode|traffic|type|units)(?:\[\d+\]|\.[a-z_]+)*"/i.exec(message)?.[1];
      const minimum = /must contain at least 1 items?/i.test(message);
      throw new UnprocessableEntityException({
        code: 'PLANNER_LIMIT_EXCEEDED',
        message: field
          ? 'Geoapify rejected the planner field "' + field + '".' +
            (minimum ? ' It requires at least one item.' : '')
          : 'Geoapify rejected the route plan request (HTTP ' + status + ').',
      });
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Geoapify is temporarily unavailable.',
    });
  }

  private async readBoundedBody(
    response: Response,
    maximumBytes = MAX_UPSTREAM_RESPONSE_BYTES,
  ): Promise<Buffer> {
    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (contentLength > maximumBytes || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw this.invalidResponse();
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    while (true) {
      try {
        const { done, value } = await reader.read();
        if (done) break;
        bytesRead += value.byteLength;
        if (bytesRead > maximumBytes) {
          await reader.cancel().catch(() => undefined);
          throw this.invalidResponse();
        }
        chunks.push(value);
      } catch (error) {
        if (error instanceof HttpException) throw error;
        if (['TimeoutError', 'AbortError'].includes((error as { name?: string }).name ?? '')) {
          throw new GatewayTimeoutException({
            code: 'PROVIDER_TIMEOUT',
            message: 'Geoapify exceeded the route plan response deadline.',
          });
        }
        throw new ServiceUnavailableException({
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Geoapify is temporarily unavailable.',
        });
      }
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), bytesRead);
  }

  private record(value: unknown): UnknownRecord | undefined {
    return typeof value === 'object' && value !== null
      ? value as UnknownRecord
      : undefined;
  }

  private nonnegativeNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : undefined;
  }

  private invalidResponse(): BadGatewayException {
    return new BadGatewayException({
      code: 'PROVIDER_INVALID_RESPONSE',
      message: 'Geoapify returned an incomplete or invalid route plan.',
    });
  }
}
