# Route Matrix API research and implementation plan

**Implementation status:** The approved plan has been implemented. The focused Jest suites pass. Live PostgreSQL migration and cross-application HTTP integration checks remain deployment verification work.

Any registered project can use one HTTP endpoint to get road distances and estimated travel times between ordered sets of coordinates. A project can integrate with its own backend, in any language, using its Geo Engine credentials and JSON.

## Scope and repository fit

**Keep the calculation independent of the caller.** Accept sources, targets and travel options. Return a directed matrix with indexes, distances, times, reachability and provenance. The caller maps indexes to its own records and decides how to filter, rank or act on the results. No project names, business identifiers, client libraries, region assumptions or application-specific rules belong in the calculation.

**Onboard through existing registration.** A new project can [register and obtain credentials](../../src/seed/manage-app.ts) without a Geo Engine code change, custom table or deployment. Use the UUID resolved by the [authentication guard](../../src/guards/application-auth.guard.ts) for cache ownership, invalidation and request limits. Issue each project its own credential. The optional shared server key works across active slugs and must stay private to the operator.

**Keep Geoapify behind the adapter.** Under the [Geo Engine architecture rules](../geo-engine-service.md#9-architecture-rules), `RouteMatrixModule` belongs in `src/modules/route-matrix`. It owns validation, ordered results and caching. `GeoapifyMatrixProvider` in `src/providers/geoapify` handles the provider format. [RoutingModule](../../src/modules/routing/routing.module.ts) exports the shared cache, budget and circuit services to Route Matrix. Provider metering and request admission are shared across both operations while calculations, cache entries and circuit state stay separate.

**First release.** Support synchronous 1×1, 1×N, N×1 and rectangular matrices, including all-to-all requests with the same ordered points on both axes. Geometry and instructions belong to [Routing](routing-api-plan.md). Sequencing and optimization belong to [Route Planner](route-planner-api-plan.md). Other providers, partial matrix reuse, tiling and batch jobs require separate review.

## Geo Engine API and provider contract

`POST /route-matrix/calculate` accepts JSON. Use `x-app-id` and `x-api-key` with the existing guards. The optional `x-provider-key` selects a provider by name. Geoapify credentials stay on the server. For `cacheMode`, accept `default` or `no-store`. Use global DTO validation, error formatting and Swagger conventions.

For example, any client can submit the following two sources and one target.

```json
{
  "sources": [
    { "latitude": 14.536, "longitude": 121.024 },
    { "latitude": 14.54, "longitude": 121.039 }
  ],
  "targets": [{ "latitude": 14.546, "longitude": 121.03 }],
  "mode": "drive"
}
```

The response contains `cells[0][0]` for the first source and `cells[1][0]` for the second. A caller can use either value without sending its own record IDs. HTTP 200 means every requested pair has a valid result, including pairs marked unreachable.

| Contract | Initial shape |
| --- | --- |
| Inputs | `sources: Coordinate[]` and `targets: Coordinate[]` with named WGS 84 `latitude` and `longitude`. Require both arrays and preserve their order and duplicates. Start with up to 25 per axis and at most 400 pairs as a service cap, subject to operation-specific provider and account caps. |
| Options | Required `mode` from drive, walk and bicycle once fixtures pass. Default `trafficModel` to `freeFlow` and `avoid` to empty. Permit `approximated` for verified drive profiles. Start with supported toll, highway and ferry preferences. Pin the provider to its verified balanced routing profile. Treat departure time, speed overrides and additional route types as future capabilities. |
| `data` | `sourceCount`, `targetCount`, ordered `sources` and `targets` with input positions and verified snaps where available, and dense row-major `cells[sourceIndex][targetIndex]`. Each cell has zero-based indices and a status of `reachable` with finite nonnegative `distanceMeters` and `durationSeconds`, or `unreachable` with both metrics null. Keep true zero values. Every row and column is represented, including a matrix where no pair is reachable. |
| `meta` | The [shared provenance](routing-api-plan.md#geo-engine-api-and-provider-boundaries) fields, including actual provider, profile revision, computation time, freshness, and attribution. |

The `MatrixProvider.calculateMatrix` adapter translates named points to `[longitude, latitude]`, maps verified options, and explicitly requests metric results. Normalize by the provider's pair indexes. Reject out-of-range or duplicate indexes, missing cells, malformed snapped axes, and unsupported enum or time semantics. Require both metric fields to be present. If Geoapify explicitly returns null for either metric on a valid pair, normalize the pair to unreachable with both metrics null. Preserve numeric zero. Preserve all pair directions and input positions. A source's ability to reach a target does not determine the reverse direction. A 1×N matrix estimates one origin to many destinations. N×1 is the directed comparison from many origins to one destination.

## Existing configuration only

Leave `.env` and [`.env.example`](../../.env.example) unchanged. Add no environment variables, optional overrides or new required secrets. The following mapping is proposed for the existing settings.

| Existing configuration | Matrix behavior |
| --- | --- |
| `ROUTING_ENABLED`, `GEOAPIFY_API_KEY` | Reuse the existing enablement check and server credential. Deploy the endpoint only after the matrix checks pass. |
| `GEOAPIFY_ROUTING_DAILY_CREDIT_LIMIT`, `GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST` | Share the daily provider allowance. Apply the per-request limit to the entire matrix. |
| `GEOAPIFY_ROUTING_CREDIT_BOUND_VERIFIED`, `GEOAPIFY_ROUTING_MAX_DISTANCE_METERS` | Require the existing verification check. Apply the distance limit to each reachable pair. Confirm the bound covers matrix calls before rollout. A direct distance check alone cannot bound road distance or charges. |
| Existing PostgreSQL connection, `REDIS_URL`, `REDIS_PASSWORD`, `NODE_ENV` | Reuse the configured database, Redis connections and environment namespace. Keep lifetimes and matrix size limits in module policy. |
| `RATE_LIMITER` | Retain the existing request override rules and server ceiling. Client headers cannot increase provider budgets. |

**Effective limits.** The example file disables Routing and includes illustrative values. With the feature enabled and an 8-credit ceiling, a 10×1 request already costs 10 base credits. Reject it with 422 before contacting Geoapify. The 400-pair size limit is an upper bound, and the configured budget can reduce it. Never raise existing limits automatically.

## Database design and reusable caching

The [Routing migration](../../src/migrations/1764800000000-CreateRoutingResults.ts) restricts `routing.routing_results` to routing. Use the requested PostgreSQL schema `"routing-matrix"`, quoted consistently. The proposed tables follow Routing's storage model.

| Table | Contents and constraints |
| --- | --- |
| `"routing-matrix".cache_policies` | One row per application UUID. Policy and application generations invalidate older entries across both cache layers. |
| `"routing-matrix".results` | One validated matrix per unique combination of application, provider partition, contract version, generations and request fingerprint. Store ordered axes and cells as bounded JSONB, with attribution, computation sequence and UTC timestamps. Require `computed_at ≤ fresh_until ≤ delete_after`. Index `(delete_after, id)` for cleanup. |

Both tables reference `apps.applications(id)` with cascading deletion. Create the [TypeORM migration](../../src/infrastructure/database/data-source.ts) separately from the metering change. Register entities explicitly in both data sources and the feature module. Keep schema synchronization disabled.

**Identity.** Use a separate Redis namespace for matrix results and leases. Include the environment, application UUID, operation, provider partition and profile, version and generations. Fingerprint the ordered source and target arrays, mode, traffic and normalized avoidance options. Preserve direction, full coordinate precision, order and duplicates. Avoid logging precise coordinates or request bodies.

**Fingerprint key.** Routing's optional cache configuration includes keys absent from the example environment. For Matrix, generate a random 32-byte HMAC key once per application in `cache_policies` using the existing database and Node.js facilities. Create it atomically so all replicas use the same key. Keep it internal. Rotating the key advances the generation. Leave Routing's configuration and existing fingerprints unchanged.

**Proposed lookup.** Enable Redis and PostgreSQL reuse for approved deployments through the module policy. Use the policy row to track invalidation. Check the active generation and query Redis, then PostgreSQL. On an exact miss, combine concurrent requests under a scoped lease and recheck before reserving credits. Store a validated result in PostgreSQL first. Publish to Redis only while the lease and generation remain current. Use the attempt sequence to prevent late writes from replacing newer results.

**Caller control.** `cacheMode: "no-store"` bypasses all result reads, writes and coalescing. Provider limits still apply. Use HTTP `Cache-Control: no-store` on all responses, including errors, to keep intermediaries from storing results.

### Matrix cache lifetimes

Use the selected shorter lifetimes for every project. Start both clocks at the original `computedAt`. A read cannot extend either window.

| Traffic model | Redis | PostgreSQL |
| --- | ---: | ---: |
| `freeFlow` | 5 minutes | 1 hour |
| `approximated` | 1 minute | 5 minutes |

For a free-flow matrix computed at 10:00 UTC, a PostgreSQL hit at 10:04 can refill Redis for at most one minute. At 10:06 only PostgreSQL can serve the original result. At 11:00 it has expired. Check this even if cleanup has yet to run. Set `freshUntil` to the final reuse deadline or `null` for an uncached response. Remove expired rows in bounded batches using the cleanup index.

**Whole matrices only.** Reuse requires an exact match. Reversing the axes, reordering coordinates or changing travel options creates a distinct request. Combining individual pairs could change snapped points, freshness and billing. Never synthesize a missing pair.

## Rate limiting, cost, and failure handling

Authenticate first, then apply the [per-application matrix limit](routing-api-plan.md#shared-rate-limiting-cost-and-outage-behavior) including cache hits. Propose 15 requests per minute and a ceiling of 30 using the existing per-process guard. Check dimension and pair limits before lookup. On a cacheable miss only the lease holder may reserve credits. For `no-store`, each request reserves separately.

The [existing metering migration](../../src/migrations/1764700000000-CreateRoutingMetering.ts) initially restricted windows and attempts to `routing`. The Route Matrix migration preserves accrued global usage while changing the account-wide window to `provider-shared`, and allows separate `routing` and `route-matrix` attempt labels. Redis request and in-flight limits use the shared Geoapify billing scope; per-application rates remain keyed by the authenticated project UUID. Reserve a verified upper bound atomically before sending, call Geoapify outside the transaction and settle using returned distances. Treat ambiguous attempts as potentially billed. Leave headroom for other consumers of the same key.

- For a 10×1 matrix, baseline is 10 credits with default options. A 20×20 request has 400 pairs and costs [200 baseline credits](https://apidocs.geoapify.com/docs/route-matrix/#pricing). Two 10×20 calls would cost 400 before surcharges. Where a staged account confirms Geoapify's 300,000 km aggregate limit, a successful synchronous call can add at most 600 distance credits under the documented per-pair floor calculation. Reconcile actual usage and retain headroom for failed requests, which require separate verification.
- Use a single rectangular call for the caller's requested comparison. Price tiled versus untiled work using real dimensions, including avoided features and repeated cells. Turn on upstream batch processing only after sizing its latency, booking its submission and polling charges and validating expiry and account entitlements.
- Return 400 for an invalid or empty axis. Use 422 `MATRIX_LIMIT_EXCEEDED` for syntactically valid dimensions or distance outside verified limits. A legitimate unreachable pair stays in the 200 matrix. An incomplete provider response returns 502 `PROVIDER_INVALID_RESPONSE`. A timeout returns 504. A missing matrix cell cannot become an unreachable cell. Use the common 429 and 503 mappings for quota and infrastructure failures.
- [Routing](../../src/infrastructure/cache/routing-cache.service.ts) can fall back to process memory during a Redis outage. Route Matrix serves a fresh, policy-approved PostgreSQL hit and returns 503 for any paid call when shared admission cannot be verified. This includes `no-store` requests. If PostgreSQL cannot verify the active generation, return 503 before serving cached results. Never substitute straight-line estimates or combine results from different providers.

## Implementation sessions and testing

The user approved implementation. The endpoint is ready for review; keep production enablement gated on the integration and deployment checks below.

| Session | Status | Verification |
| --- | --- | --- |
| 1. Matrix contract and Geoapify adapter | Implemented | Provider Jest fixtures cover serialization, indexes, zero and null values, malformed cells and upstream errors. |
| 2. Shared provider limits | Implemented | Focused Jest coverage checks shared Redis admission and shared account budget reservations with separate operation labels. |
| 3. Matrix storage and reuse | Implemented | Entity and migration registration is complete. Unit coverage checks persistence, PostgreSQL cache hits and freshness. Live migration up/down and Redis race checks remain. |
| 4. Endpoint and integration | Implemented | Controller, auth context, app rate limiting, no-store headers, Swagger and execution tests are in place. Cross-application HTTP and live outage integration checks remain. |
| 5. Documentation and rollout | Documentation implemented | The API guide and links are added. Validate limits, terms, staging budgets and rollback behavior before production enablement. |

### Acceptance across projects

Use two independently registered applications, A and B, with a mocked provider and the same request body. This sequence assumes sufficient budget.

| Action | Expected behavior |
| --- | --- |
| A submits a matrix twice within its reuse window. | One provider call. The second request preserves indices, timestamps and attribution. |
| B sends the identical JSON with its own credentials. | B gets the same response format and an independent cache entry. Both calls count against the same provider budget. |
| A supplies its issued credential with B's slug. | Authentication fails with 401 before any result lookup or provider call. |
| A invalidates its cached results or exhausts its application request limit. | B can still read its own fresh result. |
| B sends `cacheMode: "no-store"`. | A new, metered calculation leaves B's existing cache entry untouched. |

Use Jest and Supertest with mocked upstream responses by default. Verify the two expiry windows for each traffic model just before, at and after their deadlines. Include a changed coordinate, an axis swap, changed options, all-unreachable results, permuted and duplicate response indexes, concurrent callers and `Retry-After`. Check that application registration requires no matrix-specific setup.

## Web-app documentation plan

Add `docs/api/route-matrix/README.md` and render it through `ApiGuidePage` at `web-app/src/app/route-matrix/page.tsx`. The guide is linked from the navbar, home page and rate-limit guide. It shows a generic authenticated cURL request, placeholder application credentials, an asymmetric matrix fixture, indexes, units, zero and unreachable values, freshness, attribution, limits and errors. Swagger and the public guide use the same contract. Provider calls and credentials stay out of the public site.

## Geoapify research

Geoapify computes directed road-network distance and travel time for each source–target pair. This supports one-to-one estimates, many-to-one comparisons, and rectangular or all-to-all matrices. The playground accepts map or address selections, can use the same locations for both axes, and displays the generated POST and results. [Route Matrix API reference](https://apidocs.geoapify.com/docs/route-matrix/) · [Route Matrix API Playground](https://apidocs.geoapify.com/playground/route-matrix/)

| Upstream contract | Behavior |
| --- | --- |
| `POST https://api.geoapify.com/v1/routematrix?apiKey=…` | Send `Content-Type: application/json`. Keep the key server-side. |
| `mode`, `sources`, `targets` | Each axis is an ordered array of objects with `location: [longitude, latitude]`. The mode selects the vehicle or pedestrian profile. |
| `type`, `traffic`, `avoid` | `balanced` is the default route type. `short` and `less_maneuvers` are available. `free_flow` is the default traffic model. `approximated` reduces speeds on potentially congested roads for motorized modes. The reference lists avoidance options and supplies no live-traffic or departure-time parameter. |
| `units`, `max_speed` | Request `metric` explicitly. Distances otherwise come back in miles with `imperial`. The reference documents a 10–252 km/h speed override for car, truck, and bus modes. |
| `sources`, `targets`, `sources_to_targets` | The response includes original and road-matched coordinates for both axes. Each cell includes zero-based `source_index`, `target_index`, `distance` in metric meters, and `time` in seconds. Either metric may be null for an unreachable pair. |

[Request and response reference](https://apidocs.geoapify.com/docs/route-matrix/) · [Travel modes and avoidance options](https://apidocs.geoapify.com/docs/routing/)

| Published limit | Synchronous API | Batch API, per input |
| --- | ---: | ---: |
| Pairs (`sources.length × targets.length`) | 1,000 | 2,000 |
| Sum of source–target road distances | 300,000 km | 1,000,000 km |

Individual pair limits depend on travel mode. The matrix reference does not give a numerical cutoff by mode. Above a limit Geoapify returns `400` with an explanation. A tiled matrix must keep both axis offsets because each input resets its indexes. The Batch API accepts up to 1,000 inputs per job, returns `202` while processing and `200` on completion, and keeps completed results available for 24 hours. [Matrix limits](https://apidocs.geoapify.com/docs/route-matrix/#limits) · [Matrix dimension and split example](https://apidocs.geoapify.com/how-to/routing/many-origins-one-destination) · [Batch API](https://apidocs.geoapify.com/docs/batch/)

For `S` sources and `T` targets, the baseline is `max(S,T) × min(S,T,10)`. Add one credit per avoidance toggle, excluded country, and avoidance polygon, plus `ceil(avoidLocationCount / 20)` and `floor(distanceMeters / 500000)` for each returned distance. A 30×30 request costs 300 baseline credits, and a 1×20 request costs 20 baseline credits. Batch priority scales input credits by `0.5` to `1`, with `0.5` as the default. The general pricing FAQ’s batch example also includes submission and retrieval charges. Confirm those fees and fractional-credit rounding for matrix jobs before relying on batch estimates. [Matrix credit rules](https://apidocs.geoapify.com/docs/route-matrix/#pricing) · [Pricing calculator and FAQ](https://www.geoapify.com/pricing-details/) · [Batch pricing](https://apidocs.geoapify.com/docs/batch/#pricing)

The Free plan lists 3,000 credits per day and up to 5 requests per second. API 10, 25, 50, 100 and 250 list 12, 15, 20, 25 and 30 requests per second respectively, with daily credits corresponding to the plan names in thousands. The pricing FAQ describes rate entitlements and resource differences by API. Configure the actual matrix limit and credit-day reset for the deployed subscription. Keys in one project share its quota, and Free projects under one account share the Free allowance. Reconcile estimated usage with MyProjects Statistics. [Pricing plans](https://www.geoapify.com/pricing/) · [Quota sharing](https://www.geoapify.com/get-started-with-maps-api/) · [MyProjects Statistics](https://myprojects.geoapify.com/help/)

Geoapify describes caching and storage as permitted under its terms. Preserve OpenStreetMap attribution, Geoapify attribution on Free, and any source-specific attribution. Confirm applicability to the deployed contract, downstream display, normalized data retention, and application privacy needs before enabling storage. Geoapify's privacy policy describes handling of request bodies and headers, so forward coordinates and route options only. [Geoapify platform FAQ](https://www.geoapify.com/) · [Terms](https://www.geoapify.com/terms-and-conditions/) · [Privacy policy](https://www.geoapify.com/privacy-policy/)

The playground and references were reviewed without submitting live calls. In staging, verify mixed null/zero cells, snapping, order and shape, the configured mode/distance ceilings, actual quota-reset time, and how pending or ambiguous attempts are charged before enabling retries or batch processing.

## Future matrix provider differences

| Provider | Capability to model before enabling |
| --- | --- |
| Google Routes | 625 pairs normally, 100 for transit or `TRAFFIC_AWARE_OPTIMAL`, and a 3,000-elements-per-minute quota. Correlate by indexes, request a field mask, and disable matrix-result storage unless explicitly licensed. [API contract](https://developers.google.com/maps/documentation/routes/compute_route_matrix) · [Quotas](https://developers.google.com/maps/documentation/routes/usage-and-billing) · [Content policies](https://developers.google.com/maps/documentation/routes/policies) |
| Mapbox | Accepts 25 coordinate slots normally and 10 for driving traffic. A one-cell response is unsupported. Published ceilings are 60 requests per minute normally and 30 for driving traffic, with per-element billing. [Matrix API](https://docs.mapbox.com/api/navigation/matrix/) |
| HERE | Limits vary by sync or async and flexible, region, or profile mode. Flexible is bounded by axis length at 15×100 or 100×1. Capture region, mode, and traffic semantics in the capability check. [Matrix mode limits](https://docs.here.com/routing/docs/matrix-v8-matrix-modes) |
| OSRM and Valhalla | OSRM Table exposes directed time and distance. Leave its straight-line `fallback_speed` disabled for road results. Valhalla limits time-dependent matrices by shape and deployment configuration. Pin engine, regional graph build, and costing profile for reuse, subject to dataset terms. [OSRM Table](https://project-osrm.org/docs/v5.24.0/api/#table-service) · [Valhalla Matrix](https://valhalla.github.io/valhalla/api/matrix/) |
