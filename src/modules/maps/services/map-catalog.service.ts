import { Inject, Injectable } from '@nestjs/common';
import { MAP_TILE_PROVIDERS, type MapTileProvider } from '../../../common/maps';
import type { MapStyleCatalogEntry, MapStyleDefinition } from '../maps.types';

const MAP_ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a> | <a href="https://openmaptiles.org/" target="_blank">© OpenMapTiles</a> | <a href="https://www.geoapify.com/" target="_blank">Powered by Geoapify</a>';

@Injectable()
export class MapCatalogService {
  constructor(
    @Inject(MAP_TILE_PROVIDERS)
    private readonly providers: MapTileProvider[],
  ) {}

  listStyles(): MapStyleCatalogEntry[] {
    return this.styleDefinitions().map(({ tileProviderStyle, ...style }): MapStyleCatalogEntry => {
      const provider = this.providers.find((item) => item.name === style.provider);
      if (style.usageType !== 'paid') return style;
      if (!provider) {
        return {
          ...style,
          availability: 'unavailable',
          availabilityMessage: 'This map provider is not configured on the Geo Engine server.',
        };
      }
      return provider.isConfigured()
        ? { ...style, availability: 'available', availabilityMessage: null }
        : {
            ...style,
            availability: 'requires-api-key',
            availabilityMessage: `Configure ${style.provider.toUpperCase()}_API_KEY on the Geo Engine server to use paid map tiles.`,
          };
    });
  }

  getTileStyle(styleId: string): MapStyleDefinition | undefined {
    return this.styleDefinitions().find((style) => style.id === styleId);
  }

  private styleDefinitions(): MapStyleDefinition[] {
    return [
      {
        id: 'liberty',
        label: 'Liberty',
        provider: 'openfreemap',
        usageType: 'open-source',
        availability: 'available',
        availabilityMessage: null,
        renderer: {
          type: 'style-url',
          url: 'https://tiles.openfreemap.org/styles/liberty',
        },
      },
      {
        id: 'positron',
        label: 'Positron',
        provider: 'openfreemap',
        usageType: 'open-source',
        availability: 'available',
        availabilityMessage: null,
        renderer: {
          type: 'style-url',
          url: 'https://tiles.openfreemap.org/styles/positron',
        },
      },
      {
        id: 'dark',
        label: 'Dark',
        provider: 'openfreemap',
        usageType: 'open-source',
        availability: 'available',
        availabilityMessage: null,
        renderer: {
          type: 'style-url',
          url: 'https://tiles.openfreemap.org/styles/dark',
        },
      },
      {
        id: 'osm-raster',
        label: 'OpenStreetMap Standard',
        provider: 'openstreetmap',
        usageType: 'open-source',
        availability: 'available',
        availabilityMessage: null,
        renderer: {
          type: 'raster-tiles',
          tileTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          tileSize: 256,
          attribution:
            '<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a>',
        },
      },
      {
        id: 'geoapify-osm-liberty',
        label: 'Geoapify Liberty',
        provider: 'geoapify',
        usageType: 'paid',
        availability: 'requires-api-key',
        availabilityMessage: null,
        renderer: {
          type: 'raster-tiles',
          tileTemplate:
            '/maps/styles/geoapify-osm-liberty/tiles/{z}/{x}/{y}.png',
          tileSize: 256,
          attribution: MAP_ATTRIBUTION,
        },
        tileProviderStyle: 'osm-liberty',
      },
      {
        id: 'geoapify-osm-bright',
        label: 'Geoapify Bright',
        provider: 'geoapify',
        usageType: 'paid',
        availability: 'requires-api-key',
        availabilityMessage: null,
        renderer: {
          type: 'raster-tiles',
          tileTemplate:
            '/maps/styles/geoapify-osm-bright/tiles/{z}/{x}/{y}.png',
          tileSize: 256,
          attribution: MAP_ATTRIBUTION,
        },
        tileProviderStyle: 'osm-bright',
      },
    ];
  }
}
