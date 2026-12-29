export const ROUTE_MATRIX_CONTRACT_VERSION = 1;

export type MatrixTravelMode = 'drive' | 'walk' | 'bicycle';
export type MatrixTrafficModel = 'freeFlow' | 'approximated';
export type MatrixAvoid = 'tolls' | 'highways' | 'ferries';

export interface MatrixCoordinate {
  latitude: number;
  longitude: number;
}

export interface MatrixProviderRequest {
  sources: MatrixCoordinate[];
  targets: MatrixCoordinate[];
  mode: MatrixTravelMode;
  trafficModel: MatrixTrafficModel;
  avoid: MatrixAvoid[];
}

export interface MatrixCell {
  sourceIndex: number;
  targetIndex: number;
  status: 'reachable' | 'unreachable';
  distanceMeters: number | null;
  durationSeconds: number | null;
}

export interface MatrixAxisPoint {
  inputIndex: number;
  requested: MatrixCoordinate;
  snapped?: MatrixCoordinate;
}

export interface MatrixResponse {
  data: {
    sourceCount: number;
    targetCount: number;
    sources: MatrixAxisPoint[];
    targets: MatrixAxisPoint[];
    cells: MatrixCell[][];
  };
  meta: {
    provider: 'geoapify';
    profileRevision: string;
    computedAt: string;
    freshUntil: string | null;
    attribution: string;
  };
}

export interface GeoapifyMatrixConnection {
  id: string;
  billingScopeId: string;
  apiKey: string;
  profileRevision: string;
  deadlineEpochMs: number;
}

export interface MatrixProviderResult {
  data: MatrixResponse['data'];
  distanceCredits: number;
  computedAt: string;
  attribution: string;
}

export interface MatrixProvider {
  readonly name: 'geoapify';
  calculateMatrix(
    request: MatrixProviderRequest,
    connection: GeoapifyMatrixConnection,
  ): Promise<MatrixProviderResult>;
}
