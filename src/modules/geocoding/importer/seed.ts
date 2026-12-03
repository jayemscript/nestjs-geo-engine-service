import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

loadEnv({ path: resolve(process.cwd(), '.env') });

const IMPORTS_DIRECTORY = resolve(process.cwd(), 'imports');
const LUA_STYLE = resolve(
  process.cwd(),
  'src/modules/geocoding/importer/osm2pgsql.lua',
);
const LOCK_KEY = 'geo-engine-self-hosted-osm-import';

const SCHEMA_SQL = [
  `CREATE SCHEMA IF NOT EXISTS geo_osm`,
  `CREATE TABLE IF NOT EXISTS geo_osm.imports (
    sha256 char(64) PRIMARY KEY,
    file_name text NOT NULL,
    file_size_bytes bigint NOT NULL,
    imported_feature_count bigint NOT NULL DEFAULT 0,
    inserted_row_count bigint NOT NULL DEFAULT 0,
    existing_id_skipped_count bigint NOT NULL DEFAULT 0,
    rejected_feature_count bigint NOT NULL DEFAULT 0,
    imported_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS geo_osm.features (
    osm_type char(1) NOT NULL CHECK (osm_type IN ('N', 'W', 'R')),
    osm_id bigint NOT NULL,
    name text,
    formatted_address text,
    house_number text,
    street text,
    district text,
    city text,
    county text,
    state text,
    postcode text,
    country text,
    country_code char(2),
    feature_class text NOT NULL,
    feature_type text,
    search_text text NOT NULL,
    tags jsonb NOT NULL,
    geom geometry(Geometry, 4326) NOT NULL,
    source_import_sha256 char(64) NOT NULL,
    source_file_name text NOT NULL,
    source_imported_at timestamptz NOT NULL,
    PRIMARY KEY (osm_type, osm_id)
  )`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_geom_gix
    ON geo_osm.features USING gist (geom)`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_geography_gix
    ON geo_osm.features USING gist ((geom::geography))`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_search_text_trgm_gin
    ON geo_osm.features USING gin (search_text gin_trgm_ops)`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_name_trgm_gin
    ON geo_osm.features USING gin (name gin_trgm_ops)`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_address_trgm_gin
    ON geo_osm.features USING gin (formatted_address gin_trgm_ops)`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_class_btree
    ON geo_osm.features (feature_class)`,
  `CREATE INDEX IF NOT EXISTS geo_osm_features_country_code_btree
    ON geo_osm.features (country_code) WHERE country_code IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS geo_osm_country_boundaries_gix
    ON geo_osm.features USING gist (geom)
    WHERE feature_class = 'country_boundary' AND country_code IS NOT NULL`,
];

function parseFileArgument(args: string[]): string {
  const index = args.indexOf('--file');
  const inline = args.find((argument) => argument.startsWith('--file='));
  const value = index >= 0 ? args[index + 1] : inline?.slice('--file='.length);
  if (!value?.trim()) {
    throw new Error(
      'Missing PBF file. Use: npm run geocoding:seed -- --file philippines-latest.osm.pbf',
    );
  }
  return value.trim();
}

async function resolveImportFile(fileArgument: string): Promise<string> {
  const candidate = isAbsolute(fileArgument)
    ? resolve(fileArgument)
    : resolve(IMPORTS_DIRECTORY, fileArgument);
  const filePath = await realpath(candidate);
  const relativePath = relative(IMPORTS_DIRECTORY, filePath);
  if (
    relativePath === '' ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error('The PBF file must be inside the repository imports/ folder.');
  }
  if (!filePath.toLowerCase().endsWith('.pbf')) {
    throw new Error('The import file must use the .pbf extension.');
  }
  const fileStat = await stat(filePath);
  if (!fileStat.isFile()) throw new Error('The import path must be a PBF file.');
  return filePath;
}

