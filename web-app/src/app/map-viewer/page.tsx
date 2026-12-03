import { MapViewerDemo } from '@/components/customs/map-viewer/views/map-viewer-demo';
import { PageHeading } from '@/components/site/page-heading';
import { CopyTextButton } from '@/components/docs/copy-code-buttons';

const installCommand = 'pnpm add maplibre-gl lucide-react class-variance-authority clsx tailwind-merge';
const integrationExample = `'use client';

import { useMemo } from 'react';
import { MapViewer, createMapViewerClient } from '@/components/customs/map-viewer';

export function LocationField() {
  const client = useMemo(() => createMapViewerClient('/api/geo'), []);
  return <MapViewer client={client} countryCode="PH" onSelect={(selection) => saveLocation(selection)} />;
}`;

export default function MapViewerPage() {
  return <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:py-14">
    <PageHeading
      eyebrow="Copy into your app"
      title="Open-source map viewer"
      description="Search full addresses with Geo Engine, select a map point for reverse lookup, and browse worldwide using keyless OpenStreetMap styles. The picker is an optional React example. The headless APIs also work with other clients."
    />

    <p className="mb-4 rounded-xl border bg-card p-4 text-sm leading-6 text-muted-foreground">This interactive demo loads open-source map styles only. Paid Geoapify styles are available through the Maps API for private consuming apps. See the <a href="/maps" className="font-medium underline underline-offset-4">Maps API guide</a> for provider setup and cURL examples. Create a Geoapify BYOK key at <a href="https://myprojects.geoapify.com/" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">Geoapify MyProjects</a>.</p>
    <div className="min-w-0 rounded-2xl border bg-card p-3 shadow-sm sm:p-5">
      <MapViewerDemo />
    </div>

    <div className="mt-5 grid min-w-0 gap-4 xl:grid-cols-2">
      <section className="min-w-0 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">Install and configure</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Copy the <a href="https://github.com/jayemscript/nestjs-geo-engine-service/tree/main/web-app/src/components/customs/map-viewer" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">map-viewer folder from GitHub</a> and the shadcn Button, Input, and Label primitives. Customize it for your project. Import MapLibre CSS in your global stylesheet, keep the source attribution visible, and configure the host app’s <code>@/*</code> alias and Tailwind theme. This component is an example only; the headless APIs can be used from other clients even if this viewer needs project-specific fixes.</p>
        <pre className="mt-4 overflow-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-100"><code>{installCommand}</code></pre>
        <p className="mt-3 text-sm leading-6 text-muted-foreground"><code>mapStyles</code> accepts custom style entries. Set <code>defaultMapStyleId</code> and <code>showMapStyleSelector</code> to control selection. Built-in OpenFreeMap styles need no provider key. Self-hosted tiles are planned.</p>
      </section>

      <section className="relative min-w-0 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">React integration</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Point the geocoding client to your BFF. It proxies forward, reverse, and full-address autocomplete and attaches the app credential server-side.</p>
        <div className="relative mt-3"><CopyTextButton text={integrationExample} /><pre className="max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 pt-12 text-xs leading-5 text-zinc-100"><code>{integrationExample}</code></pre></div>
      </section>

      <section className="min-w-0 rounded-2xl border bg-card p-5 xl:col-span-2">
        <h2 className="font-semibold">Map usage types</h2>
        <dl className="mt-3 grid gap-3 text-sm leading-6 text-muted-foreground sm:grid-cols-3">
          <div><dt className="font-medium text-foreground">Open-source</dt><dd>Loaded by this demo from OpenFreeMap and OpenStreetMap public styles. No provider API key is needed.</dd></div>
          <div><dt className="font-medium text-foreground">Paid</dt><dd>Geoapify styles can be configured in a private app through the authenticated Maps API and a server-side provider key.</dd></div>
          <div><dt className="font-medium text-foreground">Self-hosted</dt><dd>Self-hosted map tiles are planned. The current OSM import supports geocoding.</dd></div>
        </dl>
      </section>
    </div>
  </div>;
}
