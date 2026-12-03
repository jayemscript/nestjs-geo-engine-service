import { BadRequestException, Injectable, ServiceUnavailableException, UnprocessableEntityException, GatewayTimeoutException, BadGatewayException } from '@nestjs/common';
import { GEOCODING_PROVIDERS, GeocodingProvider, ProviderRequest, ProviderResponse } from '../../../common/providers';
import { GeoapifyProvider } from '../../../providers/geoapify/geoapify.provider';
import { PhotonProvider } from '../../../providers/maplibre/photon.provider';

@Injectable()
export class ProviderRoutingService {
  constructor(private readonly geoapify: GeoapifyProvider, private readonly photon: PhotonProvider) {}

  async execute(request: ProviderRequest, selected?: string): Promise<ProviderResponse> {
    const requested = (selected || (request.operation === 'ip' || request.operation === 'timezone' ? 'geoapify' : 'photon-komoot')).toLowerCase();
    const definition = GEOCODING_PROVIDERS.find((provider) => provider.name === requested);
    if (!definition) throw new BadRequestException({ code: 'UNKNOWN_PROVIDER', message: `Unknown provider "${requested}".` });
    if (requested === 'google-map' || requested === 'mapbox') throw new UnprocessableEntityException({ code: 'PROVIDER_DEFERRED', message: `The ${requested} provider is not available yet.` });
    const provider: GeocodingProvider = requested === 'geoapify' ? this.geoapify : this.photon;
    if (!provider.supports(request.operation)) throw new UnprocessableEntityException({ code: 'PROVIDER_FEATURE_UNAVAILABLE', message: `The ${requested} provider does not support ${request.operation}.` });
    try {
      const result = await provider.execute(request);
      return { provider: provider.name, data: result.data, raw_response_provider: result.raw_response_provider };
    } catch (error) {
      const failure = error as { status?: number; code?: string; name?: string };
      if (failure.code === 'PROVIDER_KEY_MISSING') throw new ServiceUnavailableException({ code: failure.code, message: 'This feature requires a working Geoapify API key. Set GEOAPIFY_API_KEY on the server.' });
      if (failure.code === 'PROVIDER_KEY_INVALID') throw new ServiceUnavailableException({ code: failure.code, message: 'The Geoapify API key is invalid. Check GEOAPIFY_API_KEY on the server.' });
      if (requested === 'geoapify' && ['forward', 'reverse', 'address-autocomplete'].includes(request.operation) && (failure.status === 429 || (failure.status ?? 0) >= 500 || failure.name === 'TimeoutError' || failure.name === 'AbortError' || failure.name === 'TypeError')) {
        try {
          const result = await this.photon.execute(request);
          return { provider: this.photon.name, data: result.data, raw_response_provider: result.raw_response_provider };
        }
        catch (fallbackError) { this.throwProviderError(fallbackError); }
      }
      this.throwProviderError(error);
    }
  }

  private throwProviderError(error: unknown): never {
    const failure = error as { status?: number; name?: string };
    if (failure.name === 'TimeoutError' || failure.name === 'AbortError') throw new GatewayTimeoutException({ code: 'PROVIDER_TIMEOUT', message: 'The geocoding provider did not respond within 8 seconds. Check outbound access from the Geo Engine server to its configured provider URL, then retry.' });
    if (failure.status === 502) throw new BadGatewayException({ code: 'PROVIDER_INVALID_RESPONSE', message: 'The geocoding provider returned an invalid response.' });
    throw new ServiceUnavailableException({ code: failure.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_UNAVAILABLE', message: 'The selected geocoding provider is currently unavailable.' });
  }
}