async function sha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before running the OSM import.`);
  return value;
}

function databaseConfig(): PoolConfig {
  const host = requiredEnvironment('DB_HOST');
  const database = requiredEnvironment('DB_NAME');
  const user = requiredEnvironment('DB_USER');
  const password = requiredEnvironment('DB_PASS');
  return {
    host,
    port: Number(process.env.DB_PORT || 5432),
    database,
    user,
    password,
    ssl:
      process.env.DB_SSL === 'true'
        ? { rejectUnauthorized: false }
        : false,
    max: 2,
    connectionTimeoutMillis: 5000,
    application_name: 'geo-engine-osm-importer',
  };
}

async function verifyDatabase(client: PoolClient): Promise<void> {
  const result = await client.query<{ postgis: string | null; pg_trgm: boolean }>(
    `SELECT
      (SELECT extversion FROM pg_extension WHERE extname = 'postgis') AS postgis,
      EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS pg_trgm`,
  );
  if (!result.rows[0]?.postgis || !result.rows[0]?.pg_trgm) {
    throw new Error(
      'Enable the PostGIS and pg_trgm extensions in the OSM database before importing.',
    );
  }
}

async function resetStagingSchema(client: PoolClient): Promise<void> {
  await client.query('DROP SCHEMA IF EXISTS geo_osm_stage CASCADE');
  await client.query('CREATE SCHEMA geo_osm_stage');
}

async function verifyOsm2pgsql(): Promise<void> {
  const executable = 'osm2pgsql';
  const output: Buffer[] = [];
  const child = spawn(executable, ['--version'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk));

  const version = await new Promise<string>((resolvePromise, rejectPromise) => {
    child.once('error', (error) => {
      rejectPromise(
        new Error(
          `Could not start osm2pgsql. Install osm2pgsql 2.x and add it to PATH. ${error.message}`,
        ),
      );
    });
    child.once('close', (code) => {
      if (code !== 0) {
        rejectPromise(new Error('Could not read the osm2pgsql version.'));
        return;
      }
      resolvePromise(Buffer.concat(output).toString('utf8').trim());
    });
  });
  const match = version.match(/\b(\d+)\.(\d+)(?:\.\d+)?\b/);
  if (!match || Number(match[1]) !== 2) {
    throw new Error(`osm2pgsql 2.x is required. Detected: ${version || 'unknown version'}.`);
  }
  console.log(`Using ${version}`);
}

function runOsm2pgsql(filePath: string): Promise<void> {
  const executable = 'osm2pgsql';
  const cacheMb = 800;
  const args = [
    '--output=flex',
    '--create',
    '--slim',
    '--drop',
    `--cache=${cacheMb}`,
    '--middle-schema=geo_osm_stage',
    `--style=${LUA_STYLE}`,
    `--database=${requiredEnvironment('DB_NAME')}`,
    `--host=${requiredEnvironment('DB_HOST')}`,
    `--port=${process.env.DB_PORT || '5432'}`,
    `--username=${requiredEnvironment('DB_USER')}`,
    filePath,
  ];
  const child = spawn(executable, args, {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PGPASSWORD: requiredEnvironment('DB_PASS'),
      PGSSLMODE: process.env.DB_SSL === 'true' ? 'require' : 'disable',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  child.stdout.on('data', (chunk: Buffer) => process.stdout.write(chunk));
  child.stderr.on('data', (chunk: Buffer) => process.stderr.write(chunk));

  return new Promise((resolvePromise, rejectPromise) => {
    child.once('error', (error) => {
      rejectPromise(
        new Error(
          `Could not start osm2pgsql (${executable}). Add osm2pgsql to PATH. ${error.message}`,
        ),
      );
    });
    child.once('close', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`osm2pgsql exited with status ${code ?? 'unknown'}.`));
    });
  });
}

async function publishImport(
  client: PoolClient,
  filePath: string,
  fileSize: number,
  fileHash: string,
): Promise<void> {
  const stage = await client.query<{
    feature_count: string;
    rejected_count: string;
  }>(`
    SELECT
      (SELECT count(*)::text FROM geo_osm_stage.features) AS feature_count,
      (SELECT count(*)::text FROM geo_osm_stage.rejected) AS rejected_count`);
  const featureCount = Number(stage.rows[0]?.feature_count ?? 0);
  const rejectedCount = Number(stage.rows[0]?.rejected_count ?? 0);
  const fileName = relative(IMPORTS_DIRECTORY, filePath).replaceAll('\\', '/');

  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO geo_osm.imports (
        sha256, file_name, file_size_bytes, imported_feature_count,
        inserted_row_count, existing_id_skipped_count, rejected_feature_count
      ) VALUES ($1, $2, $3, $4, 0, 0, $5)`,
      [fileHash, fileName, fileSize, featureCount, rejectedCount],
    );

    const inserted = await client.query(
      `
        WITH normalized AS (
          SELECT
            s.osm_type,
            s.osm_id,
            s.name,
            s.feature_class,
            s.feature_type,
            s.tags,
            s.geom,
            NULLIF(s.tags ->> 'addr:housenumber', '') AS house_number,
            COALESCE(NULLIF(s.tags ->> 'addr:street', ''),
              CASE WHEN s.feature_class = 'street' THEN s.name END) AS street,
            COALESCE(NULLIF(s.tags ->> 'addr:suburb', ''),
              NULLIF(s.tags ->> 'addr:district', ''),
              NULLIF(s.tags ->> 'suburb', ''),
              NULLIF(s.tags ->> 'district', '')) AS district,
            COALESCE(NULLIF(s.tags ->> 'addr:city', ''),
              NULLIF(s.tags ->> 'addr:place', ''),
              NULLIF(s.tags ->> 'is_in:city', ''),
              CASE WHEN s.feature_class = 'place'
                AND s.tags ->> 'place' IN ('city', 'town', 'village') THEN s.name END) AS city,
            COALESCE(NULLIF(s.tags ->> 'addr:county', ''),
              NULLIF(s.tags ->> 'county', '')) AS county,
            COALESCE(NULLIF(s.tags ->> 'addr:state', ''),
              NULLIF(s.tags ->> 'is_in:state', '')) AS state,
            COALESCE(NULLIF(s.tags ->> 'addr:postcode', ''),
              NULLIF(s.tags ->> 'postal_code', '')) AS postcode,
            NULLIF(s.tags ->> 'addr:country', '') AS country,
            CASE
              WHEN upper(COALESCE(s.tags ->> 'ISO3166-1:alpha2', s.tags ->> 'addr:country', '')) ~ '^[A-Z]{2}$'
                THEN upper(COALESCE(s.tags ->> 'ISO3166-1:alpha2', s.tags ->> 'addr:country'))
              WHEN upper(COALESCE(s.tags ->> 'ISO3166-1:alpha2', s.tags ->> 'addr:country', '')) ~ '^[A-Z]{2};'
                THEN substring(upper(COALESCE(s.tags ->> 'ISO3166-1:alpha2', s.tags ->> 'addr:country')) from 1 for 2)
              ELSE NULL
            END AS country_code
          FROM geo_osm_stage.features AS s
          WHERE s.geom IS NOT NULL AND NOT ST_IsEmpty(s.geom)
        ),
        address_lines AS (
          SELECT normalized.*,
            CASE
              WHEN house_number IS NOT NULL AND street IS NOT NULL
                THEN concat_ws(' ', house_number, street)
              ELSE COALESCE(NULLIF(name, ''), street, house_number)
            END AS address_line
          FROM normalized
        )
        INSERT INTO geo_osm.features (
          osm_type, osm_id, name, formatted_address, house_number, street,
          district, city, county, state, postcode, country, country_code,
          feature_class, feature_type, search_text, tags, geom,
          source_import_sha256, source_file_name, source_imported_at
        )
        SELECT
          osm_type, osm_id, name,
          NULLIF(concat_ws(', ', address_line, city, district, state, postcode, country), ''),
          house_number, street, district, city, county, state, postcode, country,
          country_code, feature_class, feature_type,
          lower(concat_ws(' ',
            NULLIF(name, ''), NULLIF(tags ->> 'name:en', ''),
            NULLIF(tags ->> 'official_name', ''), NULLIF(tags ->> 'alt_name', ''),
            house_number, street, district, city, county, state, postcode, country,
            NULLIF(tags ->> 'ref', ''), NULLIF(tags ->> 'brand', ''),
            NULLIF(tags ->> 'operator', ''), NULLIF(feature_type, ''),
            NULLIF(tags ->> 'is_in', '')
          )),
          tags, geom, $1, $2, now()
        FROM address_lines
        ON CONFLICT (osm_type, osm_id) DO NOTHING`,
      [fileHash, fileName],
    );
    const insertedCount = inserted.rowCount ?? 0;
    const skippedCount = Math.max(0, featureCount - insertedCount);

    await client.query(
      `UPDATE geo_osm.imports
        SET inserted_row_count = $2, existing_id_skipped_count = $3
        WHERE sha256 = $1`,
      [fileHash, insertedCount, skippedCount],
    );
    await client.query('COMMIT');

    console.log(`OSM import published: ${fileName}`);
    console.log(`SHA-256: ${fileHash}`);
    console.log(`Imported features: ${featureCount}`);
    console.log(`Inserted rows: ${insertedCount}`);
    console.log(`Existing IDs skipped: ${skippedCount}`);
    console.log(`Rejected features: ${rejectedCount}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function seed(fileArgument: string): Promise<void> {
  const filePath = await resolveImportFile(fileArgument);
  const fileStat = await stat(filePath);
  const fileHash = await sha256(filePath);
  const pool = new Pool(databaseConfig());
  let client: PoolClient | undefined;
  let lockAcquired = false;

  try {
    client = await pool.connect();
    await verifyDatabase(client);
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    lockAcquired = true;

    const completed = await client.query(
      'SELECT 1 FROM geo_osm.imports WHERE sha256 = $1',
      [fileHash],
    ).catch(async (error: { code?: string }) => {
      if (error.code !== '42P01' && error.code !== '3F000') throw error;
      return { rows: [] };
    });
    if (completed.rows.length > 0) {
      console.log(`Skipping ${relative(IMPORTS_DIRECTORY, filePath)}; this exact file checksum was already imported.`);
      return;
    }

    await verifyOsm2pgsql();
    for (const sql of SCHEMA_SQL) await client.query(sql);
    await resetStagingSchema(client);
    console.log(`Loading ${relative(IMPORTS_DIRECTORY, filePath)} with osm2pgsql Flex...`);
    await runOsm2pgsql(filePath);
    await publishImport(client, filePath, fileStat.size, fileHash);
    await client
      .query('DROP SCHEMA IF EXISTS geo_osm_stage CASCADE')
      .catch((error: Error) => {
        console.warn(`The import succeeded, but staging cleanup failed: ${error.message}`);
      });
  } finally {
    if (lockAcquired && client) {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => undefined);
    }
    client?.release();
    await pool.end();
  }
}

void Promise.resolve()
  .then(() => seed(parseFileArgument(process.argv.slice(2))))
  .catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown import error.';
  console.error(`OSM import failed: ${message}`);
  process.exitCode = 1;
  });
