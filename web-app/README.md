# Geo Engine web app

This Next.js app is the browser documentation site and a source of reusable React examples for the Geo Engine service. Its address picker is an optional client-side example that can be copied into another React or Next.js app. Geo Engine APIs are headless and return data without a map client; a frontend map SDK is only needed when rendering an interactive map, tiles, or pins.

## Run locally

From the repository root, start the Geo Engine API:

```bash
pnpm start:dev
```

In another terminal, install the web app dependencies and start Next.js:

```bash
cd web-app
pnpm install
pnpm dev
```

Open `http://localhost:3000`. The Address, Geocoding, and Maps guides render from their canonical Markdown files in `docs/api`; they remain available if the API is stopped.

## Seed the address catalog

From the repository root, run the existing address seed target after configuring the database:

```bash
make seed_address
```

The command runs the address migration and seeds the supported country/area catalog. The picker currently displays the Philippines. With a single available country it selects that country automatically and starts at its root area (Region).

## Configure the local picker demo

The picker and API explorers call a same-origin Next.js proxy. It forwards allowlisted read-only Address API and open-provider Geocoding requests, and attaches consuming-app credentials on the server. Set these values in `web-app/.env.local` for local use:

```dotenv
GEO_ENGINE_BASE_URL=http://localhost:8000
GEO_ENGINE_APP_ID=postman
GEO_ENGINE_API_KEY=<credential-id>.<secret>
```

Use a credential belonging to an app registered with this Geo Engine. For a local development credential, run from the repository root:

```bash
pnpm app -- seed-dev
```

Copy the printed app ID and API key into `.env.local`, then restart `pnpm dev`. Never prefix these values with `NEXT_PUBLIC_`: they must stay server-side. For a serverless deployment, configure the same values as server-side environment variables and set `GEO_ENGINE_BASE_URL` to the deployed Geo Engine URL. The proxy does not forward user-supplied provider keys. Geoapify-backed IP and timezone operations remain documentation-only in the public tester. The API reference pages render without these credentials.

## Copy the address picker

Copy `src/components/customs/address-picker` and the shadcn UI files it uses into your app. Install or include these dependencies:

```bash
pnpm add react cmdk lucide-react @radix-ui/react-popover @radix-ui/react-dialog @radix-ui/react-label @radix-ui/react-slot class-variance-authority clsx tailwind-merge
```

Copy these shadcn primitives from `src/components/ui`:

- `button.tsx`
- `label.tsx`
- `popover.tsx`
- `command.tsx`
- `dialog.tsx` (required by the existing Command primitive)

The files use the `@/components/ui/*` and `@/lib/utils` aliases. Configure `@/*` for your `src/*` directory or adjust those imports, and copy the `cn` helper (`clsx` + `tailwind-merge`).

For Tailwind CSS v4, import `tailwindcss` in the host global stylesheet and preserve the shadcn CSS variable theme. The picker uses `background`, `foreground`, `border`, `input`, `ring`, `primary`, `muted`, `popover`, `accent`, and `destructive` theme colors; map those variables with an `@theme inline` block as this web app does in `src/app/globals.css`. If your shadcn setup uses `shadcn/tailwind.css`, keep that import too. The picker uses standard Tailwind utilities and adapts to narrow screens.

Example:

```tsx
import { useMemo } from 'react';
import {
  AddressPicker,
  createAddressPickerClient,
} from '@/components/customs/address-picker';

export function ShippingAddressFields() {
  const client = useMemo(
    () => createAddressPickerClient('/api/geo'),
    [],
  );

  return (
    <AddressPicker
      client={client}
      initialSelection={{ countryCode: 'PH', areaCode: 'PH-000001' }}
      onChange={(selection) => saveAddress(selection)}
    />
  );
}
```

`/api/geo` is an example host-app BFF URL. It should proxy the Geo Engine Address API and attach the app credentials on the server. `createAddressPickerClient` accepts any base URL and an optional custom `fetch`, so apps can use their own session, headers, and transport. `initialSelection` restores a saved path through the selected area’s ancestors. `onChange` receives the country and ordered area path.

The picker is for administrative areas such as region, province, city, and barangay. Use the Geo Engine Geocoding API’s `address-autocomplete` operation for street/building completion and coordinates.

## Self-host OSM geocoding

The `/self-hosting` page and [its source guide](docs/self-hosting.md) cover the matching Windows PostGIS install, enabling `postgis` and `pg_trgm` in the existing `DB_NAME` database, installing osm2pgsql 2.x, downloading the Philippines extract, and running the additive seed command. The importer reuses the repository's existing `DB_*` settings; it does not need another database or OSM-specific credential variables.

## Copy the map viewer

Copy `src/components/customs/map-viewer` and the shadcn `button.tsx`, `input.tsx`, and `label.tsx` primitives into the consuming app. Install `maplibre-gl`, `lucide-react`, `class-variance-authority`, `clsx`, and `tailwind-merge`. Include `maplibre-gl/dist/maplibre-gl.css` in the global stylesheet and configure the same `@/*` alias and Tailwind theme used by the address picker.

The viewer uses MapLibre GL JS and keyless OpenFreeMap Liberty, Positron, and Dark styles, based on OpenStreetMap data. OpenStreetMap Standard is included as a raster fallback if the initial vector style fails to load. Supply `mapStyles` as `{ id, label, style, usageType?, availability? }[]` to replace the defaults, choose `defaultMapStyleId`, and set `showMapStyleSelector={false}` to lock the chosen style. The interactive web app loads open-source styles only. Private consuming apps can use `createMapStylesClient(baseUrl)` to load the authenticated Geo Engine catalog and build Geoapify raster styles through their own BFF. Geoapify tile keys stay on the Geo Engine server. The BFF proxies `/maps/styles` and `/maps/styles/:styleId/tiles/:z/:x/:y.png`. Open-source tile providers do not require provider API keys. Pass `initialCenter`, `initialZoom`, `countryCode`, and `onSelect` as needed.

Create a client with `createMapViewerClient('/api/geo')` or point it at another BFF that proxies the Geo Engine `/geocoding/forward`, `/geocoding/address-autocomplete`, and `/geocoding/reverse` routes. The BFF attaches app credentials server-side. The viewer does not call the provider directly. IP and timezone lookup are not part of this component.

The repository demo is at `/map-viewer`. It loads keyless styles directly. Geocoding requires the server-side `GEO_ENGINE_BASE_URL`, `GEO_ENGINE_APP_ID`, and `GEO_ENGINE_API_KEY` settings described above. The `/maps` page documents paid tile setup without loading paid tiles in the web app.

## Web routes

The app uses a shared responsive navigation and footer across these routes:

- `/` — overview
- `/setup` — consuming-app authentication and request flow
- `/address` — complete Address API guide from the canonical Markdown file
- `/geocoding` — complete Geocoding API guide from the canonical Markdown file
- `/maps` — Maps API endpoints and paid provider setup guide
- `/picker` — interactive picker demo, copyable React example, and setup details
- `/self-hosting` — Windows/PostGIS setup and OSM PBF import guide
- `/map-viewer` — interactive worldwide map viewer with self-hosted-first geocoding and Photon fallback
- `/address` — live Address API request explorer plus the complete guide
- `/geocoding` — self-hosted-first request explorer plus the complete guide; BYOK-only routes are docs-only
- `/health` — health endpoint example

The navigation uses route links instead of in-page hash links. The mobile menu collapses behind a keyboard-accessible toggle, and documentation tables and code samples scroll within the page on narrow screens.
