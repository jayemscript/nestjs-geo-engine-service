# Route Matrix API research and implementation plan

## Geoapify research

Geoapify computes directed road-network distance and travel time for each source–target pair. This supports one-to-one estimates, many-to-one dispatch comparisons, and rectangular or all-to-all matrices. The playground accepts map or address selections, can use the same locations for both axes, and displays the generated POST and results. [Route Matrix API reference](https://apidocs.geoapify.com/docs/route-matrix/) · [Route Matrix API Playground](https://apidocs.geoapify.com/playground/route-matrix/)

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

## Scope and repository fit

A matrix answers how far and how long it takes to travel from each candidate origin to each destination over the road network. A dispatch application can send rider positions as sources and a pickup as the target, then rank reachable sources. A 1×1 matrix is useful when only a time and distance estimate is needed. The consuming application owns the ranking, assignment policy and location freshness decisions. Call [Routing](routing-api-plan.md) when geometry or directions are needed and [Route Planner](route-planner-api-plan.md) when assignments and sequencing must satisfy constraints.

Fill the empty `src/modules/route-matrix/index.ts` with `RouteMatrixModule` and register it in `AppModule` after approval. The module owns the controller, nested DTOs, rectangular result validation, and use case. Import `RoutingCoreModule` for the provider registry, cache orchestration, TypeORM result repository, and outbound governor. Register `GeoapifyMatrixProvider` under `src/providers/geoapify`. Reuse the server-side credential, transport, attribution, and error conventions in the [shared design](routing-api-plan.md#geo-engine-api-and-provider-boundaries). The existing Distance service can support an explicit radius filter before a caller submits a matrix. If the goal is to find the fastest rider from an entire set, apply the matrix to the entire allowed candidate set or clearly disclose which riders the caller filtered out.

## Geo Engine API and provider contract

`POST /route-matrix/calculate` requires `x-app-id` and `x-api-key`, accepts the shared `x-provider-key` selector and `cacheMode`, and returns 200 for a structurally complete matrix. Use the global DTO validation, error filter, guards and Swagger conventions.

| Contract | Initial shape |
| --- | --- |
| Inputs | `sources: Coordinate[]` and `targets: Coordinate[]` with named WGS 84 `latitude` and `longitude`. Require both arrays and preserve their order and duplicates. Start with up to 25 per axis and at most 400 pairs as a service cap, subject to operation-specific provider and account caps. |
| Options | Required `mode` from drive, walk and bicycle once fixtures pass. Default `trafficModel` to `freeFlow` and `avoid` to empty. Permit `approximated` for verified drive profiles. Start with supported toll, highway and ferry preferences. Pin the provider to its verified balanced routing profile. Treat departure time, speed overrides and additional route types as future capabilities. |
| `data` | `sourceCount`, `targetCount`, ordered `sources` and `targets` with input positions and verified snaps where available, and dense row-major `cells[sourceIndex][targetIndex]`. Each cell has zero-based indices and a status of `reachable` with finite nonnegative `distanceMeters` and `durationSeconds`, or `unreachable` with both metrics null. Keep true zero values. Every row and column is represented, including a matrix where no pair is reachable. |
| `meta` | The [shared provenance](routing-api-plan.md#geo-engine-api-and-provider-boundaries) fields, including actual provider, profile revision, computation time, freshness, and attribution. |

The `MatrixProvider.calculateMatrix` adapter translates named points to `[longitude, latitude]`, maps verified options, and explicitly requests metric results. Normalize by the provider's pair indexes. Reject out-of-range or duplicate indexes, missing cells, malformed snapped axes, and unsupported enum or time semantics. A provider-declared null route is a valid unreachable pair. If only one upstream metric is null, require the verified unreachable sentinel from the adapter contract. Preserve all pair directions and input positions. A source's ability to reach a target does not determine the reverse direction. A 1×N matrix estimates one origin to many destinations. N×1 is the directed comparison from many origins to one destination.

## Database design and reusable caching

Store a matrix as one versioned `routing_results` row under the authenticated application's UUID and the matrix operation. Reuse the [shared PostgreSQL schema](routing-api-plan.md#shared-postgresql-design), exact-match B-tree, result timestamps and purge index. Store the normalized source/target axes, status and metrics together as bounded JSONB. Validate dimensions, full pair coverage, status/metric consistency and schema version before publication. The shared result row carries provider partition, fingerprint, computation time and attribution. There is no separate vendor-shaped table and no need for one database row per pair at launch.

Use the [shared Redis and PostgreSQL cache](routing-api-plan.md#shared-redis-and-postgresql-reuse). Fingerprint the ordered source and target sequences separately, the effective travel and route profile, traffic and avoidance policy and response contract. Reversing the axes, changing the order or duplicates, or moving one coordinate changes the key. Cache the complete value with its source partition. Start with free-flow Redis reuse up to 5 minutes and PostgreSQL reuse up to 1 hour. Start with approximated Redis reuse up to 1 minute and PostgreSQL reuse up to 5 minutes. These proposed maxima apply only when the configured provider and application policy allow storage. A reuse hit does not refresh the rider position supplied by the caller. Dynamic dispatch clients pass current positions and can use `no-store` when their workflow requires a new calculation. Clock-based traffic modes, if added by another provider, need their own temporal basis and freshness budget.

Keep a whole-matrix cache at launch. A later pair cache needs evidence the provider's result is invariant across matrix shapes, axis composition and point matching. Its identity must retain direction, full travel profile, time semantics, snapped-point rules, provenance and freshness. Partitioning a larger matrix into tiles also requires evidence of equivalent semantics. Preserve both axis offsets, enforce expected coverage, price all tiles before submission, and publish only after validating the complete matrix under one provider and profile revision. If switching providers, recompute the whole request under the new partition.

## Rate limiting, cost, and failure handling

Attach the matrix policy from the [shared rate-limiter design](routing-api-plan.md#shared-rate-limiting-cost-and-outage-behavior) after application authentication. In addition to request count, cap pairs and estimated credits before provider admission. Only a distributed lease holder on an exact miss can proceed to reservation. The quota governor meters each outbound attempt under the configured Geoapify billing scope. An upstream cell count does not determine actual credits for every matrix shape. Use the documented shape formula, avoidance charges, and the output-distance component separately.

- For a 10×1 rider comparison, baseline is 10 credits with default options. A 20×20 request uses 400 baseline credits, so concurrency and per-app credit ceilings matter even at a low request rate. Where a staged account confirms Geoapify's 300,000 km aggregate limit, a successful synchronous call can add at most 600 distance credits under the documented per-pair floor calculation. Reconcile actual usage and retain headroom for failed requests, which require separate verification.
- Use a single rectangular call for the caller's requested comparison. Price tiled versus untiled work using real dimensions, including avoided features and repeated cells. Turn on upstream batch processing only after sizing its latency, booking its submission and polling charges and validating expiry and account entitlements.
- Return 400 for an invalid or empty axis. Use 422 `MATRIX_LIMIT_EXCEEDED` for syntactically valid dimensions or distance outside verified limits. A legitimate unreachable pair stays in the 200 matrix. An incomplete provider response returns 502 `PROVIDER_INVALID_RESPONSE`. A timeout returns 504. A missing matrix cell cannot become an unreachable cell. Use the common 429 and 503 mappings for quota and infrastructure failures.
- Apply the [shared outage rules](routing-api-plan.md#shared-rate-limiting-cost-and-outage-behavior). An outage can use a fresh compatible exact result from PostgreSQL when Redis is down. When storage or admission cannot be verified, fail the miss with the appropriate reason. Never fill a missing cell with a straight-line calculation or merge cells from different provider partitions. A compatible fallback may solve the whole request when automatic selection permits it and the fallback has quota and equivalent capabilities.

## Implementation sessions and testing

| Session after approval | Scope and exit check |
| --- | --- |
| Shared core | Complete session 1 of the [Routing plan](routing-api-plan.md#approval-implementation-sessions-and-testing). Verify exact fingerprinting, app isolation, storage policy, single-flight, and distributed quota admission. |
| Matrix endpoint and adapter | Implement the DTOs, provider capability checks and response mapper with deterministic fixtures. Release 1×1 and N×1 contract examples alongside rectangles. Authentication and documented errors must work through `AppModule`. |
| Cache and staged rollout | Exercise warm Redis, fresh PostgreSQL after a Redis miss, lease expiry across replicas, Redis outage, invalidation, and ambiguous timeouts. Reconcile staged baseline and surcharge examples against project usage. Confirm actual throughput, snapped coordinate fields, no-route sentinel and provider size limits. Enable storage by approved policy. |
| Optional larger workloads | Evaluate cost and correctness of homogeneous tiling or a durable batch job. Proceed after separate approval and confirm that bounded sync callers are unaffected. |

Use Jest and Supertest with synthetic asymmetric routes, identical point coordinates, repeated axes, off-network points, all-unreachable and mixed cells, permuted response indexes, malformed/missing/duplicate cells, and uneven rectangular shapes. Test axis swap, option and partition changes, tenant isolation, freshness rollover, and finite values including zero. Add budget tests for rectangular shape pricing, long routes and Retry-After. Mock upstream calls by default and use a controlled budget for the staging checks.

## Web-app documentation plan

Add `docs/api/route-matrix/README.md` and render it on `web-app/src/app/route-matrix/page.tsx` through `ApiGuidePage`. Add navigation in the site navbar and home API cards, typed Swagger examples, and a rate-limit guide entry. Include authenticated cURL and Postman examples for 1×1, three rider positions to one pickup, and an asymmetric 2×2 with a zero and an unreachable cell. Explain row and column order, mode, estimated timing, response limits, attribution and error codes. A fixture-based matrix table can show the minimum reachable travel time for a target. Keep the initial guide independent of a paid live demo. Use the backend credential flow documented in setup, and check that rendered examples match Swagger and the test fixtures.
