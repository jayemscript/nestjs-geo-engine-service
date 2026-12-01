# Geo Engine Service

## 1. Overview and architecture

A standalone, headless NestJS microservice providing reusable geographic capabilities across food delivery, logistics, ERP, robotics, and other applications.

**Repository:** `nestjs-geo-engine-service`

The service should be provider-independent and application-agnostic. Consuming applications should not need to integrate directly with Geoapify, Mapbox, or Google Maps.

```mermaid
flowchart TD
    A[Food Delivery] --> G[Geo Engine Service]
    B[Logistics Platform] --> G
    C[Other Applications] --> G
    G --> M[Geographic Modules]
    M --> P[Provider Management]
    P --> GA[Geoapify]
    P --> MB[Mapbox]
    P --> GM[Google Maps]
    P --> OSM[OpenStreetMap Ecosystem]
    M --> DB[PostgreSQL + PostGIS]
    M --> R[Optional Redis Cache]
```

## 2. Geographic modules

| Module | State | Responsibility |
|---|---|---|
| Geocoding Engine | Stateless | Address and coordinate conversion |
| Address Engine | Stateless | Autocomplete, validation and normalization |
| Distance Engine | Stateless | Geographic distance and bearing |
| Routing Engine | Stateless | Road routes, directions and ETA |
| Route Matrix Engine | Stateless | Travel distances and times between locations |
| Places Engine | Stateless | Nearby places and points of interest |
| Geofencing Engine | Stateful | Geographic zones and entry/exit detection |
| Spatial Engine | Stateless | Geometry and spatial calculations |
| Location Tracking Engine | Stateful | Location and movement history |
| Route Optimization Engine | Stateless | Multi-stop and fleet optimization |
| Reachability Engine | Stateless | Travel-time and distance coverage |
| Map Matching Engine | Stateless | GPS trace correction against road networks |
| Boundary Engine | Stateless | Administrative and geographic boundaries |
| Elevation Engine | Stateless | Altitude and terrain information |
| Maps Engine | Stateless | Static maps and map resource integration |

Stateful modules persist information across requests. Stateless modules primarily perform calculations or retrieve information.

## 3. Features and use cases

### 3.1 Geocoding Engine
- Forward geocoding (address to coordinates)
- Reverse geocoding (coordinates to address)
- Batch geocoding
- Geocoding confidence score

**Use cases:** Merchant registration, customer addresses, asset locations.

### 3.2 Address Engine
- Country-neutral administrative area catalog, seeded initially from the Philippine region, province, city, and barangay JSON files.
- Country-specific area keys with actual hierarchy depth, service-issued codes, and separately stored source codes.
- Read-only country, area type, hierarchy browse, area ancestry, and name-prefix autocomplete endpoints under `/address`.

#### Address catalog schema

The address catalog lives in the PostgreSQL `address` schema. Other service tables can remain in their own schemas.

```mermaid
erDiagram
    addressCountries["address_countries"] {
        uuid id PK
        varchar country_code UK
        varchar name
        timestamptz created_at
        timestamptz updated_at
    }
    addressAreaTypes["address_area_types"] {
        uuid id PK
        uuid country_id FK
        varchar key
        timestamptz created_at
        timestamptz updated_at
    }
    addressAreas["address_areas"] {
        uuid id PK
        uuid country_id FK
        uuid area_type_id FK
        uuid parent_id FK
        integer hierarchy
        varchar value
        varchar code UK
        timestamptz created_at
        timestamptz updated_at
    }
    addressAreaExternalCodes["address_area_external_codes"] {
        uuid id PK
        uuid country_id FK
        uuid area_id FK
        varchar source
        varchar scheme
        varchar legacy_code
        timestamptz created_at
        timestamptz updated_at
    }
    addressCountries ||--o{ addressAreaTypes : defines
    addressCountries ||--o{ addressAreas : contains
    addressAreaTypes ||--o{ addressAreas : classifies
    addressAreas o|..o{ addressAreas : parents
    addressAreas ||--o{ addressAreaExternalCodes : identifies
```

The database scopes area types, parent relationships, and legacy-code uniqueness to a country. Root areas have hierarchy `1` and no parent. Child depth increments from its parent. Public codes use a country prefix and sequence, while dataset codes remain attached as external codes.

```http
GET /address/countries
GET /address/countries/PH/area-types
GET /address/countries/PH/areas?parentCode=PH-000001&limit=25&offset=0
GET /address/countries/PH/areas/PH-000002
GET /address/countries/PH/autocomplete?q=ad&key=barangay
```

