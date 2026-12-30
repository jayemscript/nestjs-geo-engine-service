'use client';

import { useMemo, useState } from 'react';
import { ArrowDownUp, MapPinned, RotateCcw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

type SimulationMode = 'routing' | 'matrix' | 'planner';
type Place = { id: string; name: string; district: string; latitude: number; longitude: number };
type MapStop = { placeId: string; label: string; color: string };
type MapLeg = { from: string; to: string; color: string; dashed?: boolean };

const places: Place[] = [
  { id: 'makati', name: 'Makati CBD', district: 'Makati City', latitude: 14.5547, longitude: 121.0244 },
  { id: 'bgc', name: 'Bonifacio Global City', district: 'Taguig City', latitude: 14.5509, longitude: 121.0494 },
  { id: 'ortigas', name: 'Ortigas Center', district: 'Pasig City', latitude: 14.5866, longitude: 121.0614 },
  { id: 'cubao', name: 'Cubao', district: 'Quezon City', latitude: 14.619, longitude: 121.05 },
  { id: 'manila', name: 'Manila City Hall', district: 'Manila', latitude: 14.5896, longitude: 120.9818 },
  { id: 'moa', name: 'Mall of Asia', district: 'Pasay City', latitude: 14.5352, longitude: 120.9822 },
];

const modes = {
  drive: { label: 'Driving', speedKph: 22, roadFactor: 1.34 },
  bike: { label: 'Cycling', speedKph: 16, roadFactor: 1.28 },
  walk: { label: 'Walking', speedKph: 4.5, roadFactor: 1.18 },
} as const;

const agentSamples = [
  { id: 'Rider A', placeId: 'makati', color: '#b56b16' },
  { id: 'Rider B', placeId: 'cubao', color: '#287b70' },
  { id: 'Rider C', placeId: 'manila', color: '#7655a5' },
];

const shipmentSamples = [
  { id: 'Order 104', pickupId: 'makati', dropoffId: 'bgc' },
  { id: 'Order 105', pickupId: 'manila', dropoffId: 'cubao' },
  { id: 'Order 106', pickupId: 'ortigas', dropoffId: 'moa' },
  { id: 'Order 107', pickupId: 'bgc', dropoffId: 'ortigas' },
];

function place(id: string) {
  return places.find((item) => item.id === id) ?? places[0];
}

function straightLineKm(from: Place, to: Place) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latDelta = radians(to.latitude - from.latitude);
  const lonDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latDelta / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(lonDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimate(fromId: string, toId: string, mode: keyof typeof modes = 'drive') {
  if (fromId === toId) return { distanceKm: 0, seconds: 0 };
  const settings = modes[mode];
  const distanceKm = straightLineKm(place(fromId), place(toId)) * settings.roadFactor;
  return { distanceKm, seconds: Math.round((distanceKm / settings.speedKph) * 3600) };
}

function formatDistance(kilometers: number) {
  return kilometers < 1 ? `${Math.round(kilometers * 1000)} m` : `${kilometers.toFixed(1)} km`;
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`;
}

function MapSketch({ stops, legs }: { stops: MapStop[]; legs: MapLeg[] }) {
  const point = (item: Place) => ({
    x: 42 + ((item.longitude - 120.97) / 0.105) * 516,
    y: 28 + ((14.65 - item.latitude) / 0.135) * 278,
  });

  return <div className="overflow-hidden rounded-xl border border-[#ded8c9] bg-[#f5f3ea]">
    <div className="flex items-center justify-between border-b border-[#ded8c9] px-4 py-3">
      <div className="flex items-center gap-2 text-sm font-medium text-[#382f20]"><MapPinned className="size-4 text-[#a36a17]" /> Metro Manila</div>
      <span className="text-xs text-[#746b59]">Schematic view · NCR</span>
    </div>
    <svg viewBox="0 0 600 340" role="img" aria-label="Schematic map of sample route locations in Metro Manila" className="block aspect-[600/340] w-full">
      <rect width="600" height="340" fill="#f5f3ea" />
      <path d="M0 228 C92 198 124 226 191 204 S302 210 350 174 S443 167 600 112 L600 340 L0 340Z" fill="#e8eddf" />
      <path d="M-10 92 C73 117 95 88 169 118 S265 143 315 111 S408 69 468 96 S548 133 612 111" fill="none" stroke="#b9d7d4" strokeWidth="13" strokeLinecap="round" opacity=".82" />
      <path d="M-10 92 C73 117 95 88 169 118 S265 143 315 111 S408 69 468 96 S548 133 612 111" fill="none" stroke="#f8faf5" strokeWidth="2" strokeDasharray="5 7" opacity=".9" />
      {[
        'M-20 276 L608 18', 'M-10 318 L575 30', 'M20 38 L590 290', 'M74 -10 L489 360',
        'M204 -12 L575 336', 'M-10 160 L608 211', 'M-10 255 L610 149', 'M132 0 L44 350',
        'M362 -6 L256 348', 'M510 -10 L390 350',
      ].map((path, index) => <path key={path} d={path} fill="none" stroke={index % 3 === 0 ? '#ffffff' : '#ddd8c9'} strokeWidth={index % 3 === 0 ? 3 : 1.5} opacity=".88" />)}
      <text x="24" y="324" fill="#77715f" fontSize="10" letterSpacing="1.3">NCR · PHILIPPINES</text>
      {legs.map((leg, index) => {
        const start = point(place(leg.from));
        const end = point(place(leg.to));
        const bend = index % 2 === 0 ? -18 : 18;
        return <path key={`${leg.from}-${leg.to}-${index}`} d={`M ${start.x} ${start.y} Q ${(start.x + end.x) / 2} ${(start.y + end.y) / 2 + bend} ${end.x} ${end.y}`} fill="none" stroke={leg.color} strokeWidth="4" strokeLinecap="round" strokeDasharray={leg.dashed ? '6 6' : undefined} opacity=".85" />;
      })}
      {stops.map((stop) => {
        const item = place(stop.placeId);
        const { x, y } = point(item);
        const shiftLeft = x > 440;
        return <g key={`${stop.placeId}-${stop.label}`}>
          <circle cx={x} cy={y} r="10" fill="white" opacity=".95" />
          <circle cx={x} cy={y} r="6" fill={stop.color} stroke="white" strokeWidth="1.5" />
          <text x={x + (shiftLeft ? -13 : 13)} y={y - 10} textAnchor={shiftLeft ? 'end' : 'start'} fill="#342c1e" fontSize="11" fontWeight="600" paintOrder="stroke" stroke="#f5f3ea" strokeWidth="4" strokeLinejoin="round">{stop.label}</text>
        </g>;
      })}
    </svg>
  </div>;
}

function PlaceSelect({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return <label htmlFor={id} className="block text-sm font-medium">
    {label}
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {places.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.district}</option>)}
    </select>
  </label>;
}

function SimulationBanner() {
  return <div className="mb-5 flex flex-wrap items-start gap-3 rounded-xl border border-[#d8c79e] bg-[#fbf6e8] px-4 py-3 text-sm text-[#4a3c22]">
    <Sparkles className="mt-0.5 size-4 shrink-0 text-[#9a6515]" />
    <p className="min-w-0 flex-1 leading-6"><strong>Browser-only simulation.</strong> Uses sample NCR locations and a simple distance-and-speed estimate. It sends no request and does not return Geoapify or road-network results.</p>
    <span className="rounded-full border border-[#d8c79e] px-2.5 py-1 text-[11px] font-semibold text-[#725014]">NO API CALLS</span>
  </div>;
}

function RoutingSimulation() {
  const [fromId, setFromId] = useState('makati');
  const [toId, setToId] = useState('bgc');
  const [waypointIds, setWaypointIds] = useState<string[]>([]);
  const [mode, setMode] = useState<keyof typeof modes>('drive');
  const routeIds = [fromId, ...waypointIds, toId];
  const route = routeIds.slice(1).reduce((total, currentId, index) => {
    const leg = estimate(routeIds[index], currentId, mode);
    return { distanceKm: total.distanceKm + leg.distanceKm, seconds: total.seconds + leg.seconds };
  }, { distanceKm: 0, seconds: 0 });
  const stops: MapStop[] = routeIds.map((placeId, index) => ({
    placeId,
    label: index === 0 ? 'Start' : index === routeIds.length - 1 ? 'Destination' : `Stop ${index}`,
    color: index === 0 ? '#287b70' : index === routeIds.length - 1 ? '#bb6522' : '#7655a5',
  }));
  const legs: MapLeg[] = routeIds.slice(1).map((placeId, index) => ({ from: routeIds[index], to: placeId, color: '#b56b16' }));

  return <div className="grid gap-5 lg:grid-cols-[minmax(230px,.78fr)_minmax(0,1.22fr)]">
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1"><PlaceSelect id="route-sim-from" label="Starting point" value={fromId} onChange={setFromId} /><PlaceSelect id="route-sim-to" label="Destination" value={toId} onChange={setToId} /></div>
      {waypointIds.map((waypointId, index) => <div key={`waypoint-${index}`} className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><PlaceSelect id={`route-sim-stop-${index}`} label={`Ordered stop ${index + 1}`} value={waypointId} onChange={(nextId) => setWaypointIds((current) => current.map((item, itemIndex) => itemIndex === index ? nextId : item))} /></div>
        <Button type="button" variant="outline" size="sm" className="mb-0.5 shrink-0" aria-label={`Remove stop ${index + 1}`} onClick={() => setWaypointIds((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</Button>
      </div>)}
      {waypointIds.length < 3 && <Button type="button" variant="outline" className="w-full" onClick={() => {
        const nextPlace = places.find((item) => ![fromId, toId, ...waypointIds].includes(item.id)) ?? places[0];
        setWaypointIds((current) => [...current, nextPlace.id]);
      }}>Add ordered stop</Button>}
      <label htmlFor="route-sim-mode" className="block text-sm font-medium">Travel mode
        <select id="route-sim-mode" value={mode} onChange={(event) => setMode(event.target.value as keyof typeof modes)} className="mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {Object.entries(modes).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select>
      </label>
      <Button type="button" variant="outline" className="w-full justify-center" onClick={() => { setFromId(toId); setToId(fromId); }}><ArrowDownUp className="mr-2 size-4" /> Swap places</Button>
      <div className="grid grid-cols-2 gap-3 pt-1">
        <Metric label="Estimated distance" value={formatDistance(route.distanceKm)} />
        <Metric label="Estimated travel" value={formatDuration(route.seconds)} />
      </div>
      <p className="text-xs leading-5 text-muted-foreground">Estimate uses straight-line distance with a city-street multiplier and assumed average speed for {modes[mode].label.toLowerCase()}.</p>
    </div>
    <MapSketch stops={stops} legs={legs} />
  </div>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border bg-background px-3 py-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tracking-tight">{value}</p></div>;
}

function MatrixSimulation() {
  const [sourceIds, setSourceIds] = useState(['makati', 'manila']);
  const [targetIds, setTargetIds] = useState(['bgc', 'ortigas', 'moa']);
  const sources = places.filter((item) => sourceIds.includes(item.id));
  const targets = places.filter((item) => targetIds.includes(item.id));
  const pairCount = sources.length * targets.length;
  const totalKm = sources.reduce((total, from) => total + targets.reduce((rowTotal, to) => rowTotal + estimate(from.id, to.id).distanceKm, 0), 0);

  function toggle(setIds: (next: string[] | ((current: string[]) => string[])) => void, id: string) {
    setIds((current) => current.includes(id)
      ? (current.length > 1 ? current.filter((item) => item !== id) : current)
      : [...current, id]);
  }

  return <div className="space-y-5">
    <div className="grid gap-4 lg:grid-cols-[minmax(240px,.72fr)_minmax(0,1.28fr)]">
      <div className="rounded-xl border bg-background p-4">
        <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Choose source and target sets</h3><span className="text-xs text-muted-foreground">{pairCount} pairs</span></div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Pick at least one source and one target. A place can be in both sets.</p>
        <div className="mt-3 overflow-hidden rounded-lg border">
          <div className="grid grid-cols-[minmax(0,1fr)_52px_52px] items-center gap-1 bg-muted/40 px-2 py-2 text-[11px] font-medium text-muted-foreground"><span>Location</span><span className="text-center">Source</span><span className="text-center">Target</span></div>
          {places.map((item) => <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_52px_52px] items-center gap-1 border-t px-2 py-2 text-sm">
            <span className="min-w-0 truncate" title={`${item.name}, ${item.district}`}>{item.name}</span>
            <label className="grid cursor-pointer place-items-center"><span className="sr-only">Use {item.name} as a source</span><input type="checkbox" checked={sourceIds.includes(item.id)} onChange={() => toggle(setSourceIds, item.id)} className="size-4 accent-[#287b70]" /></label>
            <label className="grid cursor-pointer place-items-center"><span className="sr-only">Use {item.name} as a target</span><input type="checkbox" checked={targetIds.includes(item.id)} onChange={() => toggle(setTargetIds, item.id)} className="size-4 accent-[#b56b16]" /></label>
          </div>)}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2"><Metric label="Sources" value={String(sources.length)} /><Metric label="Targets" value={String(targets.length)} /><Metric label="All pairs" value={String(pairCount)} /></div>
      </div>
      <MapSketch
        stops={places.filter((item) => sourceIds.includes(item.id) || targetIds.includes(item.id)).map((item) => {
          const isSource = sourceIds.includes(item.id);
          const isTarget = targetIds.includes(item.id);
          return { placeId: item.id, label: `${isSource && isTarget ? 'S/T' : isSource ? 'S' : 'T'} · ${item.name}`, color: isSource && isTarget ? '#7655a5' : isSource ? '#287b70' : '#b56b16' };
        })}
        legs={sources.flatMap((from) => targets.map((to) => ({ from: from.id, to: to.id, color: '#b56b16', dashed: true })))}
      />
    </div>
    <div className="overflow-hidden rounded-xl border bg-background">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3"><h3 className="text-sm font-semibold">Drive estimate for each source and target</h3><span className="text-xs text-muted-foreground">Rows are sources · columns are targets</span></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] border-collapse text-sm">
          <thead><tr className="bg-muted/45"><th scope="col" className="w-36 border-b px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">Source ↓ / Target →</th>{targets.map((item) => <th key={item.id} scope="col" className="border-b px-3 py-2.5 text-left text-xs font-semibold">{item.name}</th>)}</tr></thead>
          <tbody>{sources.map((from) => <tr key={from.id}> <th scope="row" className="border-b px-3 py-2.5 text-left text-xs font-semibold">{from.name}</th>{targets.map((to) => {
            const result = estimate(from.id, to.id);
            return <td key={to.id} className="border-b px-3 py-2.5 tabular-nums"><span className={from.id === to.id ? 'text-muted-foreground' : 'font-medium'}>{formatDistance(result.distanceKm)}</span>{from.id !== to.id && <span className="ml-1.5 text-xs text-muted-foreground">{formatDuration(result.seconds)}</span>}</td>;
          })}</tr>)}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground"><span>Combined distance estimate across all pairs</span><span className="font-semibold text-foreground">{formatDistance(totalKm)}</span></div>
    </div>
    <p className="text-xs leading-5 text-muted-foreground">Every cell is generated locally from the selected coordinates. The matrix is illustrative and may differ from actual one-way streets, traffic, and provider results.</p>
  </div>;
}

type PlannedAgent = { id: string; placeId: string; color: string; shipments: typeof shipmentSamples[number][]; distanceKm: number; seconds: number };

function buildSamplePlan(agentCount: number): PlannedAgent[] {
  const agents: PlannedAgent[] = agentSamples.slice(0, agentCount).map((agent) => ({ ...agent, shipments: [], distanceKm: 0, seconds: 0 }));
  for (const shipment of shipmentSamples) {
    const candidates = agents.map((agent) => {
      const approach = estimate(agent.placeId, shipment.pickupId);
      const delivery = estimate(shipment.pickupId, shipment.dropoffId);
      return { agent, tripKm: approach.distanceKm + delivery.distanceKm, tripSeconds: approach.seconds + delivery.seconds, score: approach.distanceKm + delivery.distanceKm + agent.distanceKm * 0.45 };
    }).sort((a, b) => a.score - b.score);
    const chosen = candidates[0];
    chosen.agent.shipments.push(shipment);
    chosen.agent.distanceKm += chosen.tripKm;
    chosen.agent.seconds += chosen.tripSeconds;
    chosen.agent.placeId = shipment.dropoffId;
  }
  return agents;
}

function PlannerSimulation() {
  const [agentCount, setAgentCount] = useState(2);
  const plan = useMemo(() => buildSamplePlan(agentCount), [agentCount]);
  const legs = plan.flatMap((agent) => {
    let currentPlaceId = agentSamples.find((sample) => sample.id === agent.id)?.placeId ?? agent.placeId;
    return agent.shipments.flatMap((shipment) => {
      const approach = { from: currentPlaceId, to: shipment.pickupId, color: agent.color };
      const delivery = { from: shipment.pickupId, to: shipment.dropoffId, color: agent.color };
      currentPlaceId = shipment.dropoffId;
      return [approach, delivery];
    });
  });
  const stops: MapStop[] = [
    ...plan.map((agent) => ({ placeId: agentSamples.find((sample) => sample.id === agent.id)?.placeId ?? agent.placeId, label: agent.id, color: agent.color })),
    ...shipmentSamples.flatMap((shipment) => [
      { placeId: shipment.pickupId, label: 'Pickup', color: '#3d7a50' },
      { placeId: shipment.dropoffId, label: 'Drop-off', color: '#b45642' },
    ]),
  ];

  return <div className="space-y-5">
    <div className="grid gap-4 lg:grid-cols-[minmax(230px,.7fr)_minmax(0,1.3fr)]">
      <div className="rounded-xl border bg-background p-4">
        <h3 className="text-sm font-semibold">Sample delivery run</h3>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">Four pickup-and-delivery orders across Metro Manila.</p>
        <fieldset className="mt-4"><legend className="text-sm font-medium">Available riders</legend><div className="mt-2 grid grid-cols-3 gap-2">
          {[1, 2, 3].map((count) => <button key={count} type="button" aria-pressed={agentCount === count} onClick={() => setAgentCount(count)} className={`rounded-lg border px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${agentCount === count ? 'border-primary bg-primary/10 text-foreground' : 'bg-background text-muted-foreground hover:bg-muted/60'}`}>{count} {count === 1 ? 'rider' : 'riders'}</button>)}
        </div></fieldset>
        <div className="mt-4 space-y-2 border-t pt-3">
          {shipmentSamples.map((shipment) => <div key={shipment.id} className="flex items-center justify-between gap-3 text-xs"><span className="font-semibold">{shipment.id}</span><span className="truncate text-right text-muted-foreground">{place(shipment.pickupId).name} → {place(shipment.dropoffId).name}</span></div>)}
        </div>
      </div>
      <MapSketch stops={stops} legs={legs} />
    </div>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {plan.map((agent) => <article key={agent.id} className="overflow-hidden rounded-xl border bg-background">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3"><div className="flex items-center gap-2 text-sm font-semibold"><span className="size-2.5 rounded-full" style={{ backgroundColor: agent.color }} />{agent.id}</div><span className="text-xs text-muted-foreground">Starts · {place(agentSamples.find((sample) => sample.id === agent.id)?.placeId ?? agent.placeId).name}</span></div>
        {agent.shipments.length ? <ol className="space-y-0 px-4 py-2">
          {agent.shipments.flatMap((shipment) => [
            { id: `${shipment.id}-pickup`, label: shipment.id, kind: 'Pickup', placeId: shipment.pickupId },
            { id: `${shipment.id}-dropoff`, label: shipment.id, kind: 'Drop-off', placeId: shipment.dropoffId },
          ]).map((stop, index) => <li key={stop.id} className="relative flex gap-3 py-2.5">
            <span className="relative mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold" style={{ borderColor: agent.color, color: agent.color }}>{index + 1}{index < agent.shipments.length * 2 - 1 && <span className="absolute left-1/2 top-5 h-5 border-l border-dashed border-border" />}</span>
            <div className="min-w-0"><p className="text-xs text-muted-foreground">{stop.kind} · {stop.label}</p><p className="truncate text-sm font-medium">{place(stop.placeId).name}</p></div>
          </li>)}
        </ol> : <p className="px-4 py-5 text-sm text-muted-foreground">No orders assigned in this sample.</p>}
        <div className="grid grid-cols-2 border-t bg-muted/25"><div className="px-4 py-3"><p className="text-xs text-muted-foreground">Estimated travel</p><p className="mt-1 text-sm font-semibold">{formatDuration(agent.seconds)}</p></div><div className="border-l px-4 py-3"><p className="text-xs text-muted-foreground">Estimated distance</p><p className="mt-1 text-sm font-semibold">{formatDistance(agent.distanceKm)}</p></div></div>
      </article>)}
    </div>
    <p className="text-xs leading-5 text-muted-foreground">This simplified browser demo assigns orders with a nearest-rider heuristic and keeps each pickup before its drop-off. It does not apply time windows, traffic, service time, capacity, or the provider optimizer.</p>
  </div>;
}

export function RouteSimulationDemo({ mode }: { mode: SimulationMode }) {
  const [resetKey, setResetKey] = useState(0);
  const title = mode === 'routing' ? 'Try a sample route' : mode === 'matrix' ? 'Compare a small route matrix' : 'Play through a delivery plan';
  const description = mode === 'routing'
    ? 'Choose two familiar NCR locations and see an illustrative distance and travel-time estimate.'
    : mode === 'matrix'
      ? 'Select several NCR locations to see the source-to-destination comparisons side by side.'
      : 'Change the sample rider count and see how a simple local assignment can change.';

  return <section aria-labelledby={`route-simulation-${mode}`} className="mb-8 rounded-2xl border bg-card p-5 shadow-sm sm:p-6 lg:p-7">
    <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-2xl"><p className="text-xs font-semibold text-primary">Interactive sandbox · NCR</p><h2 id={`route-simulation-${mode}`} className="mt-1.5 text-xl font-semibold tracking-tight">{title}</h2><p className="mt-1.5 text-sm leading-6 text-muted-foreground">{description}</p></div>
      <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setResetKey((current) => current + 1)}><RotateCcw className="mr-1.5 size-3.5" />Reset demo</Button>
    </div>
    <SimulationBanner />
    {mode === 'routing' ? <RoutingSimulation key={resetKey} /> : mode === 'matrix' ? <MatrixSimulation key={resetKey} /> : <PlannerSimulation key={resetKey} />}
  </section>;
}
