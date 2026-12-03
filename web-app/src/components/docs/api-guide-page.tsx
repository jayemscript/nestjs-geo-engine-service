import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { MarkdownDocument } from './markdown-document';
import { PageHeading } from '@/components/site/page-heading';
import { LiveApiExplorer } from '@/components/api-explorer/live-api-explorer';

async function loadGuide(path: string, title: string, cacheKey?: string) {
  "use cache";
  try {
    return await readFile(resolve(process.cwd(), '..', path), 'utf8');
  } catch {
    return `# ${title}\n\nThe source guide could not be loaded. Run this web app from the repository so it can read the canonical API documentation.`;
  }
}

export async function ApiGuidePage({ path, title, eyebrow, description, liveCategory, beforeGuide, cacheKey }: { path: string; title: string; eyebrow: string; description: string; liveCategory?: 'address' | 'geocoding'; beforeGuide?: ReactNode; cacheKey?: string }) {
  const source = await loadGuide(path, title, cacheKey);
  return <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:py-14">
    <PageHeading eyebrow={eyebrow} title={title} description={description} />
    {liveCategory === 'geocoding' && <p className="mb-4 rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-sm leading-6">The live tester uses Geo Engine’s default routing for forward, reverse, and full-address autocomplete: self-hosted OSM data first, then Photon if local data is unavailable. Geoapify-backed IP/timezone calls and requests that use your own provider key are documented below and are not sent through this public demo. See the <a href="/self-hosting" className="font-medium underline underline-offset-4">self-hosting guide</a> to import OSM data.</p>}
    {liveCategory && <div className="mb-8"><LiveApiExplorer category={liveCategory} /></div>}
    {beforeGuide}
    <div className="min-w-0 rounded-2xl border bg-card p-4 shadow-sm sm:p-6 lg:p-8"><MarkdownDocument source={source} /></div>
  </div>;
}
