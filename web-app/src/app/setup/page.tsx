import { ExternalLink, Terminal } from 'lucide-react';
import { FaGithub } from 'react-icons/fa';
import { PageHeading } from '@/components/site/page-heading';

const repository = 'https://github.com/jayemscript/nestjs-geo-engine-service';

export default function SetupPage() {
  return <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:py-14">
    <PageHeading eyebrow="Getting started" title="Setup and authentication" description="Application management is a repository CLI backed by the configured database. It is not an HTTP API and does not create credentials through a browser request." />

    <div className="grid gap-4 lg:grid-cols-2">
      <article className="min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-2"><Terminal className="size-5 text-primary" /><h2 className="text-lg font-semibold">Run the app commands</h2></div>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">From the repository root, with dependencies installed and the database configured, use the script to create or manage consuming-app credentials:</p>
        <pre className="mt-4 max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 text-xs leading-6 text-zinc-100"><code>{`# Create an application and issue its first key
npm run app -- create "rider-bff" "Rider BFF" web

# Issue another key for an existing application
npm run app -- issue "rider-bff"

# Expire a key by credential ID
npm run app -- expire "<credential-id>"

# Revoke a key by credential ID
npm run app -- revoke "<credential-id>"

# Seed local development apps (NODE_ENV=development only)
npm run app -- seed-dev`}</code></pre>
        <p className="mt-3 text-sm leading-6 text-muted-foreground"><code>create</code> and <code>issue</code> print the API key once. Save it securely. The <code>seed-dev</code> command is for local development and is rejected outside development mode.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Add an optional expiry with <code>--expires-at "2027-01-01T00:00:00Z"</code> to <code>create</code> or <code>issue</code>. With Make, pass the same timestamp as <code>expires_at="2027-01-01T00:00:00Z"</code>.</p>
      </article>

      <article className="min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold">Use the Makefile shortcuts</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">The repository already includes a <a href={`${repository}/blob/main/Makefile`} target="_blank" rel="noreferrer" className="underline underline-offset-4">Makefile</a>. If GNU Make is installed, run these targets from the repository root:</p>
        <pre className="mt-4 max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 text-xs leading-6 text-zinc-100"><code>{`make app_create slug=rider-bff name="Rider BFF" client_type=web
make app_issue slug=rider-bff
make app_expire credential_id="<credential-id>"
make app_revoke credential_id="<credential-id>"
make app_seed_dev`}</code></pre>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">A <code>Makefile</code> is a command list, not something you install. Install the GNU Make program to run it. Windows users can install <a href="https://www.msys2.org/" target="_blank" rel="noreferrer" className="underline underline-offset-4">MSYS2</a> and then run <code>pacman -S make</code> in its terminal. See the <a href="https://packages.msys2.org/packages/make" target="_blank" rel="noreferrer" className="underline underline-offset-4">MSYS2 make package</a> or the <a href="https://www.gnu.org/software/make/" target="_blank" rel="noreferrer" className="underline underline-offset-4">GNU Make project</a> for downloads and documentation.</p>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">The Makefile recipes call <code>npm run app -- ...</code> for you.</p>
      </article>
    </div>

    <section className="mt-5 rounded-2xl border bg-muted/30 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Request headers</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">API requests use your registered app credentials. Keep them in a trusted backend or serverless function and proxy browser requests through your BFF.</p>
      <pre className="mt-4 max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 text-xs leading-6 text-zinc-100"><code>{'x-app-id: <your-app-slug>\nx-api-key: <credential-id>.<secret>'}</code></pre>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">Always send <code>x-app-id</code> and <code>x-api-key</code>. Use the slug of the registered app for <code>x-app-id</code> and the full issued credential for <code>x-api-key</code>.</p>
      <div className="mt-5 rounded-xl border bg-card/70 p-4">
        <h3 className="font-semibold"><code>x-provider-key</code> is optional and module-specific</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Only send <code>x-provider-key</code> when an API module accepts a provider selector. For Geocoding, supported values are <code>self-hosted</code>, <code>photon-komoot</code> (also accepted as <code>maplibre</code>), and <code>geoapify</code>. If omitted, forward, reverse, and full-address autocomplete use the configured self-hosted data and may fall back to Photon. IP and timezone use Geoapify. This header contains a provider name, not a provider API key.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">The Address, Distance, and Geofencing APIs do not need a provider selector. The Maps API selects catalog styles by style ID. Mapbox and Google Maps are planned providers and are not currently selectable.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Geoapify credentials for server-side requests stay in <code>GEOAPIFY_API_KEY</code>. For a consuming app's own provider key, use that module's documented BYOK flow and keep the secret on your server.</p>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <div><h3 className="font-semibold">Serverless hosting</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">The web app and Geo Engine can be deployed separately. Configure the web app’s server environment with the deployed Geo Engine URL and a dedicated demo app credential. Keep app keys and provider BYOK keys server-side. Credential create/issue/expire/revoke remains an administrative CLI operation using the configured database; there is no application-management HTTP endpoint.</p></div>
        <div><h3 className="font-semibold">Live testing and BYOK</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">Try the <a href="/distance" className="font-medium text-primary underline underline-offset-4">Distance API calculator</a> and <a href="/geofencing" className="font-medium text-primary underline underline-offset-4">Geofencing point-in-zone demo</a> with the server-side Postman development credential configured. The Address API and self-hosted-first forward, reverse, and full-address autocomplete can also be tried through the web app proxy. Operations that require a Geoapify BYOK key, including IP and timezone, remain documentation-only in the public tester.</p></div>
      </div>
      <div className="mt-5 rounded-xl border bg-card/70 p-4">
        <h3 className="font-semibold">Default rate limits</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">For API quotas, optional <code>rate-limit</code> and <code>rate-time</code> headers, rate-limit response headers, and retry guidance, see the <a href="/rate-limiting" className="font-medium text-primary underline underline-offset-4">Rate limiting guide</a>.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Counters are in memory on each running service instance. They reset on restart and are not shared across serverless instances, so public deployments should also set per-client limits at their hosting gateway or BFF.</p>
      </div>
      <a href={repository} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline"><FaGithub className="size-5" aria-hidden="true" />View the Geo Engine source on GitHub<ExternalLink className="size-4" aria-hidden="true" /></a>
    </section>
  </div>;
}
