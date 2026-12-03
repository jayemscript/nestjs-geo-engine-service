import type { StyleSpecification } from 'maplibre-gl';

export interface MapStyleOption {
  id: string;
  label: string;
  style: string | StyleSpecification;
}

export interface MapViewerSelection {
  operation: 'forward' | 'reverse' | 'address-autocomplete';
  latitude: number;
  longitude: number;
  result: MapGeocodingResult | null;
}

export interface MapGeocodingResult {
  name: string | null;
  formattedAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  address: Record<string, string | null>;
  match: { rank: number; confidence: number | null; level: string | null; coordinateMethod: string | null };
}

export interface MapViewerClient {
  forward(query: string, countryCode?: string, signal?: AbortSignal): Promise<MapGeocodingResult[]>;
  autocomplete(query: string, countryCode?: string, signal?: AbortSignal): Promise<MapGeocodingResult[]>;
  reverse(latitude: number, longitude: number, signal?: AbortSignal): Promise<MapGeocodingResult[]>;
}

export interface MapViewerProps {
  client: MapViewerClient;
  mapStyles?: MapStyleOption[];
  defaultMapStyleId?: string;
  showMapStyleSelector?: boolean;
  initialCenter?: { latitude: number; longitude: number };
  initialZoom?: number;
  countryCode?: string;
  onSelect?: (selection: MapViewerSelection) => void;
  className?: string;
}
