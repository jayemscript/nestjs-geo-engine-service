# Routing API

The Routing API calculates a road-network route for ordered coordinates. It returns distance in meters, estimated travel time in seconds, route geometry, one leg for each pair of stops, and optional turn-by-turn steps. Travel time is an estimate, not a live traffic prediction. Addresses must be resolved to coordinates before a route request.

## Authentication and setup

Every request needs `x-app-id` and `x-api-key` credentials issued to your Geo Engine application. See [Setup and authentication](/setup). The Geo Engine server supplies its own provider credentials. You can set `x-provider-key: geoapify` to select Geoapify explicitly. Do not send a Geoapify credential in the request.

| Header | Required | Meaning |
| --- | --- | --- |
| `Content-Type` | Yes | Send `application/json`. |
| `x-app-id` | Yes | Slug of the registered Geo Engine application. |
| `x-api-key` | Yes | Full application credential in `<credential-id>.<secret>` format. |
| `x-provider-key` | No | Provider name. Use `geoapify` to select Geoapify explicitly. It is not a provider API key. |

`POST /routing/calculate` accepts JSON and returns HTTP `200` when the provider confirms a usable route.

```bash
curl --request POST 'http://localhost:8000/routing/calculate' \
  --header 'Content-Type: application/json' \
  --header 'x-app-id: postman' \
  --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: geoapify' \
  --data '{
    "waypoints": [
      { "latitude": 37.7749, "longitude": -122.4194 },
      { "latitude": 37.7842, "longitude": -122.4096 }
    ],
    "mode": "drive",
    "includeSteps": true,
    "language": "en"
  }'
```

## Deployment controls

Routing is disabled by default. To enable it, set `ROUTING_ENABLED=true` and configure `GEOAPIFY_API_KEY`, `GEOAPIFY_ROUTING_DAILY_CREDIT_LIMIT`, `GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST`, and `GEOAPIFY_ROUTING_MAX_DISTANCE_METERS`. Set `GEOAPIFY_ROUTING_CREDIT_BOUND_VERIFIED=true` only after staging confirms the credit bound for the admitted routes. The service reserves that maximum before contacting Geoapify and records actual returned usage after the call. It groups provider usage under an internal default quota scope. All applications share the provider daily credit limit; there is no per-application daily credit cap. Other routing limits use built-in defaults. The result cache defaults to `no-store`.

The default cache policy is `no-store`. Routing admission and optional result reuse use the existing `REDIS_URL` and `REDIS_PASSWORD` settings when Redis is available. If Redis is unavailable, the service falls back to process-local memory for admission, circuit state, and result reuse. Rate and in-flight limits then apply separately in each running service process; PostgreSQL daily credit budgets remain shared. Result reuse remains unavailable until the operator selects an approved reuse policy.

## Request

Send a JSON object to `POST /routing/calculate`. `waypoints` and `mode` are required. All other body fields are optional.

| Field | Type | Required | Meaning and accepted values |
| --- | --- | --- | --- |
| `waypoints` | array of coordinate objects | Yes | 2–25 WGS 84 coordinates in travel order. First is the start, last is the destination, and each interior coordinate is a stop. The route has one leg for each consecutive pair. |
| `mode` | string | Yes | `drive`, `walk`, or `bicycle`. |
| `trafficModel` | string | No | `freeFlow` (default) uses uncongested speeds. `approximated` asks the provider to account for typical traffic effects and is supported for `drive` only. Neither uses departure time or reports live traffic. |
| `avoid` | array of strings | No | Route preferences: `tolls` avoids toll roads, `highways` avoids highways, and `ferries` avoids ferry segments. `drive` supports all three; `walk` and `bicycle` support `ferries`. Options cannot repeat and are not guaranteed if the provider has no suitable alternative. |
| `includeSteps` | boolean | No | Defaults to `false`. Set `true` to include turn instructions for each leg. |
| `language` | string | No | Instruction language. Accepted only when `includeSteps` is `true`; defaults to `en`. Supported values: `bg`, `ca`, `cs`, `da`, `de`, `el`, `en`, `en-GB`, `es`, `et`, `fi`, `fr`, `hi`, `hu`, `it`, `ja`, `nb-NO`, `nl`, `pl`, `pt`, `pt-BR`, `ro`, `ru`, `sk`, `sl`, `sv`, `tr`, `uk`. |
| `cacheMode` | string | No | `default` (default) follows the operator's cache policy. `no-store` skips route-result reuse and request coalescing. Both modes still use provider admission and credit accounting. |

