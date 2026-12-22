export type RoutingMode = 'drive' | 'walk' | 'bicycle';
export type RoutingTrafficModel = 'freeFlow' | 'approximated';
export type RoutingAvoid = 'tolls' | 'highways' | 'ferries';
export type RoutingCacheMode = 'default' | 'no-store';

export interface RoutingCoordinate {
  latitude: number;
  longitude: number;
}

export interface RoutingStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  fromIndex: number;
  toIndex: number;
}

export interface RoutingLeg {
  distanceMeters: number;
  durationSeconds: number;
  geometryPartIndex: number;
  steps?: RoutingStep[];
}

export interface RoutingWaypoint {
  inputIndex: number;
  requested: RoutingCoordinate;
  snapped?: RoutingCoordinate;
}

export interface RoutingData {
  distanceMeters: number;
  durationSeconds: number;
  geometry: {
    type: 'MultiLineString';
    coordinates: [number, number][][];
  };
  waypoints: RoutingWaypoint[];
  legs: RoutingLeg[];
}

export interface RoutingMeta {
  provider: 'geoapify';
  profileRevision: string;
  computedAt: string;
  freshUntil: string | null;
  attribution: string;
  fallbackFrom?: string;
}

export interface RoutingResponse {
  data: RoutingData;
  meta: RoutingMeta;
}

export interface RoutingProviderRequest {
  waypoints: RoutingCoordinate[];
  mode: RoutingMode;
  trafficModel: RoutingTrafficModel;
  avoid: RoutingAvoid[];
  includeSteps: boolean;
  language?: string;
}

export interface RoutingProviderResult {
  data: RoutingData;
  distanceCredits: number;
}

export interface RoutingProviderConnection {
  id: string;
  billingScopeId: string;
  apiKey: string;
  profileRevision: string;
  deadlineEpochMs?: number;
}

export interface RoutingProviderCapabilities {
  modes: readonly RoutingMode[];
  trafficModels: readonly RoutingTrafficModel[];
  trafficModelsByMode?: Partial<Record<RoutingMode, readonly RoutingTrafficModel[]>>;
  avoidByMode: Partial<Record<RoutingMode, readonly RoutingAvoid[]>>;
  supportsSteps: boolean;
  maximumWaypoints: number;
}

export interface RoutingProvider {
  readonly name: 'geoapify';
  readonly capabilities: RoutingProviderCapabilities;
  calculateRoute(
    request: RoutingProviderRequest,
    connection: RoutingProviderConnection,
  ): Promise<RoutingProviderResult>;
}
