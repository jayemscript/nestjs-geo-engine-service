import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MapTileProvider, MapTileResult } from '../../common/maps';

const SUPPORTED_STYLES = new Set(['osm-liberty', 'osm-bright']);

@Injectable()
export class GeoapifyMapsProvider implements MapTileProvider {
  readonly name = 'geoapify';
  private readonly apiKey: string;

  constructor(config: ConfigService) {
    const key = config.get<string>('GEOAPIFY_API_KEY')?.trim() ?? '';
    this.apiKey = key.toLowerCase() === 'your_api_key' ? '' : key;
  }

  hasApiKey(): boolean {
    return this.apiKey.length > 0;
  }

  isConfigured(): boolean {
    return this.hasApiKey();
  }

  async getTile(
    providerStyleId: string,
    z: number,
    x: number,
    y: number,
  ): Promise<MapTileResult> {
    if (!SUPPORTED_STYLES.has(providerStyleId)) {
      throw new BadGatewayException({
        code: 'MAP_STYLE_UNAVAILABLE',
        message: 'The selected Geoapify map style is not available.',
      });
    }
    if (!this.hasApiKey()) {
      throw new ServiceUnavailableException({
        code: 'MAP_PROVIDER_KEY_MISSING',
        message:
          'Geoapify map tiles need a working GEOAPIFY_API_KEY on the Geo Engine server.',
      });
    }

    const url = new URL(
      `https://maps.geoapify.com/v1/tile/${providerStyleId}/${z}/${x}/${y}.png`,
    );
    url.searchParams.set('apiKey', this.apiKey);

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    } catch (error) {
      const failure = error as { name?: string };
      if (failure.name === 'TimeoutError' || failure.name === 'AbortError') {
        throw new GatewayTimeoutException({
          code: 'MAP_TILE_PROVIDER_TIMEOUT',
          message: 'The map tile provider did not respond in time.',
        });
      }
      throw new ServiceUnavailableException({
        code: 'MAP_TILE_PROVIDER_UNAVAILABLE',
        message: 'The map tile provider is temporarily unavailable.',
      });
    }

    if (response.status === 401 || response.status === 403) {
      throw new ServiceUnavailableException({
        code: 'MAP_PROVIDER_KEY_INVALID',
        message:
          'Geoapify rejected the map key. Check GEOAPIFY_API_KEY on the Geo Engine server.',
      });
    }
    if (response.status === 429) {
      throw new HttpException(
        {
          code: 'MAP_TILE_PROVIDER_RATE_LIMITED',
          message: 'The map tile provider limit was reached. Try again shortly.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!response.ok) {
      throw new BadGatewayException({
        code: 'MAP_TILE_PROVIDER_ERROR',
        message: 'The map tile provider could not return this tile.',
      });
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/png')) {
      throw new BadGatewayException({
        code: 'MAP_TILE_PROVIDER_INVALID_RESPONSE',
        message: 'The map tile provider returned an invalid tile.',
      });
    }

    try {
      return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        contentType: 'image/png',
        cacheControl: response.headers.get('cache-control') ?? 'public, max-age=300',
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'MAP_TILE_PROVIDER_UNAVAILABLE',
        message: 'The map tile provider is temporarily unavailable.',
      });
    }
  }
}