Each waypoint has this structure:

| Field | Type | Meaning and valid range |
| --- | --- | --- |
| `latitude` | number | Latitude in decimal degrees, from `-90` to `90`. |
| `longitude` | number | Longitude in decimal degrees, from `-180` to `180`. |

The full request shape is:

```json
{
  "waypoints": [
    { "latitude": 37.7749, "longitude": -122.4194 },
    { "latitude": 37.7842, "longitude": -122.4096 },
    { "latitude": 37.7895, "longitude": -122.4011 }
  ],
  "mode": "drive",
  "trafficModel": "approximated",
  "avoid": ["tolls"],
  "includeSteps": true,
  "language": "en",
  "cacheMode": "no-store"
}
```

If the server's configured maximum route distance or per-request credit bound is exceeded, the API returns `422`. There is no application-level waypoint snap-distance rejection. Check each returned `snapped` coordinate if the provider's road-network position matters to your app.

## Multi-stop trip

For a rider going from their current location to a pickup, then to a drop-off, submit all three positions in order:

```json
{
  "waypoints": [
    { "latitude": 37.7749, "longitude": -122.4194 },
    { "latitude": 37.7842, "longitude": -122.4096 },
    { "latitude": 37.7895, "longitude": -122.4011 }
  ],
  "mode": "drive"
}
```

The response contains two legs: start to pickup, then pickup to drop-off. `data.waypoints` preserves each input index and requested coordinate, and includes the provider's snapped coordinate when it differs. Review requested and snapped locations when precision matters.

The returned duration is an estimated number of seconds. If your app has an intended departure time, add `durationSeconds` to that time for an estimated arrival. This is not a departure-time or live-traffic forecast.

## Response

The API returns HTTP `200` with a `data` object and a `meta` object. The field names and types are:

| Field | Type | Meaning |
| --- | --- | --- |
| `data.distanceMeters` | number | Total route distance in meters. |
| `data.durationSeconds` | number | Total estimated travel time in seconds. It may contain a decimal. |
| `data.geometry` | object | GeoJSON `MultiLineString`. `type` is `MultiLineString`; `coordinates` is an array of line arrays. Coordinates inside geometry are `[longitude, latitude]`, unlike waypoint objects. There is one line per leg. |
| `data.waypoints` | array | One entry per input waypoint, in the same order. |
| `data.legs` | array | One entry per consecutive waypoint pair. For `N` input waypoints, the response has `N - 1` legs. |
| `meta.provider` | string | Provider that calculated the route; currently `geoapify`. |
| `meta.profileRevision` | string | Identifier for the server's routing profile configuration. |
| `meta.computedAt` | string | ISO 8601 timestamp for the route calculation. |
| `meta.freshUntil` | string or `null` | ISO 8601 cache freshness expiry when result reuse is enabled; `null` when the result is not cached. |
| `meta.attribution` | string | Provider and map data attribution to preserve when displaying the result. |
| `meta.fallbackFrom` | string, optional | Original provider name if a fallback provider produced the result. The current Geoapify-only setup does not return this field. |

Each item in `data.waypoints` has:

| Field | Type | Meaning |
| --- | --- | --- |
| `inputIndex` | integer | Zero-based position in the request's `waypoints` array. |
| `requested` | coordinate object | The original latitude and longitude sent by the caller. |
| `snapped` | coordinate object, optional | The provider's road-network coordinate when it differs from the requested point. |

Each item in `data.legs` has:

| Field | Type | Meaning |
| --- | --- | --- |
| `distanceMeters` | number | Distance for this leg. |
| `durationSeconds` | number | Estimated time for this leg. |
| `geometryPartIndex` | integer | Zero-based index of the matching line in `data.geometry.coordinates`. |
| `steps` | array, optional | Present when `includeSteps` is `true`; may be empty if the provider returns no instructions. |

Each `steps` item has:

| Field | Type | Meaning |
| --- | --- | --- |
| `instruction` | string | Turn or movement instruction text. |
| `distanceMeters` | number | Distance covered by this instruction. |
| `durationSeconds` | number | Estimated time for this instruction. |
| `fromIndex` | integer | Inclusive starting index in the line identified by `geometryPartIndex`. |
| `toIndex` | integer | Inclusive ending index in that same line. |

