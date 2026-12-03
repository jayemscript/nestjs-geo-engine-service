"use client";

import { useMemo, useState } from 'react';
import { MapViewer, createMapViewerClient, type MapViewerSelection } from '..';

export function MapViewerDemo() {
  const client = useMemo(() => createMapViewerClient('/api'), []);
  const [selection, setSelection] = useState<MapViewerSelection | null>(null);
  return <div className="space-y-4"><MapViewer client={client} countryCode="PH" onSelect={setSelection} />
    {selection && <pre className="max-h-64 max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-100"><code>{JSON.stringify(selection, null, 2)}</code></pre>}
  </div>;
}
