export type MapUsageType = 'open-source' | 'paid' | 'self-hosted';

export type MapStyleAvailability =
  | 'available'
  | 'requires-api-key'
  | 'documentation-only'
  | 'unavailable';

export interface MapStyleCatalogEntry {
  id: string;
  label: string;
  provider: string;
  usageType: MapUsageType;
  availability: MapStyleAvailability;
  availabilityMessage: string | null;
  renderer:
    | { type: 'style-url'; url: string }
    | {
        type: 'raster-tiles';
        tileTemplate: string;
        tileSize: number;
        attribution: string;
      };
}

export interface MapStyleDefinition extends MapStyleCatalogEntry {
  tileProviderStyle?: string;
}
