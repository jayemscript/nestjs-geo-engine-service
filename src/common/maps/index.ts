export interface MapTileResult {
  bytes: Uint8Array;
  contentType: 'image/png';
  cacheControl: string;
}

export interface MapTileProvider {
  readonly name: string;
  isConfigured(): boolean;
  getTile(
    providerStyleId: string,
    z: number,
    x: number,
    y: number,
  ): Promise<MapTileResult>;
}

export const MAP_TILE_PROVIDERS = Symbol('MAP_TILE_PROVIDERS');
