# NestJS Geo Engine Service

A stateless geospatial API for consuming applications. The service currently provides application credential management, a read-only administrative address catalog, and provider-backed geocoding. Consumer apps can call the Geo Engine through their backend-for-frontend (BFF), keeping service and provider credentials on the server.

## Current features

### Application management and authentication

Protected API routes require the consuming application's slug in `x-app-id` and its credential in `x-api-key`. Credentials are stored as hashes and can be created, reissued, revoked, or expired using the application command-line entry point. Newly issued secrets are printed once.

### Administrative address catalog

The Address API provides read-only access to seeded countries and administrative areas. It supports listing countries and area types, browsing hierarchy, looking up an area with its ancestors, and prefix autocomplete. This catalog is intended for country/region/city and similar dropdowns. It does not provide street or building addresses.

### Geocoding

The Geocoding API provides forward geocoding, reverse geocoding, full-address autocomplete, IP geolocation, and timezone lookup. Provider responses are normalized into a shared structure, with source data also available in `raw_response_provider` for transparency.

Forward, reverse, and full-address autocomplete use the self-hosted OSM dataset by default and call Photon if the local dataset is not configured or temporarily unavailable. A successful local search with no matches returns an empty result and does not call Photon. Use `x-provider-key: self-hosted` to force local-only lookups, `photon-komoot` or `maplibre` to select Photon, or `geoapify` for Geoapify. IP and timezone continue to use Geoapify and require the existing server-side `GEOAPIFY_API_KEY` value.

The optional OSM dataset is stored in the existing PostgreSQL database in its own `geo_osm` schema with PostGIS. Operators can add country, continent, or planet PBF extracts through the seed command. Imports are additive: existing `(osm_type, osm_id)` records keep their original values and only unseen IDs are inserted.

Google Maps and Mapbox are listed as deferred providers. There is no persistence or cache for geocoding requests.

### Maps

The Maps API lists provider styles and proxies authenticated Geoapify raster tiles using the existing server-side `GEOAPIFY_API_KEY`. The keyless OpenFreeMap styles remain the web viewer defaults. The web app's interactive map does not request paid tiles. Private consuming apps can load the catalog and proxy paid tiles through their own BFF. Self-hosted map tiles are deferred.

## Requirements

- Node.js compatible with the repository's TypeScript target
- pnpm, as used by the Makefile
- PostgreSQL configured for the address catalog and application credentials
- PostgreSQL with the `postgis` and `pg_trgm` extensions enabled for self-hosted OSM geocoding
- osm2pgsql 2.x on `PATH` when importing a PBF
- Optional Geoapify account API key for Geoapify-backed operations

## Configuration and startup

Copy `.env.example` to `.env` and configure the PostgreSQL connection values. The example already includes the provider key settings. Geoapify-backed requests need a real `GEOAPIFY_API_KEY`. The example placeholder is treated as missing. `PHOTON_BASE_URL` is an optional endpoint override and defaults to `https://photon.komoot.io`.

Apply the database migrations:

```bash
make run_migration
```

Start the service:

```bash
pnpm start:dev
```

The default local API URL is `http://localhost:8000`. When `SWAGGER_ENABLED=true`, interactive API docs are available at `http://localhost:8000/docs`.

## Self-hosted OSM geocoding

The OSM schema uses the existing `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS`, and `DB_SSL` settings. It does not need a second database or extra OSM credential variables. The configured database user must be able to create the `geo_osm` and temporary `geo_osm_stage` schemas and their tables and indexes during seeding. Enable the `postgis` and `pg_trgm` extensions in the existing database before importing. Install osm2pgsql 2.x and add it to `PATH` so the seed command can run it.

Place an extract such as `philippines-latest.osm.pbf` in the ignored repository `imports/` folder and seed it:

```bash
make geocoding_seed file=philippines-latest.osm.pbf
```

PowerShell users without Make can run:

```powershell
npm run geocoding:seed -- --file philippines-latest.osm.pbf
```

The same command accepts country, continent, or planet `.pbf` extracts. The import logs the file checksum, accepted features, inserted rows, existing IDs skipped, and rejected features. An exact checksum is skipped on repeat. A newer file adds new OSM IDs but does not refresh or delete existing rows. See the [self-hosted geocoding guide](web-app/docs/self-hosting.md) for Windows PostgreSQL/PostGIS/osm2pgsql setup and database extension instructions.

For local development, create the development applications and credentials:

```bash
pnpm app -- seed-dev
```

The command prints each new credential once. Use that value as `x-api-key` with its application slug as `x-app-id`. Keep these credentials and the Geoapify key in the BFF or other server environment. Do not put them in browser code.

Other application credential commands:

```bash
pnpm app -- create <slug> "<name>" <client-type>
pnpm app -- issue <slug>
pnpm app -- revoke <credential-id>
pnpm app -- expire <credential-id>
```

## API documentation

- [Address API](docs/api/address/README.md) includes administrative catalog endpoints and Postman/cURL examples.
- [Geocoding API](docs/api/geocoding/README.md) includes provider selection, normalized and raw provider response examples, errors, and Postman/cURL requests.
- [Maps API](docs/api/maps/README.md) covers style catalog and tile endpoints, keyless styles, Geoapify setup, and Postman/cURL requests.
- [Self-hosted Geocoding guide](web-app/docs/self-hosting.md) explains the PostGIS dataset and PBF import workflow.

## Typical client architecture

```text
web or mobile client → application BFF → Geo Engine API
```

The client can render maps with a mapping library such as MapLibre and use the Geo Engine for address search, reverse lookup, IP estimates, and timezone data. Map rendering and basemap tile hosting are separate from this service's geocoding providers. Map tiles have their own provider terms and attribution requirements.
