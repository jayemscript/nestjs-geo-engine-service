'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const samples = {
  bbox: { type: 'bbox', bbox: [120.95, 14.55, 121.02, 14.65] },
  polygon: { type: 'Polygon', coordinates: [[[120.95, 14.55], [121.02, 14.55], [121.015, 14.64], [120.96, 14.65], [120.95, 14.55]]] },
} as const;

type CheckResponse = { data?: { inside?: boolean }; message?: string };

export function GeofencingDemo() {
  const [latitude, setLatitude] = useState('14.5995');
  const [longitude, setLongitude] = useState('120.9842');
  const [shape, setShape] = useState<keyof typeof samples>('bbox');
  const [inside, setInside] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      setInside(null);
      setMessage('Enter latitude from -90 to 90 and longitude from -180 to 180.');
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/geofencing/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ point: { lat, lon }, geometry: samples[shape] }),
      });
      const result = await response.json() as CheckResponse;
      if (!response.ok) throw new Error(response.status === 429 ? 'Rate limit reached. Wait before trying again.' : result.message ?? 'The point could not be checked.');
      setInside(result.data?.inside ?? null);
    } catch (error) {
      setInside(null);
      setMessage(error instanceof Error ? error.message : 'The geofencing service is unavailable.');
    } finally {
      setLoading(false);
    }
  }

  const pointX = 52 + ((Number(longitude) - 120.93) / 0.11) * 496;
  const pointY = 28 + ((14.68 - Number(latitude)) / 0.16) * 224;

  return <section className="mb-8 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
    <div className="mb-5"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Interactive example</p><h2 className="mt-2 text-xl font-semibold">Check a point against a zone</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Choose a sample boundary and move the point to check whether it is inside.</p></div>
    <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
      <form className="space-y-4" onSubmit={(event) => void check(event)}>
        <div><Label htmlFor="geofence-shape">Boundary shape</Label><select id="geofence-shape" value={shape} onChange={(event) => { setShape(event.target.value as keyof typeof samples); setInside(null); }} className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="bbox">Bounding box</option><option value="polygon">Polygon</option></select></div>
        <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="geofence-lat">Latitude</Label><Input id="geofence-lat" className="mt-1" inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} /></div><div><Label htmlFor="geofence-lon">Longitude</Label><Input id="geofence-lon" className="mt-1" inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} /></div></div>
        <Button type="submit" disabled={loading} className="w-full">{loading ? 'Checking…' : 'Check zone'}</Button>
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
        {inside !== null && <p role="status" className={`rounded-lg p-3 text-sm ${inside ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}>Point is <strong>{inside ? 'inside' : 'outside'}</strong> the {shape === 'bbox' ? 'bounding box' : 'polygon'}.</p>}
      </form>
      <div className="flex min-h-56 flex-col justify-center rounded-xl border bg-muted/30 p-3">
        <svg viewBox="0 0 600 280" role="img" aria-label={`Sample ${shape === 'bbox' ? 'bounding box' : 'polygon'} boundary and submitted point`} className="w-full">
          <path d="M52 28V252H548" fill="none" stroke="currentColor" strokeOpacity=".25" />
          {[0, 1, 2, 3].map((index) => <g key={index}><path d={`M52 ${28 + index * 56}H548`} stroke="currentColor" strokeOpacity=".1" /><path d={`M176 ${28 + index * 56}V252`} stroke="currentColor" strokeOpacity=".1" /></g>)}
          {shape === 'bbox' ? <rect x="142" y="70" width="316" height="140" rx="4" fill="var(--primary)" fillOpacity=".12" stroke="var(--primary)" strokeWidth="2" /> : <polygon points="142,210 458,210 444,84 170,70" fill="var(--primary)" fillOpacity=".12" stroke="var(--primary)" strokeWidth="2" />}
          <circle cx={Math.min(548, Math.max(52, pointX))} cy={Math.min(252, Math.max(28, pointY))} r="8" fill={inside === false ? '#d97706' : '#0e9f6e'} stroke="white" strokeWidth="3" />
          <text x="52" y="270" fontSize="11" fill="currentColor" fillOpacity=".65">120.93°E</text><text x="460" y="270" fontSize="11" fill="currentColor" fillOpacity=".65">121.04°E</text>
        </svg>
        <div className="flex flex-wrap gap-4 px-2 text-xs text-muted-foreground"><span><span className="mr-2 inline-block size-2.5 rounded-sm bg-primary/40" />Fence area</span><span><span className="mr-2 inline-block size-2.5 rounded-full bg-emerald-600" />Submitted point</span></div>
      </div>
    </div>
  </section>;
}