Browse and autocomplete return `{ "items": [], "nextOffset": null }`. Run the schema migration with `make run_migration`, then seed the catalog with `make seed_address`. Seeding is transactional and safe to rerun. It skips the unnamed source barangay `060406024`.

**Use cases:** Checkout, registration, address forms.

### 3.3 Distance Engine
- Haversine and straight-line distance
- Bearing and heading
- Radius calculations
- Nearest-coordinate calculation

**Use cases:** Nearby merchants, nearest assets, initial rider filtering. No external API required for these calculations.

### 3.4 Routing Engine
- Point-to-point and multi-waypoint routing
- Road distance and estimated time of arrival (ETA)
- Driving, walking, cycling and supported vehicle modes
- Route geometry and directions

**Use cases:** Food delivery, transportation, navigation and logistics.

### 3.5 Route Matrix Engine
- One-to-many and many-to-many distance calculations
- Travel-time matrix
- Rank destinations by travel time

**Use cases:** Determine which available rider can reach a merchant fastest.

### 3.6 Places Engine
- Nearby places search
- Points of interest (POI)
- Place category filtering and details
- Search within geographic boundaries

**Use cases:** Tourism, restaurant discovery, nearby establishments.

### 3.7 Geofencing Engine
- Circular and polygon geofences
- Entry and exit detection
- Geographic zone management
- Point-in-polygon validation
- Geofence event generation

**Use cases:** Delivery coverage, employee attendance, fleet monitoring, restricted areas.

### 3.8 Spatial Engine
- Geometry intersection and union
- Polygon area and perimeter
- Bounding boxes
- Coordinate transformations
- Spatial relationship detection

**Use cases:** GIS, land management, geographic analytics.

### 3.9 Location Tracking Engine
- GPS location ingestion
- Last known location and location history
- Movement and speed detection
- Location accuracy filtering
- Location update events

**Use cases:** Delivery riders, vehicle tracking, asset monitoring, IoT devices.

### 3.10 Route Optimization Engine
- Optimal stop sequencing
- Multi-vehicle routing
- Vehicle Routing Problem (VRP)
- Delivery route optimization
- Time-window and capacity constraints

**Use cases:** Courier services, warehouse logistics, fleet management.

### 3.11 Reachability Engine
- Isochrone calculations (reachable within a time limit)
- Isodistance calculations (reachable within a travel distance)
- Accessibility analysis
- Coverage area generation

**Use cases:** Find customers within 15 minutes of a restaurant rather than using a simple 5 km radius.

### 3.12 Map Matching Engine
- Snap GPS traces to roads
- GPS noise correction
- Reconstruct traveled routes
- Road segment identification

**Use cases:** GPS tracking accuracy, trip history, fleet monitoring.

### 3.13 Boundary Engine
- Country boundaries
- Province and regional boundaries
- City and municipality boundaries
- Administrative area lookup
- Boundary geometry retrieval

**Use cases:** Geographic reporting, regional operations, service territories. Barangay-level coverage depends on available data.

### 3.14 Elevation Engine
- Altitude lookup
- Terrain elevation
- Route elevation profile
- Elevation gain and loss

**Use cases:** Robotics, agriculture, hiking, outdoor navigation.

### 3.15 Maps Engine
- Static map generation
- Map style and provider configuration
- Map marker generation
- Map resource access

**Use cases:** Dashboard maps, location previews, geographic reports. Interactive rendering remains in the frontend.

## 4. Core infrastructure modules

| Module | Responsibility |
|---|---|
| Application Management | Register and identify consuming applications |
| Authentication | Secure service-to-service API access |
| Provider Management | Configure geographic providers |
| Provider Fallback | Switch providers when eligible requests fail |
| Cache Management | Reduce redundant requests where permitted |
| Usage Management | Monitor provider usage and quotas |
| Rate Limiting | Prevent API abuse |
| Health Monitoring | Monitor service and provider availability |
| Event Management | Publish location and geofence events |

### Automatic provider fallback

```mermaid
flowchart TD
    A[Incoming Geo API Request] --> B{Cache hit?}
    B -- Yes --> R[Normalized API Response]
    B -- No --> P[Provider Manager]
    P --> G[Geoapify]
    G -- Success --> R
    G -- Eligible failure --> M[Mapbox]
    M -- Success --> R
    M -- Eligible failure --> GM[Google Maps]
    GM -- Success --> R
    GM -- Failure --> E[Service Error]
```

Each provider implements common interfaces for supported capabilities. Not all providers need to support every feature. Responses should remain consistent across providers while respecting attribution, accuracy, caching restrictions and licensing requirements. Provider priority is a proposed default, not a fixed requirement.

