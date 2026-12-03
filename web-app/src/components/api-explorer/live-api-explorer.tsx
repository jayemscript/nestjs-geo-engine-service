"use client";

import { useState, type FormEvent } from 'react';
import { LoaderCircle, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Field = { name: string; label: string; placeholder?: string; required?: boolean; location?: 'query' | 'path' };
type Operation = { id: string; label: string; group: string; fields: Field[]; provider?: string; path: (values: Record<string, string>) => string };

const operations: Operation[] = [
  { id: 'health', label: 'Service health', group: 'Service', fields: [], path: () => '/api/health' },
  { id: 'countries', label: 'List countries', group: 'Address API', fields: [], path: () => '/api/address/countries' },
  { id: 'area-types', label: 'List country area types', group: 'Address API', fields: [{ name: 'countryCode', label: 'Country code', placeholder: 'PH', required: true, location: 'path' }], path: (values) => `/api/address/countries/${encodeURIComponent(values.countryCode)}/area-types` },
  { id: 'areas', label: 'Browse areas', group: 'Address API', fields: [{ name: 'countryCode', label: 'Country code', placeholder: 'PH', required: true, location: 'path' }, { name: 'parentCode', label: 'Parent area code', placeholder: 'Optional' }, { name: 'limit', label: 'Limit', placeholder: '10' }, { name: 'offset', label: 'Offset', placeholder: '0' }], path: (values) => `/api/address/countries/${encodeURIComponent(values.countryCode)}/areas` },
  { id: 'area-lookup', label: 'Get an area and its ancestors', group: 'Address API', fields: [{ name: 'countryCode', label: 'Country code', placeholder: 'PH', required: true, location: 'path' }, { name: 'areaCode', label: 'Area code', placeholder: 'PH-000001', required: true, location: 'path' }], path: (values) => `/api/address/countries/${encodeURIComponent(values.countryCode)}/areas/${encodeURIComponent(values.areaCode)}` },
  { id: 'address-search', label: 'Search administrative areas', group: 'Address API', fields: [{ name: 'countryCode', label: 'Country code', placeholder: 'PH', required: true, location: 'path' }, { name: 'q', label: 'Search text', placeholder: 'Quezon', required: true }, { name: 'key', label: 'Area type key', placeholder: 'city (optional)' }], path: (values) => `/api/address/countries/${encodeURIComponent(values.countryCode)}/autocomplete` },
  { id: 'forward', label: 'Forward geocoding', group: 'Open provider · Photon', provider: 'photon-komoot', fields: [{ name: 'q', label: 'Address or place', placeholder: '38 Upper Montagu Street, London', required: true }, { name: 'countryCode', label: 'Country code', placeholder: 'GB' }, { name: 'limit', label: 'Result limit', placeholder: '5' }], path: () => '/api/geocoding/forward' },
  { id: 'reverse', label: 'Reverse geocoding', group: 'Open provider · Photon', provider: 'photon-komoot', fields: [{ name: 'lat', label: 'Latitude', placeholder: '51.5138', required: true }, { name: 'lon', label: 'Longitude', placeholder: '-0.1436', required: true }, { name: 'limit', label: 'Result limit', placeholder: '1' }], path: () => '/api/geocoding/reverse' },
  { id: 'address-autocomplete', label: 'Full address autocomplete', group: 'Open provider · Photon', provider: 'photon-komoot', fields: [{ name: 'q', label: 'Address text', placeholder: '38 Upper Montagu', required: true }, { name: 'countryCode', label: 'Country code', placeholder: 'GB' }, { name: 'limit', label: 'Result limit', placeholder: '5' }], path: () => '/api/geocoding/address-autocomplete' },
];

export function LiveApiExplorer({ category }: { category?: 'address' | 'geocoding' | 'health' }) {
  const visibleOperations = operations.filter((operation) => !category || (category === 'address' ? operation.group === 'Address API' : category === 'health' ? operation.group === 'Service' : operation.group === 'Open provider · Photon'));
  const [operationId, setOperationId] = useState(visibleOperations[0]?.id ?? '');
  const [values, setValues] = useState<Record<string, string>>({ countryCode: category === 'geocoding' ? 'GB' : 'PH', limit: '5', offset: '0' });
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<number | null>(null);
  const [response, setResponse] = useState('');
  const [requestError, setRequestError] = useState<string | null>(null);
  const operation = visibleOperations.find((item) => item.id === operationId) ?? visibleOperations[0];

  async function sendRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!operation) return;
    const url = new URL(operation.path(values), window.location.origin);
    for (const field of operation.fields) {
      const value = values[field.name]?.trim();
      if (field.location !== 'path' && value) url.searchParams.set(field.name, value);
    }
    setLoading(true);
    setStatus(null);
    setResponse('');
    setRequestError(null);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (operation.provider) headers['x-provider-key'] = operation.provider;
      const result = await fetch(`${url.pathname}${url.search}`, { headers, cache: 'no-store' });
      const text = await result.text();
      setStatus(result.status);
      try { setResponse(JSON.stringify(JSON.parse(text), null, 2)); }
      catch { setResponse(text || '(empty response)'); }
    } catch {
      setRequestError('The live request could not reach the web app API proxy. Check the deployment and server configuration.');
    } finally {
      setLoading(false);
    }
  }

  if (!operation) return null;

  return <section className="min-w-0 rounded-2xl border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="live-api-title">
    <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Try it live</p><h2 id="live-api-title" className="mt-1 text-xl font-semibold">API request</h2></div><p className="text-xs text-muted-foreground">Credentials stay on the server.</p></div>
    <form onSubmit={sendRequest} className="mt-5 space-y-4">
      <label className="grid gap-2 text-sm font-medium">Operation<select value={operationId} onChange={(event) => { setOperationId(event.target.value); setStatus(null); setResponse(''); setRequestError(null); }} className="h-10 w-full rounded-md border border-input bg-background px-3 font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring">{visibleOperations.map((item) => <option key={item.id} value={item.id}>{item.group} — {item.label}</option>)}</select></label>
      {operation.fields.length > 0 && <div className="grid min-w-0 gap-3 sm:grid-cols-2">{operation.fields.map((field) => <label key={field.name} className="grid min-w-0 gap-2 text-sm font-medium">{field.label}<input value={values[field.name] ?? ''} onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} placeholder={field.placeholder} required={field.required} className="h-10 min-w-0 w-full rounded-md border border-input bg-background px-3 font-normal outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" /></label>)}</div>}
      <Button type="submit" disabled={loading} className="w-full sm:w-auto">{loading ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" />}{loading ? 'Sending…' : 'Send request'}</Button>
    </form>
    {requestError && <p className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert">{requestError}</p>}
    {status !== null && <div className="mt-5 min-w-0"><div className="mb-2 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">Response</h3><span className={status >= 200 && status < 300 ? 'text-xs font-medium text-green-700 dark:text-green-400' : 'text-xs font-medium text-destructive'}>HTTP {status}</span></div><pre className="max-h-[min(65vh,520px)] max-w-full overflow-auto rounded-xl bg-zinc-950 p-3 text-[11px] leading-5 text-zinc-100 sm:p-4 sm:text-xs"><code>{response}</code></pre></div>}
  </section>;
}
