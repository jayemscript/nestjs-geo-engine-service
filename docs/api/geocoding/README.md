# Geocoding API

Geocoding handles full addresses, places, coordinates, approximate IP locations, and timezones. Use the Address API for country and administrative-area pickers. Use these endpoints when a consumer needs street or building suggestions or coordinates.

All routes require `x-app-id` and `x-api-key` application credentials. Send `x-provider-key` with Geocoding requests to select `geoapify`, `photon-komoot`, or `maplibre`. This is a provider selector, not a BYOK secret. Without it, address routes use Photon and IP/timezone routes use Geoapify. `maplibre` selects the Photon adapter. Responses report the provider that supplied the result. The previous spelling `x-provide-key` remains accepted for compatibility.

Forward, reverse, and full-address autocomplete share a default quota of 60 requests per consuming app per rolling minute. IP and timezone each have a separate default of 30 requests per minute. See the [rate-limiting guide](../rate-limiting/README.md) for optional overrides and deployment behavior.

## Postman setup

Create environment variables for `baseUrl` (`http://localhost:8000`), `appId` (registered application slug), and `apiKey` (application credential). Add `x-app-id: {{appId}}` and `x-api-key: {{apiKey}}` to each protected request. Add `x-provider-key: photon-komoot` for Photon, `x-provider-key: maplibre` for its alias, or `x-provider-key: geoapify` for Geoapify. Server-side Geoapify calls require the existing `GEOAPIFY_API_KEY` environment setting; `x-provider-key` does not contain that secret. Set `PHOTON_BASE_URL` only when pointing at another Photon endpoint.

## Endpoints

| Method and path | Query parameters | Purpose |
| --- | --- | --- |
| `GET /geocoding/forward` | `q`, optional `countryCode`, `limit` | Address/place to coordinates |
| `GET /geocoding/reverse` | `lat`, `lon`, optional `limit` | Coordinates to nearby addresses/places |
| `GET /geocoding/address-autocomplete` | `q`, optional `countryCode`, `limit` | Full street/building suggestions |
| `GET /geocoding/ip` | Required `ip` | Approximate IPv4/IPv6 location |
| `GET /geocoding/timezone` | `lat`, `lon`, optional `at` | Timezone, local time, offset, next change |

All success responses use `{ "provider": "...", "data": ..., "raw_response_provider": ... }`. `data` is the provider-independent normalized result. `raw_response_provider` is the parsed JSON body returned by the provider, included for transparency and troubleshooting. Forward and autocomplete accept 2–200 and 3–200 characters respectively. Search limits are 1–10, default 5. Reverse limit defaults to 1. Coordinates must be in their geographic ranges. The timezone `at` value must be RFC 3339 with an explicit offset or `Z`, within `2025-01-01` to `2031-12-31` UTC as supported by Geoapify.

## cURL examples

```bash
curl --get 'http://localhost:8000/geocoding/forward' \
  --header 'x-app-id: postman' --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: photon-komoot' \
  --data-urlencode 'q=38 Upper Montagu Street, Westminster, London' \
  --data-urlencode 'countryCode=GB' --data-urlencode 'limit=5'
```

```bash
curl --get 'http://localhost:8000/geocoding/reverse' \
  --header 'x-app-id: postman' --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: photon-komoot' \
  --data-urlencode 'lat=51.5138' --data-urlencode 'lon=-0.1436'
```

```bash
curl --get 'http://localhost:8000/geocoding/address-autocomplete' \
  --header 'x-app-id: postman' --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: photon-komoot' \
  --data-urlencode 'q=38 Upper Montagu' --data-urlencode 'countryCode=GB'
```

```bash
curl --get 'http://localhost:8000/geocoding/ip' \
  --header 'x-app-id: postman' --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: geoapify' \
  --data-urlencode 'ip=129.6.15.28'
```

```bash
curl --get 'http://localhost:8000/geocoding/timezone' \
  --header 'x-app-id: postman' --header 'x-api-key: <credential-id>.<secret>' \
  --header 'x-provider-key: geoapify' \
  --data-urlencode 'lat=40.758' --data-urlencode 'lon=-73.9855' \
  --data-urlencode 'at=2027-01-15T14:00:00Z'
```

## Standard response shapes

Forward, reverse, and autocomplete all return a `data.results` array. Each result always has the same keys. Missing scalar values are `null`, and a successful search with no matches returns an empty array.

```json
{
  "provider": "photon-komoot",
  "raw_response_provider": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "geometry": { "type": "Point", "coordinates": [-0.12, 51.5] },
        "properties": { "name": "Example Building", "housenumber": "10", "street": "Example Street", "city": "Example City", "country": "Example Country", "countrycode": "EX" }
      }
    ]
  },
  "data": {
    "results": [
      {
        "name": "Example Building",
        "formattedAddress": "Example Building, 10 Example Street, Example City, Example Country",
        "latitude": 51.5,
        "longitude": -0.12,
        "address": {
          "houseNumber": "10", "street": "Example Street", "district": null,
          "city": "Example City", "county": null, "state": null, "postcode": null,
          "country": "Example Country", "countryCode": "EX"
        },
        "match": { "rank": 1, "confidence": null, "level": "building", "coordinateMethod": null }
      }
    ]
  }
}
```

`match.confidence` is `null` when the provider supplies no confidence score. `match.coordinateMethod` is `exact`, `interpolated`, or `null` only when the provider identifies it. The engine does not invent confidence, coordinate precision, or interpolation. Provider search performs typo-tolerant matching, ranking, and address formatting. Search inputs are normalized consistently while preserving accents and address details.

IP responses include nullable `ip`, `country`, `countryCode`, `region`, `city`, `latitude`, and `longitude`. IP location is approximate and fields can be absent. Timezone responses include `latitude`, `longitude`, `at`, nullable `tzdbVersion`, and a `timezones` array. Each timezone has nullable offset and local-time fields and a nullable `nextTransition`. Transition offsets are expressed in seconds and may change by other than one hour.

## Provider fallback and errors

An address request explicitly selecting Geoapify falls back to Photon for provider throttling, timeouts, network errors, and provider 5xx errors. A missing or rejected Geoapify key is returned directly. IP and timezone require a working Geoapify key. Photon is a public fair-use demo service and may throttle requests or be unavailable. [Photon public API terms](https://photon.komoot.io/)

Errors use the service error envelope with a stable `code`. `PROVIDER_KEY_MISSING` means configure `GEOAPIFY_API_KEY` on the engine server. `PROVIDER_KEY_INVALID` means check that key. Other codes include `UNKNOWN_PROVIDER`, `PROVIDER_DEFERRED`, `PROVIDER_FEATURE_UNAVAILABLE`, `PROVIDER_UNAVAILABLE`, `PROVIDER_RATE_LIMITED`, `PROVIDER_TIMEOUT`, and `PROVIDER_INVALID_RESPONSE`.

## Consumer workflow and attribution

Use `/address/countries`, country area types, area browsing, and the existing Address autocomplete for the administrative picker. Once the user wants to complete a street/building address, call `/geocoding/address-autocomplete`. Save the selected formatted address and coordinates returned in the standard result.

Display the required provider and OpenStreetMap attribution where geocoding results are presented. Geoapify free-tier usage also requires Geoapify attribution. [Geoapify terms](https://www.geoapify.com/terms-and-conditions/)
