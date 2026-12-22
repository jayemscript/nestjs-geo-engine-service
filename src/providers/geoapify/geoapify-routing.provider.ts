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
  RoutingData,
  RoutingLeg,
  RoutingProvider,
  RoutingProviderConnection,
  RoutingProviderCapabilities,
  RoutingProviderRequest,
  RoutingProviderResult,
  RoutingStep,
} from '../../modules/routing/routing.types';

const GEOAPIFY_ROUTING_URL = 'https://api.geoapify.com/v1/routing';
const MAX_UPSTREAM_RESPONSE_BYTES = 1_500_000;
const ROUTE_ATTRIBUTION = '© Geoapify · © OpenStreetMap contributors';

interface UnknownRecord {
  [key: string]: unknown;
}

@Injectable()
export class GeoapifyRoutingProvider implements RoutingProvider {
  readonly name = 'geoapify' as const;
  readonly capabilities: RoutingProviderCapabilities = {
    modes: ['drive', 'walk', 'bicycle'],
    trafficModels: ['freeFlow', 'approximated'],
    trafficModelsByMode: {
      drive: ['freeFlow', 'approximated'],
      walk: ['freeFlow'],
      bicycle: ['freeFlow'],
    },
    avoidByMode: {
      drive: ['tolls', 'highways', 'ferries'],
      walk: ['ferries'],
      bicycle: ['ferries'],
    },
    supportsSteps: true,
    maximumWaypoints: 25,
  };

