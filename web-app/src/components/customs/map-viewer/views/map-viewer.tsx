"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { setWorkerUrl } from 'maplibre-gl';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { MapGeocodingResult, MapStyleOption, MapViewerProps } from '../types';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());

export const DEFAULT_MAP_STYLES: MapStyleOption[] = [
  {
    id: 'liberty',
    label: 'Liberty',
    provider: 'openfreemap',
    usageType: 'open-source',
    style: 'https://tiles.openfreemap.org/styles/liberty',
  },
  {
    id: 'positron',
    label: 'Positron',
    provider: 'openfreemap',
    usageType: 'open-source',
    style: 'https://tiles.openfreemap.org/styles/positron',
  },
  {
    id: 'dark',
    label: 'Dark',
    provider: 'openfreemap',
    usageType: 'open-source',
    style: 'https://tiles.openfreemap.org/styles/dark',
  },
  {
    id: 'osm-raster',
    label: 'OpenStreetMap Standard',
    provider: 'openstreetmap',
    usageType: 'open-source',
    style: {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256,
          attribution: '© OpenStreetMap contributors',
        },
      },
      layers: [{ id: 'osm-raster', type: 'raster', source: 'osm' }],
    },
  },
];

export function MapViewer({ client, mapStyles, defaultMapStyleId, showMapStyleSelector = true, initialCenter = { latitude: 14.5995, longitude: 120.9842 }, initialZoom = 11, countryCode, onSelect, className }: MapViewerProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const sequence = useRef(0);
  const [styleId, setStyleId] = useState('');
  const [query, setQuery] = useState('');
  const [point, setPoint] = useState(initialCenter);
  const [results, setResults] = useState<MapGeocodingResult[]>([]);
  const [message, setMessage] = useState('');
  const [messageIsError, setMessageIsError] = useState(false);
  const [mapError, setMapError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resultOperation, setResultOperation] = useState<'forward' | 'address-autocomplete'>('address-autocomplete');
  const [coordinates, setCoordinates] = useState({ lat: String(initialCenter.latitude), lon: String(initialCenter.longitude) });
  const styles = useMemo(() => mapStyles?.length ? mapStyles : DEFAULT_MAP_STYLES, [mapStyles]);
  const usableStyles = useMemo(() => styles.filter((item) => !item.availability || item.availability === 'available'), [styles]);
  const selectedStyle = usableStyles.find((item) => item.id === styleId) ?? usableStyles.find((item) => item.id === defaultMapStyleId) ?? usableStyles[0];

  useEffect(() => { setStyleId(defaultMapStyleId && usableStyles.some((item) => item.id === defaultMapStyleId) ? defaultMapStyleId : usableStyles[0]?.id ?? ''); }, [defaultMapStyleId, usableStyles]);
  useEffect(() => {
    if (!container.current || !selectedStyle || map.current) return;
    const instance = new maplibregl.Map({ container: container.current, style: selectedStyle.style, center: [initialCenter.longitude, initialCenter.latitude], zoom: initialZoom });
    instance.addControl(new maplibregl.NavigationControl(), 'top-right');
    instance.on('error', (event) => {
      const detail = event.error?.message;
      setMapError(detail ? `Map tiles could not be loaded: ${detail}` : 'Map tiles could not be loaded. Check the selected style and network connection.');
    });
    instance.on('load', () => setMapError(''));
    instance.on('click', (event) => { void reverse(event.lngLat.lat, event.lngLat.lng); });
    map.current = instance;
    return () => { marker.current?.remove(); instance.remove(); map.current = null; };
  }, []);
  useEffect(() => { if (selectedStyle && map.current) map.current.setStyle(selectedStyle.style); }, [selectedStyle]);
  useEffect(() => {
    const controller = new AbortController();
    const term = query.trim();
    if (term.length < 3) { setResults([]); return () => controller.abort(); }
    const timer = window.setTimeout(async () => {
      try { setResults(await client.autocomplete(term, countryCode, controller.signal)); setResultOperation('address-autocomplete'); setMessage(''); setMessageIsError(false); }
      catch (error) { if (!controller.signal.aborted) { setMessage((error as Error).message); setMessageIsError(true); } }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, countryCode, client]);

  function placePin(latitude: number, longitude: number) {
    setPoint({ latitude, longitude });
    setCoordinates({ lat: String(latitude), lon: String(longitude) });
    marker.current?.remove();
    if (map.current) marker.current = new maplibregl.Marker({ color: '#d99a1c' }).setLngLat([longitude, latitude]).addTo(map.current);
    map.current?.flyTo({ center: [longitude, latitude], zoom: Math.max(map.current.getZoom(), 15) });
  }
  async function reverse(latitude: number, longitude: number) {
    const current = ++sequence.current;
    placePin(latitude, longitude); setBusy(true); setMessage('Looking up this location…'); setMessageIsError(false);
    try { const matches = await client.reverse(latitude, longitude); if (sequence.current !== current) return; const result = matches[0] ?? null; setMessage(result?.formattedAddress ?? 'No nearby match was found. The selected coordinates are saved.'); setMessageIsError(false); setResults(matches); setResultOperation('address-autocomplete'); onSelect?.({ operation: 'reverse', latitude, longitude, result }); }
    catch (error) { if (sequence.current === current) { setMessage((error as Error).message); setMessageIsError(true); } } finally { if (sequence.current === current) setBusy(false); }
  }
  async function forward() {
    const current = ++sequence.current; setBusy(true); setMessage('Searching…'); setMessageIsError(false);
    try { const matches = await client.forward(query.trim(), countryCode); if (sequence.current !== current) return; setResults(matches); setResultOperation('forward'); setMessage(matches.length ? '' : 'No matching places found.'); setMessageIsError(false); }
    catch (error) { if (sequence.current === current) { setMessage((error as Error).message); setMessageIsError(true); } } finally { if (sequence.current === current) setBusy(false); }
  }
  function choose(result: MapGeocodingResult, operation: 'forward' | 'address-autocomplete') {
    if (result.latitude == null || result.longitude == null) return;
    placePin(result.latitude, result.longitude); setQuery(result.formattedAddress ?? result.name ?? ''); setResults([]); setMessage(result.formattedAddress ?? '');
    onSelect?.({ operation, latitude: result.latitude, longitude: result.longitude, result });
  }

  return <section className={cn('grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.75fr)]', className)}>
    <div className="relative min-w-0 overflow-hidden rounded-xl border"><div ref={container} className="h-[360px] w-full sm:h-[480px]" aria-label="Interactive OpenStreetMap" />{showMapStyleSelector && styles.length > 1 && <select aria-label="Map style" value={styleId} onChange={(event) => { setStyleId(event.target.value); setMapError(''); }} className="absolute left-3 top-3 z-10 max-w-[calc(100%-1.5rem)] rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{(['open-source', 'paid', 'self-hosted'] as const).map((usageType) => {
      const group = styles.filter((style) => (style.usageType ?? 'open-source') === usageType);
      if (group.length === 0) return null;
      const label = usageType === 'open-source' ? 'Open source' : usageType === 'paid' ? 'Paid' : 'Self-hosted';
      return <optgroup key={usageType} label={label}>{group.map((style) => <option key={style.id} value={style.id} disabled={style.availability !== undefined && style.availability !== 'available'}>{style.label}{style.availability === 'requires-api-key' ? ' (API key required)' : style.availability === 'documentation-only' ? ' (documentation only)' : style.availability === 'unavailable' ? ' (preview unavailable)' : ''}</option>)}</optgroup>;
    })}</select>}{mapError && <p role="alert" className="absolute bottom-10 left-3 right-3 z-10 rounded-md bg-background/95 p-2 text-xs text-destructive shadow">{mapError} Try the OpenStreetMap Standard style.</p>}</div>
    <div className="min-w-0 space-y-5 rounded-xl border bg-card p-4 sm:p-5">
      <div><Label htmlFor="map-search">Search an address or place</Label><div className="mt-2 flex gap-2"><Input id="map-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Street, building, or place" /><Button type="button" disabled={busy || query.trim().length < 2} onClick={() => void forward()}>Search</Button></div>
        {results.length > 0 && <ul className="mt-2 max-h-48 overflow-auto rounded-md border" aria-label="Address suggestions">{results.map((result, index) => <li key={`${result.latitude}-${result.longitude}-${index}`}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => choose(result, resultOperation)}>{result.formattedAddress ?? result.name ?? 'Unnamed place'}</button></li>)}</ul>}</div>
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); const lat = Number(coordinates.lat), lon = Number(coordinates.lon); if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180) void reverse(lat, lon); else { setMessage('Enter latitude from -90 to 90 and longitude from -180 to 180.'); setMessageIsError(true); } }}><Label>Reverse lookup coordinates</Label><div className="grid grid-cols-2 gap-2"><Input aria-label="Latitude" inputMode="decimal" value={coordinates.lat} onChange={(event) => setCoordinates((value) => ({ ...value, lat: event.target.value }))} /><Input aria-label="Longitude" inputMode="decimal" value={coordinates.lon} onChange={(event) => setCoordinates((value) => ({ ...value, lon: event.target.value }))} /></div><Button type="submit" variant="outline" disabled={busy} className="w-full">Find nearby address</Button></form>
      {message && <p role={messageIsError ? 'alert' : 'status'} className={`break-words text-sm ${messageIsError ? 'text-destructive' : 'text-muted-foreground'}`}>{busy ? 'Loading. ' : ''}{message}</p>}
      <p className="break-all text-xs text-muted-foreground">{point.latitude.toFixed(6)}, {point.longitude.toFixed(6)}</p>
    </div>
  </section>;
}
