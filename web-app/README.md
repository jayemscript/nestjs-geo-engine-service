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

Open `http://localhost:3000`. The Address and Geocoding guides render from `docs/api/address/README.md` and `docs/api/geocoding/README.md`; they remain available if the API is stopped.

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

The picker is for administrative areas such as region, province, city, and barangay. Use the Geo Engine Geocoding API’s `address-autocomplete` operation for street/building completion and coordinates. The map viewer is not included yet.

## Web routes

The app uses a shared responsive navigation and footer across these routes:

- `/` — overview
- `/setup` — consuming-app authentication and request flow
- `/address` — complete Address API guide from the canonical Markdown file
- `/geocoding` — complete Geocoding API guide from the canonical Markdown file
- `/picker` — interactive picker demo, copyable React example, and setup details
- `/address` — live Address API request explorer plus the complete guide
- `/geocoding` — live Photon-backed request explorer plus the complete guide; BYOK-only routes are docs-only
- `/health` — health endpoint example

The navigation uses route links instead of in-page hash links. The mobile menu collapses behind a keyboard-accessible toggle, and documentation tables and code samples scroll within the page on narrow screens.
