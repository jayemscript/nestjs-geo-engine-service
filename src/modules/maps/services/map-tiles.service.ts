import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MAP_TILE_PROVIDERS, type MapTileProvider, type MapTileResult } from '../../../common/maps';
import { MapCatalogService } from './map-catalog.service';

@Injectable()
export class MapTilesService {
  constructor(
    private readonly catalog: MapCatalogService,
    @Inject(MAP_TILE_PROVIDERS)
    private readonly providers: MapTileProvider[],
  ) {}

  getTile(
    styleId: string,
    z: number,
    x: number,
    y: number,
  ): Promise<MapTileResult> {
    const style = this.catalog.getTileStyle(styleId);
    if (!style?.tileProviderStyle || style.renderer.type !== 'raster-tiles') {
      throw new NotFoundException({
        code: 'MAP_STYLE_NOT_FOUND',
        message: 'The requested map style does not exist.',
      });
    }
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 20 ||
      x < 0 ||
      y < 0 ||
      x >= 2 ** z ||
      y >= 2 ** z
    ) {
      throw new BadRequestException({
        code: 'MAP_TILE_COORDINATES_INVALID',
        message: 'The map tile z, x, and y coordinates are invalid.',
      });
    }
    const provider = this.providers.find((item) => item.name === style.provider);
    if (!provider) {
      throw new ServiceUnavailableException({
        code: 'MAP_TILE_PROVIDER_UNAVAILABLE',
        message: 'The selected map tile provider is not configured.',
      });
    }
    return provider.getTile(style.tileProviderStyle, z, x, y);
  }
}
