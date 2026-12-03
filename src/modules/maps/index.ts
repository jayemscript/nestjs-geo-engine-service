import { Module } from '@nestjs/common';
import { MAP_TILE_PROVIDERS } from '../../common/maps';
import { GeoapifyMapsProvider } from '../../providers/geoapify';
import { MapsController } from './controllers/maps.controller';
import { MapCatalogService } from './services/map-catalog.service';
import { MapTilesService } from './services/map-tiles.service';

@Module({
  controllers: [MapsController],
  providers: [
    GeoapifyMapsProvider,
    {
      provide: MAP_TILE_PROVIDERS,
      useFactory: (geoapify: GeoapifyMapsProvider) => [geoapify],
      inject: [GeoapifyMapsProvider],
    },
    MapCatalogService,
    MapTilesService,
  ],
  exports: [MapCatalogService],
})
export class MapsModule {}