  async calculateRoute(
    request: RoutingProviderRequest,
    connection: RoutingProviderConnection,
  ): Promise<RoutingProviderResult> {
    if (!connection.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The configured routing provider credential is unavailable.',
      });
    }

    const url = new URL(GEOAPIFY_ROUTING_URL);
    const waypoints = request.waypoints
      .map((point) => `${point.latitude},${point.longitude}`)
      .join('|');
    url.searchParams.set('apiKey', connection.apiKey);
    url.searchParams.set('mode', request.mode);
    url.searchParams.set('waypoints', waypoints);
    url.searchParams.set('format', 'geojson');
    url.searchParams.set('units', 'metric');
    url.searchParams.set('intermediate_waypoint_mode', 'stopover');
    if (request.trafficModel === 'approximated') {
      url.searchParams.set('traffic', 'approximated');
    }
    if (request.avoid.length) {
      url.searchParams.set('avoid', request.avoid.join('|'));
    }
    if (request.includeSteps) {
      url.searchParams.set('lang', request.language ?? 'en');
    }
    if (url.href.length > 7_500) {
      throw new UnprocessableEntityException({
        code: 'ROUTING_REQUEST_TOO_LARGE',
        message: 'The route request exceeds the supported provider request size.',
      });
    }

    const remainingMilliseconds = connection.deadlineEpochMs === undefined
      ? 10_000
      : connection.deadlineEpochMs - Date.now();
    if (remainingMilliseconds <= 0) {
      throw new GatewayTimeoutException({
        code: 'PROVIDER_DEADLINE_EXPIRED',
        message: 'The routing request deadline expired before provider dispatch.',
      });
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(Math.min(10_000, Math.max(1, Math.floor(remainingMilliseconds)))),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new GatewayTimeoutException({
          code: 'PROVIDER_TIMEOUT',
          message: 'The routing provider exceeded its response deadline.',
        });
      }
      const causeCode = (error as { cause?: { code?: unknown } }).cause?.code;
      if (
        causeCode === 'ECONNREFUSED' ||
        causeCode === 'ENOTFOUND' ||
        causeCode === 'EAI_AGAIN'
      ) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_CONNECT_FAILED',
          message: 'The routing provider connection could not be established.',
        });
      }
      throw new ServiceUnavailableException({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'The routing provider is temporarily unavailable.',
      });
    }

    if (
      response.redirected ||
      (response.status >= 300 && response.status < 400) ||
      response.headers.has('location')
    ) {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The routing provider returned an unsupported response.',
      });
    }
    if (!response.ok) {
      const providerError = await this.readProviderError(response);
      this.throwProviderError(
        response.status,
        providerError,
        response.headers.get('retry-after'),
      );
    }

    const bytes = await this.readBoundedBody(response, MAX_UPSTREAM_RESPONSE_BYTES);
    let payload: unknown;
    try {
      payload = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The routing provider returned invalid route data.',
      });
    }
    const data = this.normalizeResponse(payload, request, connection);
    return { data, distanceCredits: Math.floor(data.distanceMeters / 500_000) };
  }

  private normalizeResponse(
    payload: unknown,
    request: RoutingProviderRequest,
    connection: RoutingProviderConnection,
  ): RoutingData {
    const document = this.record(payload);
    const features = document?.features;
    const feature = Array.isArray(features) ? this.record(features[0]) : undefined;
    const geometry = this.record(feature?.geometry);
    const properties = this.record(feature?.properties);
    const coordinates = geometry?.coordinates;
    const sourceLegs = properties?.legs;
    const totalDistance = this.nonnegativeNumber(properties?.distance);
    const totalDuration = this.nonnegativeNumber(properties?.time);

    if (
      !Array.isArray(features) ||
      features.length !== 1 ||
      geometry?.type !== 'MultiLineString' ||
      !Array.isArray(coordinates) ||
      !Array.isArray(sourceLegs) ||
      sourceLegs.length !== request.waypoints.length - 1 ||
      coordinates.length !== sourceLegs.length ||
      totalDistance === undefined ||
      totalDuration === undefined
    ) {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The routing provider returned incomplete route data.',
      });
    }

    const lines = coordinates.map((line) => this.normalizeLine(line));
    const legs: RoutingLeg[] = sourceLegs.map((sourceLeg, index) =>
      this.normalizeLeg(sourceLeg, lines[index].length, index, request.includeSteps),
    );
    const waypoints = this.normalizeWaypoints(
      request.waypoints,
      lines,
    );
    const actualDistance = legs.reduce((sum, leg) => sum + leg.distanceMeters, 0);
    const actualDuration = legs.reduce((sum, leg) => sum + leg.durationSeconds, 0);
    if (
      Math.abs(actualDistance - totalDistance) > Math.max(1, totalDistance * 0.02) ||
      Math.abs(actualDuration - totalDuration) > Math.max(1, totalDuration * 0.02)
    ) {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The routing provider returned inconsistent leg totals.',
      });
    }

    return {
      distanceMeters: totalDistance,
      durationSeconds: totalDuration,
      geometry: { type: 'MultiLineString', coordinates: lines },
      waypoints,
      legs,
    };
  }

  private normalizeLine(value: unknown): [number, number][] {
    if (!Array.isArray(value) || value.length < 2) {
      return this.invalidResponse();
    }
    return value.map((position) => {
      if (
        !Array.isArray(position) ||
        position.length < 2 ||
        typeof position[0] !== 'number' ||
        typeof position[1] !== 'number' ||
        !Number.isFinite(position[0]) ||
        !Number.isFinite(position[1]) ||
        position[0] < -180 || position[0] > 180 ||
        position[1] < -90 || position[1] > 90
      ) {
        return this.invalidResponse();
      }
      return [position[0], position[1]];
    });
  }

  private normalizeLeg(
    value: unknown,
    geometrySize: number,
    geometryPartIndex: number,
    includeSteps: boolean,
  ): RoutingLeg {
    const leg = this.record(value);
    const distanceMeters = this.nonnegativeNumber(leg?.distance);
    const durationSeconds = this.nonnegativeNumber(leg?.time);
    const steps = leg?.steps;
    if (distanceMeters === undefined || durationSeconds === undefined) {
      return this.invalidResponse();
    }

    return {
      distanceMeters,
      durationSeconds,
      geometryPartIndex,
      ...(includeSteps ? {
        steps: Array.isArray(steps)
          ? steps.map((step) => this.normalizeStep(step, geometrySize))
          : [],
      } : {}),
    };
  }

  private normalizeStep(value: unknown, geometrySize: number): RoutingStep {
    const step = this.record(value);
    const instruction = this.record(step?.instruction);
    const fromIndex = step?.from_index;
    const toIndex = step?.to_index;
    const distanceMeters = this.nonnegativeNumber(step?.distance);
    const durationSeconds = this.nonnegativeNumber(step?.time);
    if (
      typeof instruction?.text !== 'string' ||
      !instruction.text.trim() ||
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      (fromIndex as number) < 0 ||
      (toIndex as number) < (fromIndex as number) ||
      (toIndex as number) >= geometrySize ||
      distanceMeters === undefined ||
      durationSeconds === undefined
    ) {
      return this.invalidResponse();
    }
    return {
      instruction: instruction.text.trim(),
      distanceMeters,
      durationSeconds,
      fromIndex: fromIndex as number,
      toIndex: toIndex as number,
    };
  }

  private normalizeWaypoints(
    requested: RoutingProviderRequest['waypoints'],
    lines: [number, number][][],
  ) {
    const endpoints = [lines[0][0]];
    for (let inputIndex = 1; inputIndex < requested.length - 1; inputIndex += 1) {
      const incoming = lines[inputIndex - 1][lines[inputIndex - 1].length - 1];
      const outgoing = lines[inputIndex][0];
      const requestedPosition: [number, number] = [
        requested[inputIndex].longitude,
        requested[inputIndex].latitude,
      ];
      endpoints.push(
        this.distanceBetween(requestedPosition, incoming) <=
          this.distanceBetween(requestedPosition, outgoing)
          ? incoming
          : outgoing,
      );
    }
    endpoints.push(lines[lines.length - 1][lines[lines.length - 1].length - 1]);

    return requested.map((requestedPoint, inputIndex) => {
      const [longitude, latitude] = endpoints[inputIndex];
      const distance = this.distanceBetween(
        [requestedPoint.longitude, requestedPoint.latitude],
        [longitude, latitude],
      );
      return {
        inputIndex,
        requested: requestedPoint,
        ...(distance > 0.5 ? { snapped: { latitude, longitude } } : {}),
      };
    });
  }

  private async readProviderError(response: Response): Promise<string> {
    try {
      const text = (await this.readBoundedBody(response, 16_384)).toString('utf8');
      const parsed = this.record(JSON.parse(text));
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
        message: 'The routing provider rejected its configured credential.',
      });
    }
    if (status === 429) {
      const retryAfterSeconds = this.parseRetryAfter(retryAfterHeader);
      if (retryAfterSeconds) {
        throw new HttpException(
          {
            code: 'PROVIDER_RATE_LIMITED',
            message: 'The routing provider daily request allowance is unavailable.',
            retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new ServiceUnavailableException({
        code: 'PROVIDER_RATE_LIMITED',
        message: 'The routing provider daily request allowance is unavailable.',
      });
    }
    if (
      status === 400 &&
      /no path could be found|no route|unreachable/i.test(message)
    ) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_NOT_FOUND',
        message: 'No drivable route connects the requested waypoints.',
      });
    }
    if (
      status === 400 &&
      /no suitable edges|could not find.*edge|waypoint.*network/i.test(message)
    ) {
      throw new UnprocessableEntityException({
        code: 'ROUTE_WAYPOINT_UNREACHABLE',
        message: 'A requested waypoint could not be connected to the route network.',
      });
    }
    if (status === 400) {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The routing provider rejected the translated route request.',
      });
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'The routing provider is temporarily unavailable.',
    });
  }

  private async readBoundedBody(
    response: Response,
    maximumBytes: number,
  ): Promise<Buffer> {
    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (contentLength > maximumBytes || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      return this.invalidResponse();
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
          return this.invalidResponse();
        }
        chunks.push(value);
      } catch (error) {
        if (['TimeoutError', 'AbortError'].includes((error as { name?: string }).name ?? '')) {
          throw new GatewayTimeoutException({
            code: 'PROVIDER_TIMEOUT',
            message: 'The routing provider exceeded its response deadline.',
          });
        }
        throw new ServiceUnavailableException({
          code: 'PROVIDER_UNAVAILABLE',
          message: 'The routing provider is temporarily unavailable.',
        });
      }
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), bytesRead);
  }

  private parseRetryAfter(value: string | null): number | null {
    if (!value) return null;
    const seconds = /^\d+$/.test(value)
      ? Number(value)
      : Math.ceil((Date.parse(value) - Date.now()) / 1000);
    return Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400
      ? seconds
      : null;
  }

  private record(value: unknown): UnknownRecord | undefined {
    return typeof value === 'object' && value !== null
      ? (value as UnknownRecord)
      : undefined;
  }

  private nonnegativeNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : undefined;
  }

  private distanceBetween(
    first: [number, number],
    second: [number, number],
  ): number {
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const [firstLongitude, firstLatitude] = first;
    const [secondLongitude, secondLatitude] = second;
    const latitudeDifference = radians(secondLatitude - firstLatitude);
    const longitudeDifference = radians(secondLongitude - firstLongitude);
    const a =
      Math.sin(latitudeDifference / 2) ** 2 +
      Math.cos(radians(firstLatitude)) *
      Math.cos(radians(secondLatitude)) *
      Math.sin(longitudeDifference / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  private invalidResponse(): never {
    throw new BadGatewayException({
      code: 'PROVIDER_INVALID_RESPONSE',
      message: 'The routing provider returned invalid route data.',
    });
  }

}
