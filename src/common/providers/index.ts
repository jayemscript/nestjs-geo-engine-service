export type GeocodingOperation =
  | 'forward'
  | 'reverse'
  | 'address-autocomplete'
  | 'ip'
  | 'timezone';

export interface AddressSearchRequest {
  operation: 'forward' | 'address-autocomplete';
  query: string;
  countryCode: string | null;
  limit: number;
}

export interface ReverseGeocodingRequest {
  operation: 'reverse';
  latitude: number;
  longitude: number;
  limit: number;
}

export interface IpGeocodingRequest {
  operation: 'ip';
  ip: string;
}

export interface TimezoneGeocodingRequest {
  operation: 'timezone';
  latitude: number;
  longitude: number;
  at: string;
}

export type ProviderRequest =
  | AddressSearchRequest
  | ReverseGeocodingRequest
  | IpGeocodingRequest
  | TimezoneGeocodingRequest;

export interface StandardAddress {
  houseNumber: string | null;
  street: string | null;
  district: string | null;
  city: string | null;
  county: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
  countryCode: string | null;
}

export interface StandardMatch {
  rank: number;
  confidence: number | null;
  level: string | null;
  coordinateMethod: 'exact' | 'interpolated' | null;
}

export interface StandardAddressResult {
  name: string | null;
  formattedAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  address: StandardAddress;
  match: StandardMatch;
}

export interface StandardIpResult {
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface StandardOffsetState {
  type: string | null;
  utcOffset: string | null;
  offsetSeconds: number | null;
  abbreviation: string | null;
}

export interface StandardTimezoneTransition {
  at: string | null;
  kind: string | null;
  offsetChangeSeconds: number | null;
  before: StandardOffsetState;
  after: StandardOffsetState;
}

export interface StandardTimezone {
  name: string | null;
  type: string | null;
  utcOffset: string | null;
  offsetSeconds: number | null;
  abbreviation: string | null;
  localTime: string | null;
  nextTransition: StandardTimezoneTransition | null;
}

export type ProviderData =
  | { results: StandardAddressResult[] }
  | StandardIpResult
  | { latitude: number; longitude: number; at: string; tzdbVersion: string | null; timezones: StandardTimezone[] };

export interface ProviderResponse {
  provider: string;
  data: ProviderData;
  raw_response_provider: unknown;
}

export interface ProviderExecution {
  data: ProviderData;
  raw_response_provider: unknown;
}

export interface GeocodingProvider {
  readonly name: string;
  supports(operation: GeocodingOperation): boolean;
  execute(request: ProviderRequest): Promise<ProviderExecution>;
}

export interface ProviderDefinition {
  name: string;
  description: string;
  features: GeocodingOperation[];
  usage: string;
  isPaid: boolean;
  isOpenSource: boolean;
  requiresApiKey: boolean;
  deferred?: boolean;
}

export const GEOCODING_PROVIDERS: ProviderDefinition[] = [
  { name: 'self-hosted', description: 'Local OpenStreetMap dataset in PostGIS', features: ['forward', 'reverse', 'address-autocomplete'], usage: 'Self-hosted dataset', isPaid: false, isOpenSource: true, requiresApiKey: false },
  { name: 'geoapify', description: 'Geocoding, IP location, and timezone APIs', features: ['forward', 'reverse', 'address-autocomplete', 'ip', 'timezone'], usage: 'BYOK', isPaid: true, isOpenSource: false, requiresApiKey: true },
  { name: 'maplibre', description: 'MapLibre provider alias backed by Photon', features: ['forward', 'reverse', 'address-autocomplete'], usage: 'Keyless public Photon endpoint', isPaid: false, isOpenSource: true, requiresApiKey: false },
  { name: 'photon-komoot', description: 'Open source OpenStreetMap geocoder hosted by Komoot', features: ['forward', 'reverse', 'address-autocomplete'], usage: 'Public demo endpoint with fair use limits', isPaid: false, isOpenSource: true, requiresApiKey: false },
  { name: 'google-map', description: 'Google Maps geocoding provider', features: [], usage: 'Deferred', isPaid: true, isOpenSource: false, requiresApiKey: true, deferred: true },
  { name: 'mapbox', description: 'Mapbox geocoding provider', features: [], usage: 'Deferred', isPaid: true, isOpenSource: false, requiresApiKey: true, deferred: true },
];

export function emptyAddress(): StandardAddress {
  return { houseNumber: null, street: null, district: null, city: null, county: null, state: null, postcode: null, country: null, countryCode: null };
}

export function emptyOffsetState(): StandardOffsetState {
  return { type: null, utcOffset: null, offsetSeconds: null, abbreviation: null };
}
