import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, type PoolConfig } from 'pg';
import {
  emptyAddress,
  GeocodingOperation,
  GeocodingProvider,
  ProviderExecution,
  ProviderRequest,
  StandardAddressResult,
} from '../../common/providers';

type FeatureRow = {
  osm_type: string;
  osm_id: string | number;
  name: string | null;
  feature_class: string;
  feature_type: string | null;
  tags: Record<string, string>;
  geometry: { type: string; coordinates: unknown } | null;
  formatted_address: string | null;
  address_line: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  house_number: string | null;
  street: string | null;
  district: string | null;
  city: string | null;
  county: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
  country_code: string | null;
  country_name: string | null;
  score: number | string | null;
  distance_meters: number | string | null;
  source_import_sha256: string;
  source_file_name: string;
  source_imported_at: Date | string;
};

const RESULT_SELECT = `
  f.osm_type,
  f.osm_id,
  f.name,
  f.feature_class,
  f.feature_type,
  f.tags,
  ST_AsGeoJSON(f.geom)::json AS geometry,
  CASE
    WHEN NULLIF(f.house_number, '') IS NOT NULL AND NULLIF(f.street, '') IS NOT NULL
      THEN concat_ws(' ', f.house_number, f.street)
    ELSE COALESCE(NULLIF(f.name, ''), NULLIF(f.street, ''), NULLIF(f.house_number, ''))
  END AS address_line,
  ST_Y(ST_PointOnSurface(f.geom)) AS latitude,
  ST_X(ST_PointOnSurface(f.geom)) AS longitude,
  f.house_number,
  f.street,
  f.district,
  f.city,
  f.county,
  f.state,
  f.postcode,
  COALESCE(
    CASE WHEN f.country ~* '^[A-Z]{2}$' THEN NULL ELSE NULLIF(f.country, '') END,
    boundary.country_name
  ) AS country,
  COALESCE(f.country_code, boundary.country_code) AS country_code,
  boundary.country_name,
  f.source_import_sha256,
  f.source_file_name,
  f.source_imported_at`;

const COUNTRY_LOOKUP = `
  LEFT JOIN LATERAL (
    SELECT b.country_code, b.name AS country_name
    FROM geo_osm.features AS b
    WHERE b.feature_class = 'country_boundary'
      AND b.country_code IS NOT NULL
      AND b.geom && ST_PointOnSurface(f.geom)
      AND ST_Covers(b.geom, ST_PointOnSurface(f.geom))
    ORDER BY ST_Area(b.geom::geography) ASC
    LIMIT 1
  ) AS boundary ON TRUE`;

