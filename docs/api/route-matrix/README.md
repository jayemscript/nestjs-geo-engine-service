# Route Matrix API

Route Matrix returns road distance and estimated travel time for every ordered source and target pair. It is a generic coordinate API that any registered project can call from its own backend. The caller keeps its own records and business rules. Geo Engine receives only coordinates, route options and registered application credentials.

## Authentication

Register a project and issue its credential with the existing application commands. See [Setup and authentication](/setup). Keep the credential and the provider key on a trusted server.

| Header | Required | Meaning |
| --- | --- | --- |
| `Content-Type` | Yes | `application/json` |
| `x-app-id` | Yes | Slug for a registered Geo Engine application. |
| `x-api-key` | Yes | Credential issued to that application. |
| `x-provider-key` | No | Provider selector. Use `geoapify` to select Geoapify explicitly. |

Send `POST /route-matrix/calculate`. A successful request returns `200` with one row for each source and one column for each target.

```bash
curl --request POST 'http://localhost:8000/route-matrix/calculate' \
  --header 'Content-Type: application/json' \
  --header 'x-app-id: <registered-project-slug>' \
  --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: geoapify' \
  --data '{
    "sources": [
      { "latitude": 14.536, "longitude": 121.024 },
      { "latitude": 14.540, "longitude": 121.039 }
    ],
    "targets": [
      { "latitude": 14.546, "longitude": 121.030 },
      { "latitude": 14.550, "longitude": 121.040 }
    ],
    "mode": "drive"
  }'
```

## Request

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `sources` | array of coordinates | Yes | Ordered WGS 84 coordinates. Their indexes identify response rows. |
| `targets` | array of coordinates | Yes | Ordered WGS 84 coordinates. Their indexes identify response columns. |
| `mode` | string | Yes | `drive`, `walk` or `bicycle`. |
| `trafficModel` | string | No | `freeFlow` by default. `approximated` is supported for drive mode. It does not use live traffic or departure time. |
| `avoid` | array of strings | No | Route preferences. Drive supports `tolls`, `highways` and `ferries`. Walk and bicycle support `ferries`. |
| `cacheMode` | string | No | `default` reuses an exact result within the selected cache window. `no-store` skips result reuse and coalescing. Both modes use request and provider limits. |

Each coordinate has a numeric `latitude` from -90 to 90 and `longitude` from -180 to 180. Both axes must have at least one coordinate. The service accepts up to 25 coordinates on each axis and 400 pairs per request. It preserves order and duplicate coordinates.

## Response

`data.cells[sourceIndex][targetIndex]` describes travel from that source to that target. Routes are directed. Swapping the axes can produce different travel times.

```json
{
  "data": {
    "sourceCount": 2,
    "targetCount": 2,
    "sources": [
      { "inputIndex": 0, "requested": { "latitude": 14.536, "longitude": 121.024 } },
      { "inputIndex": 1, "requested": { "latitude": 14.54, "longitude": 121.039 } }
    ],
    "targets": [
      { "inputIndex": 0, "requested": { "latitude": 14.546, "longitude": 121.03 } },
      { "inputIndex": 1, "requested": { "latitude": 14.55, "longitude": 121.04 } }
    ],
    "cells": [
      [
        { "sourceIndex": 0, "targetIndex": 0, "status": "reachable", "distanceMeters": 0, "durationSeconds": 0 },
        { "sourceIndex": 0, "targetIndex": 1, "status": "reachable", "distanceMeters": 4820, "durationSeconds": 930 }
      ],
      [
        { "sourceIndex": 1, "targetIndex": 0, "status": "unreachable", "distanceMeters": null, "durationSeconds": null },
        { "sourceIndex": 1, "targetIndex": 1, "status": "reachable", "distanceMeters": 1200, "durationSeconds": 240 }
      ]
    ]
  },
  "meta": {
    "provider": "geoapify",
    "profileRevision": "geoapify-routing-v1",
    "computedAt": "2027-01-01T10:00:00.000Z",
    "freshUntil": "2027-01-01T11:00:00.000Z",
    "attribution": "© Geoapify · © OpenStreetMap contributors"
  }
}
```

Reachable cells contain finite, nonnegative distance in meters and duration in seconds. Zero is a valid value. A provider response with either distance or time set to `null` becomes an unreachable cell with both metrics `null`. A missing or malformed cell makes the upstream response invalid. The optional `snapped` coordinate on either axis shows a provider road-network match when available.

The response preserves the source and target indexes. A project can keep its own identifier arrays beside the request and map each cell back to its records. The endpoint does not accept project-specific IDs or make ranking or assignment decisions.

## Limits, budgets and caching

The synchronous Geoapify API supports up to 1,000 pairs and 300,000 km total road distance. This service applies a maximum of 400 pairs and the existing configured per-pair distance and credit limits. A valid request that exceeds a service or provider limit returns `422 MATRIX_LIMIT_EXCEEDED` before or after provider admission as applicable.

Geoapify's base charge is `max(sourceCount, targetCount) × min(sourceCount, targetCount, 10)`. Each avoidance preference adds a credit. For each returned distance, the provider adds `floor(distanceMeters / 500000)` credits. A 20×20 matrix contains 400 pairs and costs 200 base credits before surcharges. The existing `GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST` setting is the request ceiling. For example, an 8-credit ceiling rejects a 10×1 matrix because its base cost is 10 credits. Routing and Route Matrix share the provider's daily credit allowance, request rate and in-flight limit.

Use the existing `.env.example` settings. No matrix-specific environment variables are needed. `ROUTING_ENABLED` must be `true` to enable this operation, and the operator must have verified the existing Geoapify credit and distance settings before enabling paid requests.

Default cache reuse is application-scoped and exact. The Redis and PostgreSQL windows start at `meta.computedAt`.

| Traffic model | Redis | PostgreSQL |
| --- | ---: | ---: |
| `freeFlow` | 5 minutes | 1 hour |
| `approximated` | 1 minute | 5 minutes |

Every application has an independent cache. One application's request or invalidation does not read, replace or delete another application's results. `no-store` bypasses result reuse, while the caller still consumes the app request limit and shared provider budget. The HTTP response always carries `Cache-Control: no-store` so intermediaries do not retain results.

## Errors

| Status | Code | Meaning |
| ---: | --- | --- |
| 400 | Validation error or `UNKNOWN_PROVIDER` | Missing or invalid fields, invalid coordinates or an unknown provider name. |
| 401 | Authentication error | The application slug or credential is missing, expired, revoked or does not match. |
| 422 | `MATRIX_LIMIT_EXCEEDED` | Dimensions, estimated credit bound or route distance exceed a configured limit. |
| 422 | `PROVIDER_FEATURE_UNAVAILABLE` | The selected provider does not support the requested route options. |
| 429 | `RATE_LIMIT_EXCEEDED` or provider limit | The application or shared Geoapify request limit was reached. A reliable provider reset includes `Retry-After`. |
| 502 | `PROVIDER_INVALID_RESPONSE` | Geoapify returned malformed or incomplete data. |
| 503 | `PROVIDER_ADMISSION_UNAVAILABLE` | The shared provider budget or Redis admission state cannot be verified. |
| 503 | `COMPUTE_IN_PROGRESS` | Another request is calculating the same cacheable matrix. Retry shortly. |
| 504 | `PROVIDER_TIMEOUT` | Geoapify did not respond before the deadline. The attempt may have been billed. |

`GET /docs` contains the generated OpenAPI contract when Swagger is enabled. Keep the provider attribution when displaying or redistributing results under the applicable Geoapify terms.
