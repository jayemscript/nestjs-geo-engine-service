'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Coordinate = { lat: number; lon: number };
type DistanceResponse = { data?: { distance?: number; units?: string }; code?: string; message?: string };

const initialFrom = { lat: '14.5995', lon: '120.9842' };
const initialTo = { lat: '14.6042', lon: '120.9822' };

function coordinatePoint({ lat, lon }: Coordinate) {
  return { x: 44 + ((lon + 180) / 360) * 512, y: 28 + ((90 - lat) / 180) * 224 };
}

export function DistanceCalculator() {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [units, setUnits] = useState('kilometers');
  const [result, setResult] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const origin = { lat: Number(from.lat), lon: Number(from.lon) };
    const destination = { lat: Number(to.lat), lon: Number(to.lon) };
    if (![origin.lat, origin.lon, destination.lat, destination.lon].every(Number.isFinite)
      || origin.lat < -90 || origin.lat > 90 || destination.lat < -90 || destination.lat > 90
      || origin.lon < -180 || origin.lon > 180 || destination.lon < -180 || destination.lon > 180) {
      setResult(null);
      setMessage('Enter valid decimal coordinates. Latitude ranges from -90 to 90 and longitude from -180 to 180.');
      return;
    }

    setLoading(true);
    setMessage('');
    try {
      const response = await fetch('/api/distance/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: origin, to: destination, units }),
      });
      const payload = await response.json() as DistanceResponse;
      if (!response.ok) throw new Error(response.status === 429 ? 'Rate limit reached. Wait before trying again.' : payload.message ?? 'The distance could not be calculated.');
      setResult(payload.data?.distance ?? null);
    } catch (error) {
      setResult(null);
      setMessage(error instanceof Error ? error.message : 'The calculation service is unavailable.');
    } finally {
      setLoading(false);
    }
  }

  const origin = { lat: Number(from.lat), lon: Number(from.lon) };
  const destination = { lat: Number(to.lat), lon: Number(to.lon) };
  const valid = Number.isFinite(origin.lat) && Number.isFinite(origin.lon) && Number.isFinite(destination.lat) && Number.isFinite(destination.lon)
    && Math.abs(origin.lat) <= 90 && Math.abs(destination.lat) <= 90 && Math.abs(origin.lon) <= 180 && Math.abs(destination.lon) <= 180;
  const start = coordinatePoint(origin);
  const end = coordinatePoint(destination);

  return <section className="mb-8 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
    <div className="mb-5"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Interactive example</p><h2 className="mt-2 text-xl font-semibold">Measure between two points</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Edit the coordinates to see the returned straight-line distance plotted between them.</p></div>
    <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
      <form className="space-y-4" onSubmit={(event) => void calculate(event)}>
        {([["Starting point", from, setFrom], ["Destination", to, setTo]] as const).map(([title, value, setter], index) => <fieldset key={title} className="space-y-2"><legend className="text-sm font-medium">{title}</legend><div className="grid grid-cols-2 gap-3"><div><Label htmlFor={`distance-lat-${index}`}>Latitude</Label><Input id={`distance-lat-${index}`} className="mt-1" inputMode="decimal" value={value.lat} onChange={(event) => setter((current) => ({ ...current, lat: event.target.value }))} /></div><div><Label htmlFor={`distance-lon-${index}`}>Longitude</Label><Input id={`distance-lon-${index}`} className="mt-1" inputMode="decimal" value={value.lon} onChange={(event) => setter((current) => ({ ...current, lon: event.target.value }))} /></div></div></fieldset>)}
        <div><Label htmlFor="distance-units">Distance units</Label><select id="distance-units" value={units} onChange={(event) => setUnits(event.target.value)} className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="kilometers">Kilometers</option><option value="meters">Meters</option><option value="miles">Miles</option></select></div>
        <Button type="submit" disabled={loading} className="w-full">{loading ? 'Calculating…' : 'Calculate distance'}</Button>
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
        {result !== null && <p role="status" className="rounded-lg bg-muted p-3 text-sm">Distance <strong>{result.toLocaleString(undefined, { maximumFractionDigits: 3 })} {units}</strong></p>}
      </form>
      <div className="flex min-h-56 flex-col justify-center rounded-xl border bg-muted/30 p-3">
        <svg viewBox="0 0 600 280" role="img" aria-label={valid ? `Coordinate plot joining the starting point at ${origin.lat}, ${origin.lon} and destination at ${destination.lat}, ${destination.lon}` : 'Coordinate plot. Enter valid coordinates to show points.'} className="w-full">
          <path d="M44 28V252H556" fill="none" stroke="currentColor" strokeOpacity=".25" />
          {[0, 1, 2, 3].map((index) => <g key={index}><path d={`M44 ${28 + index * 74}H556`} stroke="currentColor" strokeOpacity=".1" /><path d={`M172 ${28 + index * 56}V252`} stroke="currentColor" strokeOpacity=".1" /></g>)}
          {valid && <><line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="var(--primary)" strokeWidth="2.5" strokeDasharray="6 5" /><circle cx={start.x} cy={start.y} r="7" fill="#0e9f6e" stroke="white" strokeWidth="3" /><circle cx={end.x} cy={end.y} r="7" fill="#d97706" stroke="white" strokeWidth="3" /><text x={start.x + 11} y={start.y - 10} fontSize="12" fill="currentColor">From</text><text x={end.x + 11} y={end.y - 10} fontSize="12" fill="currentColor">To</text></>}
          <text x="44" y="270" fontSize="11" fill="currentColor" fillOpacity=".65">−180° longitude</text><text x="450" y="270" fontSize="11" fill="currentColor" fillOpacity=".65">180° longitude</text><text x="8" y="34" fontSize="11" fill="currentColor" fillOpacity=".65">90°N</text><text x="15" y="250" fontSize="11" fill="currentColor" fillOpacity=".65">90°S</text>
        </svg>
        <div className="flex flex-wrap gap-4 px-2 text-xs text-muted-foreground"><span><span className="mr-2 inline-block size-2.5 rounded-full bg-emerald-600" />Starting point</span><span><span className="mr-2 inline-block size-2.5 rounded-full bg-amber-600" />Destination</span></div>
      </div>
    </div>
  </section>;
}
