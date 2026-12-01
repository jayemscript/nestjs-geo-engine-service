"use client";

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown, LoaderCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useAddressPicker } from '../hooks/use-address-picker';
import { areaTypeLabel } from '../utils/area-label';
import type { AddressArea, AddressPickerProps } from '../types';

export function AddressPicker({ client, initialSelection, onChange, className, disabled = false }: AddressPickerProps) {
  const state = useAddressPicker(client, initialSelection, onChange);
  const [openLevel, setOpenLevel] = useState<number | null>(null);
  const labels = useMemo(() => {
    const seen = new Map<string, number>();
    return state.areas.map((options, index) => {
      const selected = state.selectedAreas[index];
      const key = selected?.key ?? options[0]?.key ?? 'area';
      const occurrence = (seen.get(key) ?? 0) + 1;
      seen.set(key, occurrence);
      const label = areaTypeLabel(key);
      return occurrence > 1 ? `${label} ${occurrence}` : label;
    });
  }, [state.areas, state.selectedAreas]);

  if (state.loading && state.countries.length === 0) return <div className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)} role="status"><LoaderCircle className="size-4 animate-spin" /> Loading address options…</div>;

  return (
    <div className={cn('min-w-0 space-y-4', className)}>
      {state.error && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert"><span>{state.error}</span><Button type="button" variant="outline" size="sm" onClick={state.retry}><RotateCcw className="mr-2 size-4" />Retry</Button></div>}
      {state.restoreMessage && <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm" role="status">{state.restoreMessage}</p>}
      {state.countries.length > 1 && <div className="grid gap-2"><Label htmlFor="address-picker-country">Country</Label><select id="address-picker-country" disabled={disabled || state.loading} value={state.country?.countryCode ?? ''} onChange={(event) => { const next = state.countries.find((item) => item.countryCode === event.target.value); if (next) state.selectCountry(next); }} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="" disabled>Select a country</option>{state.countries.map((item) => <option key={item.countryCode} value={item.countryCode}>{item.country}</option>)}</select></div>}
      {state.loading && state.country && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><LoaderCircle className="size-4 animate-spin" />Loading {state.country.country} areas…</p>}
      {state.country && state.areas.map((options, level) => {
        const selected = state.selectedAreas[level];
        const label = labels[level] ?? areaTypeLabel(selected?.key ?? options[0]?.key ?? 'area');
        return <div className="grid gap-2" key={`${level}-${selected?.code ?? 'root'}`}>
          <Label htmlFor={`address-picker-level-${level}`}>{label}</Label>
          <Popover open={openLevel === level} onOpenChange={(open) => setOpenLevel(open ? level : null)}>
            <PopoverTrigger asChild><Button id={`address-picker-level-${level}`} type="button" variant="outline" role="combobox" aria-expanded={openLevel === level} disabled={disabled || state.loading} className="w-full justify-between font-normal"><span className="truncate">{selected?.value ?? `Select ${label.toLowerCase()}`}</span><ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" /></Button></PopoverTrigger>
            <PopoverContent className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0" align="start"><Command><CommandInput placeholder={`Search ${label.toLowerCase()}…`} /><CommandList className="max-h-[min(60vh,300px)]"><CommandEmpty>{options.length ? 'No matching areas.' : 'No areas available.'}</CommandEmpty><CommandGroup>{options.map((area: AddressArea) => <CommandItem key={area.code} value={`${area.value} ${area.code}`} onSelect={() => { setOpenLevel(null); void state.selectArea(level, area); }}><Check className={cn('mr-2 size-4', selected?.code === area.code ? 'opacity-100' : 'opacity-0')} /><span className="min-w-0 truncate">{area.value}</span></CommandItem>)}</CommandGroup></CommandList></Command></PopoverContent>
          </Popover>
          {state.loadingLevel === level + 1 && <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status"><LoaderCircle className="size-3 animate-spin" />Loading child areas…</span>}
          {selected && !state.error && state.loadingLevel !== level + 1 && !state.areas[level + 1] && <span className="text-xs text-muted-foreground">No more administrative levels for this selection.</span>}
        </div>;
      })}
      {state.country && state.areas.length > 0 && state.areas[0].length === 0 && !state.loading && <p className="text-sm text-muted-foreground">No address areas are available for {state.country.country}.</p>}
      {!state.loading && state.countries.length === 0 && !state.error && <p className="text-sm text-muted-foreground">No countries with address data are available.</p>}
    </div>
  );
}
