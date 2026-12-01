"use client";

import { useMemo, useState } from 'react';
import { AddressPicker, createAddressPickerClient } from '..';
import type { AddressPickerSelection } from '../types';

export function AddressPickerDemo() {
  const [selection, setSelection] = useState<AddressPickerSelection | null>(null);
  const client = useMemo(() => createAddressPickerClient('/api'), []);

  return <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)] xl:gap-6">
    <div className="min-w-0"><AddressPicker client={client} onChange={setSelection} /></div>
    <section className="min-w-0 rounded-xl border bg-muted/30 p-4 sm:p-5" aria-live="polite">
      <h3 className="font-semibold">Selection payload</h3>
      <p className="mt-1 text-sm text-muted-foreground">This is the value your form can save.</p>
      <pre className="mt-4 max-h-80 max-w-full overflow-auto rounded-lg bg-zinc-950 p-3 text-[11px] text-zinc-100 sm:p-4 sm:text-xs"><code>{JSON.stringify(selection, null, 2) ?? 'null'}</code></pre>
    </section>
  </div>;
}
