# NestJS Geo Engine Service

A stateless geospatial API for consuming applications. The service currently provides application credential management, a read-only administrative address catalog, and provider-backed geocoding. Consumer apps can call the Geo Engine through their backend-for-frontend (BFF), keeping service and provider credentials on the server.

## Current features

### Application management and authentication

Protected API routes require the consuming application's slug in `x-app-id` and its credential in `x-api-key`. Credentials are stored as hashes and can be created, reissued, revoked, or expired using the application command-line entry point. Newly issued secrets are printed once.

### Administrative address catalog

The Address API provides read-only access to seeded countries and administrative areas. It supports listing countries and area types, browsing hierarchy, looking up an area with its ancestors, and prefix autocomplete. This catalog is intended for country/region/city and similar dropdowns. It does not provide street or building addresses.

### Geocoding

The Geocoding API provides forward geocoding, reverse geocoding, full-address autocomplete, IP geolocation, and timezone lookup. Provider responses are normalized into a shared structure, with the parsed upstream payload also available in `raw_response_provider` for transparency.

Address operations use public Photon by default. The optional `x-provide-key` header can select `photon-komoot`, its `maplibre` alias, or Geoapify. Address requests selected for Geoapify fall back to Photon for temporary provider failures. IP and timezone use Geoapify and require the existing server-side `GEOAPIFY_API_KEY` value.

Google Maps and Mapbox are listed as deferred providers. There is no persistence or cache for geocoding requests.

## Requirements

- Node.js compatible with the repository's TypeScript target
- pnpm, as used by the Makefile
- PostgreSQL configured for the address catalog and application credentials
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

## Typical client architecture

```text
web or mobile client → application BFF → Geo Engine API
```

The client can render maps with a mapping library such as MapLibre and use the Geo Engine for address search, reverse lookup, IP estimates, and timezone data. Map rendering and basemap tile hosting are separate from this service's geocoding providers. Map tiles have their own provider terms and attribution requirements.
