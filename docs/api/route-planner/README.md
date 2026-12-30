# Route Planner API

Route Planner assigns generic jobs and pickup-and-delivery shipments to one or more agents, then returns a proposed stop order and schedule. It accepts coordinates and caller-owned IDs; it does not read orders, drivers, restaurants, or other application records, and it does not dispatch anyone.

Use [Routing](/routing) when the agent and stop order are already chosen and you need road directions. Use [Route Matrix](/route-matrix) to compare travel time and distance between coordinate sets.

## Optimize a plan

POST /route-planner/optimize

The request needs the x-app-id and x-api-key headers. An optional x-provider-key: geoapify selects the current provider.

All time values are RFC 3339 timestamps with an explicit offset and whole-second precision. The service converts them to UTC and sends Geoapify offsets in seconds from planStartAt. The horizon must be positive, at most 24 hours, and not already ended. Windows must be ordered, disjoint, and inside the horizon. A task window constrains arrival at the location; its end is inclusive. Agent availability covers travel and service.

Coordinates use WGS 84 latitude and longitude. serviceSeconds is time spent at a job or shipment stop. If omitted, it is zero. Agent availability defaults to the full plan horizon. Task timeWindows can be omitted when the task has no arrival window. skills and requirements are opaque strings and must match exactly. Task IDs are unique across both jobs and shipments; agent IDs are unique within the agent list.

    curl --request POST 'http://localhost:8000/route-planner/optimize' \
      --header 'Content-Type: application/json' \
      --header 'x-app-id: my-project' \
      --header 'x-api-key: <credential-id>.<secret>' \
      --header 'x-provider-key: geoapify' \
      --data '{
        "planStartAt": "2027-01-01T09:00:00Z",
        "planEndAt": "2027-01-01T17:00:00Z",
        "mode": "drive",
        "agents": [
          {
            "id": "agent-1",
            "start": { "latitude": 14.536, "longitude": 121.024 },
            "availabilityWindows": [
              { "startAt": "2027-01-01T09:00:00Z", "endAt": "2027-01-01T17:00:00Z" }
            ],
            "skills": ["bike"]
          }
        ],
        "shipments": [
          {
            "id": "order-1",
            "pickup": {
              "location": { "latitude": 14.54, "longitude": 121.03 },
              "serviceSeconds": 60,
              "timeWindows": [
                { "startAt": "2027-01-01T09:00:00Z", "endAt": "2027-01-01T12:00:00Z" }
              ]
            },
            "dropoff": {
              "location": { "latitude": 14.55, "longitude": 121.04 },
              "serviceSeconds": 30,
              "timeWindows": [
                { "startAt": "2027-01-01T09:00:00Z", "endAt": "2027-01-01T14:00:00Z" }
              ]
            },
            "requirements": ["bike"]
          }
        ]
      }'

Use jobs for a single service stop. A request can combine jobs and shipments. Up to 10 agents and 40 total tasks are accepted, with no more than 100 submitted coordinate occurrences. For multiple agents, add agents with their own start, optional end, skills, and availability. The solver may leave work unassigned when the stated constraints cannot fit.

For a multi-agent request, submit the whole candidate fleet and all remaining work in one solve. Geo Engine returns an estimate for every agent route that Geoapify returns:

    {
      "planStartAt": "2027-01-01T09:00:00Z",
      "planEndAt": "2027-01-01T17:00:00Z",
      "mode": "drive",
      "agents": [
        { "id": "agent-1", "start": { "latitude": 14.536, "longitude": 121.024 } },
        { "id": "agent-2", "start": { "latitude": 14.537, "longitude": 121.025 } }
      ],
      "jobs": [
        { "id": "stop-1", "point": { "location": { "latitude": 14.54, "longitude": 121.03 } } },
        { "id": "stop-2", "point": { "location": { "latitude": 14.55, "longitude": 121.04 } } }
      ]
    }

If the solver cannot fit every task, a valid response can still be HTTP 200:

    {
      "data": {
        "status": "partial",
        "agentPlans": [{
          "agentId": "agent-1",
          "distanceMeters": 2400,
          "travelSeconds": 300,
          "elapsedSeconds": 360,
          "actions": [{
            "kind": "job",
            "taskId": "stop-1",
            "location": { "latitude": 14.54, "longitude": 121.03 },
            "arrivalAt": "2027-01-01T09:05:00.000Z",
            "serviceStartsAt": "2027-01-01T09:05:00.000Z",
            "departsAt": "2027-01-01T09:05:00.000Z"
          }]
        }],
        "unusedAgentIds": ["agent-2"],
        "unassignedTasks": [{ "taskId": "stop-2", "type": "job", "reason": "unassigned" }]
      },
      "meta": {
        "provider": "geoapify",
        "profileRevision": "geoapify-routing-v1",
        "computedAt": "2027-01-01T08:55:00.000Z",
        "freshUntil": null,
        "attribution": "© Geoapify · © OpenStreetMap contributors"
      }
    }

## Response

The response has data and meta. Each agentPlans entry contains the submitted agentId, total route distance in meters, estimated travel seconds, elapsed seconds, and actions in provider order. Actions identify start, end, job, pickup, or delivery. Task actions include the caller's task ID, requested location, and scheduled arrival, service start, and departure times. snappedLocation is included when the provider places a stop more than one meter from the requested coordinate.

status is complete when every task is assigned, partial when some tasks are assigned and some are not, and unassigned when no task is assigned. unassignedTasks lists every unassigned job or whole shipment. A shipment's pickup and delivery are always assigned to the same agent and pickup comes first. unusedAgentIds lists agents without assigned work.

travelSeconds sums driving time across route legs. When legs are absent, it estimates travel from departure to the next arrival. elapsedSeconds includes travel, waiting, and service. These are estimates and do not guarantee live traffic, dispatch acceptance, or arrival.

## Limits, rate, and reuse

The default application rate is 5 requests per 60 seconds, with a maximum override of 10 when the server has enabled RATE_LIMITER=true. See [Rate limiting](/rate-limiting).

Provider calls share the existing Geoapify routing request and credit budgets. A request with three distinct coordinates starts at 9 credits before any route-distance surcharge. For example, a single agent start plus different pickup and drop-off locations needs at least 9 credits. The sample .env.example ceiling is 8, so that shipment is rejected before provider dispatch until the existing GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST value is set to an account-approved value that covers it. No Route Planner-specific environment variable is required.

The service accepts up to 300 unique coordinates upstream, while its own launch cap is 100 coordinate occurrences. It enforces the existing configured route-distance limit against the combined returned fleet distance. Provider credits are reserved through the shared budget before dispatch. A timeout after dispatch can leave billing uncertain, so the provider is not retried automatically.

Complete plans are cached by default for the same application and normalized scenario. Redis retains them for up to 30 seconds and PostgreSQL for up to 2 minutes from computation. The next planning or time window boundary can shorten both lifetimes. Send "cacheMode": "no-store" to skip cache reads and writes. Partial and unassigned plans are never stored. A null freshUntil means the result was not cached.

## Initial scope

The first version supports drive mode, one shared traffic setting, jobs, paired shipments, agent skills, priorities, service duration, arrival windows, and optional agent end locations. It does not support capacity accounting, breaks, mixed fleet modes, asynchronous planning, or automatic replanning. When replanning after a rider has moved, the caller supplies the rider's current projected position and only the remaining work. The consuming app owns order acceptance, committed stops, dispatch, and real-time location tracking.

Geoapify and OpenStreetMap attribution are included in meta.attribution. See the [Geoapify Route Planner reference](https://apidocs.geoapify.com/docs/route-planner/) for provider limits and capabilities.