## 5. Recommended NestJS project structure

```text
nestjs-geo-engine-service/
├── src/
│   ├── modules/
│   │   ├── geocoding/
│   │   ├── address/
│   │   ├── distance/
│   │   ├── routing/
│   │   ├── route-matrix/
│   │   ├── places/
│   │   ├── geofencing/
│   │   ├── spatial/
│   │   ├── tracking/
│   │   ├── route-optimization/
│   │   ├── reachability/
│   │   ├── map-matching/
│   │   ├── boundaries/
│   │   ├── elevation/
│   │   ├── maps/
│   │   ├── applications/
│   │   ├── usage/
│   │   └── health/
│   ├── providers/
│   │   ├── geoapify/
│   │   ├── mapbox/
│   │   ├── google-maps/
│   │   ├── interfaces/
│   │   └── provider-manager/
│   ├── infrastructure/
│   │   ├── database/
│   │   ├── cache/
│   │   └── events/
│   ├── common/
│   ├── config/
│   ├── migrations/
│   ├── app.module.ts
│   └── main.ts
├── docs/
├── test/
├── Dockerfile
└── docker-compose.yml
```

## 6. Recommended technology stack

| Technology | Purpose |
|---|---|
| NestJS | Backend framework |
| TypeScript | Primary language |
| PostgreSQL | Persistent storage |
| PostGIS | Geographic data types and spatial queries |
| Turf.js | Local geographic calculations |
| Redis | Optional caching and latest location storage |
| Geoapify | Primary geographic API provider |
| Mapbox | Secondary geographic API provider |
| Google Maps Platform | Additional geographic API provider |
| Swagger / OpenAPI | API documentation |
| Docker | Containerization |
| Webhooks | Geographic event delivery |

PostGIS supports spatial indexing, proximity searches, geometry intersections and polygon containment directly in PostgreSQL, reducing the need for external API calls.

## 7. Cross-project use cases

| Project | Features |
|---|---|
| Food delivery | Rider tracking, delivery coverage, merchant discovery, ETA |
| Logistics | Fleet tracking, route optimization, shipment monitoring |
| HRIS / HRM | Geofenced attendance, field employee location |
| Asset inventory | Geographic asset tracking and mapping |
| E-commerce | Address validation, shipping coverage |
| Real estate | Nearby amenities, geographic property searches |
| Robotics | Outdoor GPS navigation, waypoints and boundaries |
| IoT | GPS device tracking and location monitoring |
| Agriculture | Land boundaries, area calculations and terrain |
| Travel | Nearby attractions, itinerary routing |

For The Meal Guides, the fulfillment engine can call the Geo Engine to calculate delivery distance and ETA, while the finance service remains responsible for calculating delivery fees.

## 8. Implementation roadmap

### Phase 1 — Core MVP
- Geocoding Engine
- Address Engine
- Distance Engine
- Routing Engine
- Route Matrix Engine
- Places Engine
- Basic Provider Management
- Authentication and health checks

### Phase 2 — Geographic intelligence
- PostgreSQL and PostGIS
- Geofencing Engine
- Spatial Engine
- Boundary Engine
- Reachability Engine
- Additional providers and automatic fallback

### Phase 3 — Real-time geographic operations
- Location Tracking Engine
- Location history
- Map Matching Engine
- Geofence events
- Route Optimization Engine

### Phase 4 — Extended geographic capabilities
- Maps Engine
- Elevation Engine
- Advanced provider usage management
- Self-hosted routing and geocoding options

## 9. Architecture rules

- Do not create a separate microservice for each engine.
- Do not store merchant, customer, employee or rider business information.
- Use generic identifiers such as `applicationId` and `entityId` for tracked entities.
- Do not require external APIs for calculations that can be performed locally.
- Do not implement custom WebSocket infrastructure if an existing real-time gateway can distribute location events.
- Keep geographic calculations separate from application-specific business decisions.
- Start with Geoapify before implementing every provider.
- Benchmark address accuracy and routing coverage in the Philippines before choosing production providers.

## 10. Long-term vision

Build a reusable Location Intelligence Platform rather than simply a Geoapify API wrapper. Over time, third-party integrations could be supplemented or replaced by self-hosted solutions such as OSRM, Valhalla and Nominatim without changing consuming applications.

## Reference documentation

- [Geoapify](https://www.geoapify.com/)
- [PostGIS](https://postgis.net/)
- [Mapbox documentation](https://docs.mapbox.com/)
- [Google Maps Platform documentation](https://developers.google.com/maps/documentation)

The architecture and roadmap are recommendations, not an implementation or a verified provider capability matrix.
