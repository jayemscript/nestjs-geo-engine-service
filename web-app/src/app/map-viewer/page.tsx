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
    <PageHeading eyebrow="Copy into your app" title="Reusable OpenStreetMap viewer" description="Search full addresses with Geo Engine’s self-hosted OSM dataset and Photon fallback, select a map point for reverse lookup, and switch between open map styles. Map tiles browse worldwide; geocoding covers the imported extract. This optional React example is independent of the headless Geo Engine APIs." />
    <div className="min-w-0 rounded-2xl border bg-card p-3 shadow-sm sm:p-5"><MapViewerDemo /></div>
    <div className="mt-5 grid min-w-0 gap-4 xl:grid-cols-2">
      <section className="min-w-0 rounded-2xl border bg-card p-5"><h2 className="font-semibold">Install and configure</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Copy the map-viewer folder and the shadcn Button, Input, and Label primitives. Import MapLibre CSS in your global stylesheet, keep the source attribution visible, and configure the host app’s <code>@/*</code> alias and Tailwind theme.</p><pre className="mt-4 overflow-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-100"><code>{installCommand}</code></pre><p className="mt-3 text-sm leading-6 text-muted-foreground"><code>mapStyles</code> accepts an array of <code>{'{ id, label, style }'}</code> options. Set <code>defaultMapStyleId</code> and <code>showMapStyleSelector</code> to control style selection. The built-in styles use OpenFreeMap, whose tiles come from OpenStreetMap.</p></section>
      <section className="relative min-w-0 rounded-2xl border bg-card p-5"><h2 className="font-semibold">React integration</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Point the client to your BFF. It proxies forward, reverse, and full-address autocomplete and attaches the app credential on the server.</p><div className="relative mt-3"><CopyTextButton text={integrationExample} /><pre className="max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 pt-12 text-xs leading-5 text-zinc-100"><code>{integrationExample}</code></pre></div></section>
    </div>
  </div>;
}