This example includes all response fields for a three-waypoint request. Geometry coordinates are simplified to show the structure; a real response can contain many more points.

```json
{
  "data": {
    "distanceMeters": 3627,
    "durationSeconds": 481.884,
    "geometry": {
      "type": "MultiLineString",
      "coordinates": [
        [[-122.419449, 37.774939], [-122.409625, 37.784323]],
        [[-122.409625, 37.784323], [-122.400535, 37.789055]]
      ]
    },
    "waypoints": [
      { "inputIndex": 0, "requested": { "latitude": 37.7749, "longitude": -122.4194 }, "snapped": { "latitude": 37.774939, "longitude": -122.419449 } },
      { "inputIndex": 1, "requested": { "latitude": 37.7842, "longitude": -122.4096 }, "snapped": { "latitude": 37.784323, "longitude": -122.409625 } },
      { "inputIndex": 2, "requested": { "latitude": 37.7895, "longitude": -122.4011 }, "snapped": { "latitude": 37.789055, "longitude": -122.400535 } }
    ],
    "legs": [
      {
        "distanceMeters": 1993,
        "durationSeconds": 253.258,
        "geometryPartIndex": 0,
        "steps": [{ "instruction": "Continue along the road", "distanceMeters": 1993, "durationSeconds": 253.258, "fromIndex": 0, "toIndex": 1 }]
      },
      {
        "distanceMeters": 1634,
        "durationSeconds": 228.626,
        "geometryPartIndex": 1,
        "steps": [{ "instruction": "Continue along the road", "distanceMeters": 1634, "durationSeconds": 228.626, "fromIndex": 0, "toIndex": 1 }]
      }
    ]
  },
  "meta": {
    "provider": "geoapify",
    "profileRevision": "geoapify-routing-v1",
    "computedAt": "<ISO-8601 timestamp>",
    "freshUntil": null,
    "attribution": "© Geoapify · © OpenStreetMap contributors"
  }
}
```

The error response uses a separate shape. `code` is included when the API provides a specific error code.

| Field | Type | Meaning |
| --- | --- | --- |
| `statusCode` | integer | HTTP status code. |
| `message` | string | Human-readable explanation. |
| `error` | string | HTTP status label. |
| `code` | string, optional | Stable machine-readable error code. |
| `timestamp` | string | ISO 8601 time when the error was returned. |
| `path` | string | Requested API path. |

```json
{
  "statusCode": 422,
  "message": "No drivable route connects the requested waypoints.",
  "error": "Unprocessable Request",
  "code": "ROUTE_NOT_FOUND",
  "timestamp": "2026-12-22T07:09:46.697Z",
  "path": "/routing/calculate"
}
```

## Errors, quota, and billing

Invalid coordinates, missing fields, unsupported values, and too many waypoints return HTTP `400`. Missing or invalid application credentials return `401`. A known but unsupported provider feature or configured distance or credit bound returns `422`. A confirmed no-path result returns `422 ROUTE_NOT_FOUND`. An invalid upstream response returns `502`; an upstream deadline returns `504`. A provider outage or unavailable shared budget service returns `503`.

Routing is limited to 30 requests per 60 seconds per application by default, with a configured maximum override of 60 requests per minute. Provider credit and requests-per-second budgets are enforced separately. A budget denial returns `429` and `Retry-After` when the provider reports a reliable reset time. See [Rate limiting](/rate-limiting).

Each consecutive waypoint pair can incur provider credits. Avoidance options can add charges. Route distance may add a charge after each completed 500 km. Check the [Geoapify Routing reference](https://apidocs.geoapify.com/docs/routing/) for current pricing. Keep attribution when displaying or reusing route results. [Geoapify attribution and terms](https://www.geoapify.com/terms-and-conditions/).

The public documentation site does not proxy requests to the paid routing provider. Use your trusted backend to attach application credentials when integrating Routing in a consumer app.

## Postman request

Import the cURL example into Postman with **Import → Raw text**, or create a `POST` request to `{{geoEngineBaseUrl}}/routing/calculate` with these headers:

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `x-app-id` | `{{appId}}` |
| `x-api-key` | `{{apiKey}}` |
| `x-provider-key` | `geoapify` |

Paste the matching JSON from the cURL or multi-stop example into **Body → raw → JSON**. Save `geoEngineBaseUrl`, `appId`, and `apiKey` in a local or private Postman environment, and keep the application credential out of shared collections.
