import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  GEOCODING_PROVIDERS,
  GeocodingProvider,
  ProviderRequest,
  ProviderResponse,
} from '../../../common/providers';
import { GeoapifyProvider } from '../../../providers/geoapify/geoapify.provider';
import { PhotonProvider } from '../../../providers/maplibre/photon.provider';
import { SelfHostedGeocodingProvider } from '../../../providers/self-hosted';

const ADDRESS_OPERATIONS = new Set([
  'forward',
  'reverse',
  'address-autocomplete',
]);

@Injectable()
export class ProviderRoutingService {
  private readonly logger = new Logger(ProviderRoutingService.name);

  constructor(
    private readonly geoapify: GeoapifyProvider,
    private readonly photon: PhotonProvider,
    private readonly selfHosted: SelfHostedGeocodingProvider,
  ) {}

  async execute(request: ProviderRequest, selected?: string): Promise<ProviderResponse> {
    const explicit = selected?.trim().toLowerCase();
    if (!explicit && ADDRESS_OPERATIONS.has(request.operation)) {
      return this.executeDefaultAddressRoute(request);
    }

    const requested =
      explicit ||
      (request.operation === 'ip' || request.operation === 'timezone'
        ? 'geoapify'
        : 'self-hosted');
    const definition = GEOCODING_PROVIDERS.find(
      (provider) => provider.name === requested,
    );
    if (!definition) {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: `Unknown provider "${requested}".`,
      });
    }
    if (requested === 'google-map' || requested === 'mapbox') {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_DEFERRED',
        message: `The ${requested} provider is not available yet.`,
      });
    }

    const provider = this.resolveProvider(requested);
    if (!provider.supports(request.operation)) {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_FEATURE_UNAVAILABLE',
        message: `The ${requested} provider does not support ${request.operation}.`,
      });
    }

    try {
      return this.toResponse(provider, await provider.execute(request));
    } catch (error) {
      const failure = error as { status?: number; code?: string; name?: string };
      if (failure.code === 'PROVIDER_KEY_MISSING') {
        throw new ServiceUnavailableException({
          code: failure.code,
          message:
            'This feature requires a working Geoapify API key. Set GEOAPIFY_API_KEY on the server.',
        });
      }
      if (failure.code === 'PROVIDER_KEY_INVALID') {
        throw new ServiceUnavailableException({
          code: failure.code,
          message:
            'The Geoapify API key is invalid. Check GEOAPIFY_API_KEY on the server.',
        });
      }
      if (
        requested === 'geoapify' &&
        ADDRESS_OPERATIONS.has(request.operation) &&
        this.isTransientProviderFailure(failure)
      ) {
        this.logProviderFailure('geoapify', request, error);
        return this.executePhotonFallback(request, error, 'Geoapify');
      }
      if (requested === 'self-hosted') {
        this.logProviderFailure('self-hosted', request, error);
        this.throwGeocodingUnavailable(error, undefined, 'Self-hosted');
      }
      this.throwProviderError(error);
    }
  }

  private async executeDefaultAddressRoute(
    request: ProviderRequest,
  ): Promise<ProviderResponse> {
    try {
      return this.toResponse(
        this.selfHosted,
        await this.selfHosted.execute(request),
      );
    } catch (localError) {
      if (!['SELF_HOSTED_NOT_CONFIGURED', 'SELF_HOSTED_NOT_SEEDED'].includes(
        (localError as { code?: string }).code ?? '',
      )) {
        this.logProviderFailure('self-hosted', request, localError);
      }
      return this.executePhotonFallback(request, localError, 'Self-hosted');
    }
  }

  private async executePhotonFallback(
    request: ProviderRequest,
    primaryError: unknown,
    primaryName: string,
  ): Promise<ProviderResponse> {
    try {
      return this.toResponse(this.photon, await this.photon.execute(request));
    } catch (fallbackError) {
      this.logProviderFailure('photon-komoot', request, fallbackError);
      this.throwGeocodingUnavailable(primaryError, fallbackError, primaryName);
    }
  }

  private resolveProvider(name: string): GeocodingProvider {
    if (name === 'geoapify') return this.geoapify;
    if (name === 'self-hosted') return this.selfHosted;
    if (name === 'maplibre' || name === 'photon-komoot') return this.photon;
    throw new BadRequestException({
      code: 'UNKNOWN_PROVIDER',
      message: `Unknown provider "${name}".`,
    });
  }

  private toResponse(
    provider: GeocodingProvider,
    result: Awaited<ReturnType<GeocodingProvider['execute']>>,
  ): ProviderResponse {
    return {
      provider: provider.name,
      data: result.data,
      raw_response_provider: result.raw_response_provider,
    };
  }

  private isTransientProviderFailure(failure: {
    status?: number;
    code?: string;
    name?: string;
  }): boolean {
    return (
      failure.status === 429 ||
      (failure.status ?? 0) >= 500 ||
      failure.name === 'TimeoutError' ||
      failure.name === 'AbortError' ||
      failure.name === 'TypeError'
    );
  }

  private logProviderFailure(
    provider: string,
    request: ProviderRequest,
    error: unknown,
  ): void {
    const failure = error as {
      code?: string;
      message?: string;
      status?: number;
      cause?: { code?: string; message?: string };
    };
    const technical = failure.cause;
    this.logger.warn(
      `${provider} failed for ${request.operation}: ${failure.code ?? 'PROVIDER_ERROR'}${failure.status ? ` HTTP ${failure.status}` : ''}${technical?.code ? ` (${technical.code})` : ''} ${technical?.message ?? failure.message ?? ''}`.trim(),
    );
  }

  private throwGeocodingUnavailable(
    primaryError: unknown,
    fallbackError?: unknown,
    primaryName = 'Self-hosted',
  ): never {
    const failures = [primaryError, fallbackError].filter(Boolean) as Array<{
      code?: string;
      name?: string;
    }>;
    const timedOut = failures.some(
      (failure) =>
        failure.code === 'SELF_HOSTED_TIMEOUT' ||
        failure.name === 'TimeoutError' ||
        failure.name === 'AbortError',
    );
    if (timedOut) {
      throw new GatewayTimeoutException({
        code: 'GEOCODING_TIMEOUT',
        message:
          'Geocoding is taking longer than expected. Please try again shortly.',
      });
    }
    const message = fallbackError
      ? `${primaryName} geocoding and the online fallback are temporarily unavailable. Please try again later.`
      : `${primaryName} geocoding is temporarily unavailable. Please try again later.`;
    throw new ServiceUnavailableException({
      code: 'GEOCODING_UNAVAILABLE',
      message,
    });
  }

  private throwProviderError(error: unknown): never {
    const failure = error as { status?: number; name?: string };
    if (failure.name === 'TimeoutError' || failure.name === 'AbortError') {
      throw new GatewayTimeoutException({
        code: 'PROVIDER_TIMEOUT',
        message:
          'The geocoding provider is taking too long to respond. Please retry shortly.',
      });
    }
    if (failure.status === 502) {
      throw new BadGatewayException({
        code: 'PROVIDER_INVALID_RESPONSE',
        message: 'The geocoding provider returned an invalid response.',
      });
    }
    throw new ServiceUnavailableException({
      code: failure.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_UNAVAILABLE',
      message: 'The selected geocoding provider is currently unavailable.',
    });
  }
}
