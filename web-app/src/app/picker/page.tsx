import { AddressPickerDemo } from '@/components/customs/address-picker/views/address-picker-demo';
import { CopyTextButton } from '@/components/docs/copy-code-buttons';
import { PageHeading } from '@/components/site/page-heading';

const integrationExample = `'use client';

import { useMemo } from 'react';
import {
  AddressPicker,
  createAddressPickerClient,
} from '@/components/customs/address-picker';

export function ShippingAddressFields() {
  const client = useMemo(
    () => createAddressPickerClient('/api/geo'),
    [],
  );

  return (
    <AddressPicker
      client={client}
      initialSelection={{ countryCode: 'PH', areaCode: 'PH-000001' }}
      onChange={(selection) => saveAddress(selection)}
    />
  );
}`;

export default function PickerPage() {
  return <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:py-14">
    <PageHeading eyebrow="Copy into your app" title="Reusable address picker" description="This is an optional copyable React component example, not a requirement for using Geo Engine. It loads a country’s root areas, then the selected area’s direct children. Use Geocoding separately for street, building, and coordinate completion." />
    <p className="mb-5 rounded-xl border bg-card p-4 text-sm leading-6 text-muted-foreground">Copy the <a href="https://github.com/jayemscript/nestjs-geo-engine-service/tree/main/web-app/src/components/customs/address-picker" target="_blank" rel="noreferrer" className="font-medium text-foreground underline underline-offset-4">address-picker folder from GitHub</a> into your React app and customize it for your own form and design system. This component is one client-side example; if it needs adaptation, the headless Address API still works with any frontend or server client.</p>
    <div className="min-w-0 rounded-2xl border bg-card p-3 shadow-sm sm:p-5 lg:p-6"><AddressPickerDemo /></div>

    <div className="mt-6 grid gap-4 xl:grid-cols-2">
      <article className="min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6"><h2 className="text-lg font-semibold">Supporting packages and shadcn UI</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">The picker uses Button, Label, Popover, and Command. Copy Dialog too because the existing Command primitive imports it.</p><pre className="mt-4 max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-100"><code>{'pnpm add cmdk lucide-react @radix-ui/react-popover @radix-ui/react-dialog @radix-ui/react-label @radix-ui/react-slot class-variance-authority clsx tailwind-merge'}</code></pre><p className="mt-4 text-sm leading-6 text-muted-foreground">Copy the five shadcn UI files and the address-picker folder. Configure the <code>@/*</code> alias for <code>src/*</code> or adjust imports. Keep the shadcn CSS variables mapped in Tailwind and copy the <code>cn</code> helper from <code>src/lib/utils.ts</code>.</p></article>
      <article className="relative min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6"><h2 className="text-lg font-semibold">React integration</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Point the client to your BFF. It should attach the Geo Engine app credentials server-side.</p><div className="relative mt-4"><CopyTextButton text={integrationExample} /><pre className="max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 pt-12 text-xs leading-5 text-zinc-100"><code>{integrationExample}</code></pre></div></article>
    </div>

    <p className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm leading-6">For local use, set <code>GEO_ENGINE_BASE_URL</code>, <code>GEO_ENGINE_APP_ID</code>, and <code>GEO_ENGINE_API_KEY</code> in <code>web-app/.env.local</code>, then restart Next.js. For hosting, set the same values as server-side environment variables in the web app deployment. The proxy only allows read-only Address and open-provider requests; it never forwards BYOK credentials.</p>
  </div>;
}
