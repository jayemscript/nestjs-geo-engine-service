import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { RateLimit } from '../../rate-limiter';
import {
  MAP_STYLE_CATALOG_RATE_LIMIT,
  MAP_TILE_RATE_LIMIT,
} from '../../rate-limiter/rate-limit-policy.decorator';
import { MapCatalogService } from '../services/map-catalog.service';
import { MapTilesService } from '../services/map-tiles.service';

@ApiTags('Maps')
@Controller('maps')
export class MapsController {
  constructor(
    private readonly catalog: MapCatalogService,
    private readonly tiles: MapTilesService,
  ) {}

  @Get('styles')
  @RateLimit(MAP_STYLE_CATALOG_RATE_LIMIT)
  @ApiOperation({ summary: 'List available and upcoming map styles' })
  listStyles() {
    return { data: { styles: this.catalog.listStyles() } };
  }

  @Get('styles/:styleId/tiles/:z/:x/:y.png')
  @RateLimit(MAP_TILE_RATE_LIMIT)
  @ApiOperation({ summary: 'Get a paid map tile through the Geo Engine' })
  @ApiParam({ name: 'styleId', example: 'geoapify-osm-liberty' })
  @ApiParam({ name: 'z', example: 12 })
  @ApiParam({ name: 'x', example: 2200 })
  @ApiParam({ name: 'y', example: 1343 })
  @ApiProduces('image/png')
  async getTile(
    @Param('styleId') styleId: string,
    @Param('z', ParseIntPipe) z: number,
    @Param('x', ParseIntPipe) x: number,
    @Param('y', ParseIntPipe) y: number,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const tile = await this.tiles.getTile(styleId, z, x, y);
    response.setHeader('Content-Type', tile.contentType);
    response.setHeader('Cache-Control', tile.cacheControl);
    return new StreamableFile(Buffer.from(tile.bytes));
  }
}
