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
  GeoapifyMatrixConnection,
  MatrixAxisPoint,
  MatrixCell,
  MatrixCoordinate,
  MatrixProvider,
  MatrixProviderRequest,
  MatrixProviderResult,
} from '../../modules/route-matrix/route-matrix.types';

const GEOAPIFY_MATRIX_URL = 'https://api.geoapify.com/v1/routematrix';
const MAX_UPSTREAM_RESPONSE_BYTES = 1_500_000;
const MATRIX_ATTRIBUTION = '© Geoapify · © OpenStreetMap contributors';

interface UnknownRecord {
  [key: string]: unknown;
}

@Injectable()
export class GeoapifyMatrixProvider implements MatrixProvider {
  readonly name = 'geoapify' as const;

  async calculateMatrix(
    request: MatrixProviderRequest,
    connection: GeoapifyMatrixConnection,
  ): Promise<MatrixProviderResult> {
    if (!connection.apiKey) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_MISSING',
        message: 'The configured Geoapify credential is unavailable.',
      });
    }

    const url = new URL(GEOAPIFY_MATRIX_URL);
    url.searchParams.set('apiKey', connection.apiKey);
    const body = {
      mode: request.mode,
      type: 'balanced',
      traffic: request.trafficModel === 'approximated' ? 'approximated' : 'free_flow',
      avoid: request.avoid,
      units: 'metric',
      sources: request.sources.map((point) => ({
        location: [point.longitude, point.latitude],
      })),
      targets: request.targets.map((point) => ({
        location: [point.longitude, point.latitude],
      })),
    };
    const remainingMilliseconds = connection.deadlineEpochMs - Date.now();
    if (remainingMilliseconds <= 0) {
      throw new GatewayTimeoutException({
        code: 'PROVIDER_DEADLINE_EXPIRED',
        message: 'The matrix request deadline expired before provider dispatch.',
      });
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(10_000, Math.max(1, Math.floor(remainingMilliseconds)))),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new GatewayTimeoutException({
          code: 'PROVIDER_TIMEOUT',
          message: 'Geoapify exceeded the matrix response deadline.',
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
      const providerError = await this.readProviderError(response);
      this.throwProviderError(response.status, providerError, response.headers.get('retry-after'));
    }

    const bytes = await this.readBoundedBody(response, MAX_UPSTREAM_RESPONSE_BYTES);
    let payload: unknown;
    try {
      payload = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      throw this.invalidResponse();
    }
    const normalized = this.normalizeResponse(payload, request);
    return {
      data: normalized.data,
      distanceCredits: normalized.distanceCredits,
      computedAt: new Date().toISOString(),
      attribution: MATRIX_ATTRIBUTION,
    };
  }

  private normalizeResponse(
    payload: unknown,
    request: MatrixProviderRequest,
  ): { data: MatrixProviderResult['data']; distanceCredits: number } {
    const document = this.record(payload);
    const sources = this.normalizeAxis(document?.sources, request.sources);
    const targets = this.normalizeAxis(document?.targets, request.targets);
    const rows = document?.sources_to_targets;
    if (!Array.isArray(rows) || rows.length !== request.sources.length) {
      throw this.invalidResponse();
    }

    const cells: Array<Array<MatrixCell | undefined>> = request.sources.map(
      () => request.targets.map(() => undefined),
    );
    let distanceCredits = 0;
    for (const row of rows) {
      if (!Array.isArray(row)) throw this.invalidResponse();
      for (const value of row) {
        const cell = this.record(value);
        const sourceIndex = cell?.source_index;
        const targetIndex = cell?.target_index;
        if (
          !Number.isInteger(sourceIndex) ||
          !Number.isInteger(targetIndex) ||
          (sourceIndex as number) < 0 ||
          (sourceIndex as number) >= request.sources.length ||
          (targetIndex as number) < 0 ||
          (targetIndex as number) >= request.targets.length
        ) {
          throw this.invalidResponse();
        }
        const distance = cell?.distance;
        const duration = cell?.time;
        const returnedDistance = distance === null ? null : this.nonnegativeNumber(distance);
        if (distance !== null && returnedDistance === undefined) throw this.invalidResponse();
        if (returnedDistance !== null && returnedDistance !== undefined) {
          distanceCredits += Math.floor(returnedDistance / 500_000);
        }
        if (distance === null || duration === null) {
          if (duration !== null && this.nonnegativeNumber(duration) === undefined) {
            throw this.invalidResponse();
          }
          if (cells[sourceIndex as number][targetIndex as number]) throw this.invalidResponse();
          cells[sourceIndex as number][targetIndex as number] = {
            sourceIndex: sourceIndex as number,
            targetIndex: targetIndex as number,
            status: 'unreachable',
            distanceMeters: null,
            durationSeconds: null,
          };
          continue;
        }

        const distanceMeters = returnedDistance;
        const durationSeconds = this.nonnegativeNumber(duration);
        if (distanceMeters === undefined || durationSeconds === undefined) {
          throw this.invalidResponse();
        }
        if (cells[sourceIndex as number][targetIndex as number]) throw this.invalidResponse();
        cells[sourceIndex as number][targetIndex as number] = {
          sourceIndex: sourceIndex as number,
          targetIndex: targetIndex as number,
          status: 'reachable',
          distanceMeters,
          durationSeconds,
        };
      }
    }

    const normalizedCells = cells.map((row) => row.map((cell) => {
      if (!cell) throw this.invalidResponse();
      return cell;
    }));
    return {
      data: {
        sourceCount: request.sources.length,
        targetCount: request.targets.length,
        sources,
        targets,
        cells: normalizedCells,
      },
      distanceCredits,
    };
  }

  private normalizeAxis(value: unknown, requested: MatrixCoordinate[]): MatrixAxisPoint[] {
    if (!Array.isArray(value) || value.length !== requested.length) {
      throw this.invalidResponse();
    }
    return value.map((entry, inputIndex) => {
      const item = this.record(entry);
      const rawLocation = item?.location;
      const rawOriginal = item?.original_location;
      const location = rawLocation === undefined || rawLocation === null
        ? undefined
        : this.coordinate(rawLocation);
      const original = rawOriginal === undefined || rawOriginal === null
        ? undefined
        : this.coordinate(rawOriginal);
      if ((rawLocation !== undefined && rawLocation !== null && !location) ||
          (rawOriginal !== undefined && rawOriginal !== null && !original)) {
        throw this.invalidResponse();
      }
      if (original && this.distanceMeters(requested[inputIndex], original) > 1) {
        throw this.invalidResponse();
      }
      const snapDistance = location ? this.distanceMeters(requested[inputIndex], location) : 0;
      return {
        inputIndex,
        requested: requested[inputIndex],
        ...(location && snapDistance > 0.5 ? { snapped: location } : {}),
      };
    });
  }

  private coordinate(value: unknown): MatrixCoordinate | undefined {
    if (!Array.isArray(value) || value.length !== 2) return undefined;
    const [longitude, latitude] = value;
    if (
      typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    ) return undefined;
    return { latitude, longitude };
  }

  private distanceMeters(first: MatrixCoordinate, second: MatrixCoordinate): number {
    const radians = (degrees: number) => degrees * Math.PI / 180;
    const latitudeDifference = radians(second.latitude - first.latitude);
    const longitudeDifference = radians(second.longitude - first.longitude);
    const a = Math.sin(latitudeDifference / 2) ** 2 +
      Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) *
      Math.sin(longitudeDifference / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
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

  private throwProviderError(status: number, message: string, retryAfterHeader: string | null): never {
    if (status === 401 || status === 403) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_KEY_INVALID',
        message: 'Geoapify rejected its configured credential.',
      });
    }
    if (status === 429) {
      const retryAfterSeconds = this.parseRetryAfter(retryAfterHeader);
      if (retryAfterSeconds) {
        throw new HttpException({
          code: 'PROVIDER_RATE_LIMITED',
          message: 'Geoapify rate limited the matrix request.',
          retryAfterSeconds,
        }, HttpStatus.TOO_MANY_REQUESTS);
      }
      throw new ServiceUnavailableException({
        code: 'PROVIDER_RATE_LIMITED',
        message: 'Geoapify rate limited the matrix request.',
      });
    }
    if (status === 400) {
      throw new UnprocessableEntityException({
        code: 'MATRIX_LIMIT_EXCEEDED',
        message: 'The Geoapify matrix exceeds a provider mode or distance limit.',
      });
    }
    throw new ServiceUnavailableException({
      code: 'PROVIDER_UNAVAILABLE',
      message: message || 'Geoapify is temporarily unavailable.',
    });
  }

  private async readBoundedBody(response: Response, maximumBytes: number): Promise<Buffer> {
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
            message: 'Geoapify exceeded the matrix response deadline.',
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

  private parseRetryAfter(value: string | null): number | null {
    if (!value) return null;
    const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
    return Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400 ? seconds : null;
  }

  private record(value: unknown): UnknownRecord | undefined {
    return typeof value === 'object' && value !== null ? value as UnknownRecord : undefined;
  }

  private nonnegativeNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  }

  private invalidResponse(): BadGatewayException {
    return new BadGatewayException({
      code: 'PROVIDER_INVALID_RESPONSE',
      message: 'Geoapify returned an incomplete or invalid matrix.',
    });
  }
}
