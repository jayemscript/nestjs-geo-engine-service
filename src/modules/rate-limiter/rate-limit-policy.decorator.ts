import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_POLICY = 'geoEngineRateLimitPolicy';

export interface RateLimitPolicy {
  scope: string;
  limit: number;
  ceilingPerMinute: number;
  windowSeconds?: number;
}

export const RateLimit = (policy: RateLimitPolicy) =>
  SetMetadata(RATE_LIMIT_POLICY, policy);

export const ADDRESS_RATE_LIMIT: RateLimitPolicy = {
  scope: 'address',
  limit: 200,
  ceilingPerMinute: 500,
  windowSeconds: 60,
};

export const DISTANCE_RATE_LIMIT: RateLimitPolicy = {
  scope: 'distance',
  limit: 1_000,
  ceilingPerMinute: 1_200,
  windowSeconds: 60,
};

export const ROUTING_RATE_LIMIT: RateLimitPolicy = {
  scope: 'routing',
  limit: 30,
  ceilingPerMinute: 60,
  windowSeconds: 60,
};

export const ROUTE_MATRIX_RATE_LIMIT: RateLimitPolicy = {
  scope: 'route-matrix',
  limit: 15,
  ceilingPerMinute: 30,
  windowSeconds: 60,
};

export const ROUTE_PLANNER_RATE_LIMIT: RateLimitPolicy = {
  scope: 'route-planner',
  limit: 5,
  ceilingPerMinute: 10,
  windowSeconds: 60,
};

export const GEOFENCING_RATE_LIMIT: RateLimitPolicy = {
  scope: 'geofencing',
  limit: 1_000,
  ceilingPerMinute: 1_200,
  windowSeconds: 60,
};

export const GEOCODING_ADDRESS_RATE_LIMIT: RateLimitPolicy = {
  scope: 'geocoding-address',
  limit: 60,
  ceilingPerMinute: 120,
  windowSeconds: 60,
};

export const GEOCODING_IP_RATE_LIMIT: RateLimitPolicy = {
  scope: 'geocoding-ip',
  limit: 30,
  ceilingPerMinute: 60,
  windowSeconds: 60,
};

export const GEOCODING_TIMEZONE_RATE_LIMIT: RateLimitPolicy = {
  scope: 'geocoding-timezone',
  limit: 30,
  ceilingPerMinute: 60,
  windowSeconds: 60,
};

export const MAP_STYLE_CATALOG_RATE_LIMIT: RateLimitPolicy = {
  scope: 'map-style-catalog',
  limit: 60,
  ceilingPerMinute: 120,
  windowSeconds: 60,
};

export const MAP_TILE_RATE_LIMIT: RateLimitPolicy = {
  scope: 'map-tile',
  limit: 120,
  ceilingPerMinute: 600,
  windowSeconds: 60,
};

export const HEALTH_RATE_LIMIT: RateLimitPolicy = {
  scope: 'health',
  limit: 60,
  ceilingPerMinute: 120,
  windowSeconds: 60,
};