@Injectable()
export class SelfHostedGeocodingProvider
  implements GeocodingProvider, OnModuleDestroy
{
  readonly name = 'self-hosted';
  private readonly pool: Pool | null;

  constructor(config: ConfigService) {
    const host = config.get<string>('DB_HOST')?.trim();
    const database = config.get<string>('DB_NAME')?.trim();
    const user = config.get<string>('DB_USER')?.trim();
    const password = config.get<string>('DB_PASS');

    if (!host || !database || !user || !password) {
      this.pool = null;
      return;
    }

    const poolConfig: PoolConfig = {
      host,
      port: Number(config.get<string>('DB_PORT') || 5432),
      database,
      user,
      password,
      ssl:
        config.get<string>('DB_SSL') === 'true'
          ? { rejectUnauthorized: false }
          : false,
      max: 5,
      connectionTimeoutMillis: 750,
      statement_timeout: 2250,
      application_name: 'geo-engine-self-hosted-geocoding',
    };
    this.pool = new Pool(poolConfig);
  }

  supports(operation: GeocodingOperation): boolean {
    return (
      operation === 'forward' ||
      operation === 'reverse' ||
      operation === 'address-autocomplete'
    );
  }

  async execute(request: ProviderRequest): Promise<ProviderExecution> {
    if (!this.pool) {
      throw Object.assign(new Error('Self-hosted OSM database is not configured'), {
        code: 'SELF_HOSTED_NOT_CONFIGURED',
      });
    }

    try {
      const rows = await this.findFeatures(request);
      if (rows.length === 0 && !(await this.hasSearchableFeatures())) {
        throw Object.assign(
          new Error('No searchable OSM features have been imported yet'),
          { code: 'SELF_HOSTED_NOT_SEEDED' },
        );
      }
      return {
        data: { results: rows.map((row, index) => this.toStandardResult(row, index + 1)) },
        raw_response_provider: {
          type: 'FeatureCollection',
          features: rows.map((row) => ({
            type: 'Feature',
            id: `${row.osm_type}/${row.osm_id}`,
            geometry: row.geometry,
            properties: {
              osm_type: row.osm_type,
              osm_id: row.osm_id,
              name: row.name,
              class: row.feature_class,
              type: row.feature_type,
              tags: row.tags,
              distance_meters: row.distance_meters ?? null,
              source_import: {
                sha256: row.source_import_sha256,
                file_name: row.source_file_name,
                imported_at: row.source_imported_at,
              },
            },
          })),
        },
      };
    } catch (error) {
      const failure = error as { code?: string; name?: string };
      if (
        failure.code === '57014' ||
        failure.name === 'QueryReadTimeoutError' ||
        failure.name === 'TimeoutError'
      ) {
        throw Object.assign(new Error('Self-hosted geocoding query timed out'), {
          code: 'SELF_HOSTED_TIMEOUT',
          cause: error,
        });
      }
      if (failure.code === 'SELF_HOSTED_NOT_SEEDED') {
        throw error;
      }
      throw Object.assign(new Error('Self-hosted OSM database is unavailable'), {
        code: failure.code === 'SELF_HOSTED_NOT_CONFIGURED'
          ? failure.code
          : 'SELF_HOSTED_UNAVAILABLE',
        cause: error,
      });
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  private async findFeatures(request: ProviderRequest): Promise<FeatureRow[]> {
    if (request.operation === 'reverse') {
      const result = await this.pool!.query<FeatureRow>(
        `
          SELECT ${RESULT_SELECT},
            ST_Distance(
              ST_PointOnSurface(f.geom)::geography,
              ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
            ) AS distance_meters
          FROM geo_osm.features AS f
          ${COUNTRY_LOOKUP}
          WHERE f.feature_class NOT IN ('country_boundary', 'boundary')
            AND ST_DWithin(
              f.geom::geography,
              ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
              250
            )
          ORDER BY
            CASE f.feature_class
              WHEN 'address' THEN 0
              WHEN 'building' THEN 1
              WHEN 'poi' THEN 2
              WHEN 'place' THEN 3
              WHEN 'street' THEN 4
              ELSE 5
            END,
            distance_meters ASC
          LIMIT $3`,
        [request.longitude, request.latitude, request.limit],
      );
      return result.rows;
    }

    if (
      request.operation !== 'forward' &&
      request.operation !== 'address-autocomplete'
    ) {
      throw new Error(`Unsupported self-hosted operation: ${request.operation}`);
    }

    const query = request.query.trim().toLowerCase();
    const isAutocomplete = request.operation === 'address-autocomplete';
    const matchCondition = isAutocomplete
      ? `(
          f.search_text ILIKE $1 || '%'
          OR f.name ILIKE $1 || '%'
          OR f.formatted_address ILIKE $1 || '%'
          OR f.search_text ILIKE '%' || $1 || '%'
        )`
      : `(
          f.search_text % $1
          OR f.name % $1
          OR f.formatted_address % $1
          OR f.search_text ILIKE '%' || $1 || '%'
        )`;
    const score = isAutocomplete
      ? `GREATEST(
          CASE WHEN f.name ILIKE $1 || '%' THEN 1.0 ELSE 0.0 END,
          CASE WHEN f.formatted_address ILIKE $1 || '%' THEN 0.95 ELSE 0.0 END,
          CASE WHEN f.search_text ILIKE $1 || '%' THEN 0.9 ELSE 0.0 END,
          CASE WHEN f.search_text ILIKE '%' || $1 || '%' THEN 0.8 ELSE 0.0 END
        )`
      : `GREATEST(
          similarity(f.name, $1),
          similarity(f.formatted_address, $1),
          similarity(f.search_text, $1)
        )`;
    const result = await this.pool!.query<FeatureRow>(
      `
        SELECT ${RESULT_SELECT}, ${score} AS score
        FROM geo_osm.features AS f
        ${COUNTRY_LOOKUP}
        WHERE f.feature_class <> 'country_boundary'
          AND ${matchCondition}
          AND ($2::char(2) IS NULL OR upper(COALESCE(f.country_code, boundary.country_code)) = $2)
        ORDER BY
          score DESC,
          CASE f.feature_class
            WHEN 'address' THEN 0
            WHEN 'place' THEN 1
            WHEN 'poi' THEN 2
            WHEN 'building' THEN 3
            WHEN 'street' THEN 4
            ELSE 5
          END,
          f.name ASC NULLS LAST
        LIMIT $3`,
      [query, 'countryCode' in request ? request.countryCode : null, request.limit],
    );
    return result.rows;
  }

  private async hasSearchableFeatures(): Promise<boolean> {
    const result = await this.pool!.query<{ has_features: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM geo_osm.features LIMIT 1) AS has_features',
    );
    return result.rows[0]?.has_features ?? false;
  }

  private toStandardResult(row: FeatureRow, rank: number): StandardAddressResult {
    const address = emptyAddress();
    address.houseNumber = row.house_number ?? null;
    address.street = row.street ?? null;
    address.district = row.district ?? null;
    address.city = row.city ?? null;
    address.county = row.county ?? null;
    address.state = row.state ?? null;
    address.postcode = row.postcode ?? null;
    address.country = row.country ?? row.country_name ?? null;
    address.countryCode = row.country_code?.toUpperCase() ?? null;

    const addressLine = (row as FeatureRow & { address_line?: string | null }).address_line;
    const formattedAddress =
      [
        addressLine ?? row.name ?? address.street ?? address.houseNumber,
        address.city,
        address.district,
        address.state,
        address.postcode,
        address.country,
      ]
        .filter((part, index, parts) => part && parts.indexOf(part) === index)
        .join(', ') || row.formatted_address || null;
    const latitude = row.latitude === null ? null : Number(row.latitude);
    const longitude = row.longitude === null ? null : Number(row.longitude);
    const confidence = row.score === null ? null : Math.max(0, Math.min(1, Number(row.score)));

    return {
      name: row.name ?? null,
      formattedAddress,
      latitude: Number.isFinite(latitude) ? latitude : null,
      longitude: Number.isFinite(longitude) ? longitude : null,
      address,
      match: {
        rank,
        confidence: Number.isFinite(confidence) ? confidence : null,
        level: row.feature_type ?? row.feature_class ?? null,
        coordinateMethod:
          row.geometry?.type === 'Point' ? 'exact' : null,
      },
    };
  }
}
