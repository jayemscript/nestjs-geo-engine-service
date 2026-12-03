import Link from 'next/link';
import { ArrowRight, Compass, MapPinned, ShieldCheck, Gauge, Map, Ruler, Fence } from 'lucide-react';
import { PageHeading } from '@/components/site/page-heading';

const sections = [
  { href: '/setup', title: 'Setup and authentication', text: 'Configure consuming-app credentials and send protected requests through a backend.', icon: ShieldCheck },
  { href: '/address', title: 'Address API', text: 'Browse countries and administrative areas for structured address forms.', icon: Compass },
  { href: '/geocoding', title: 'Geocoding API', text: 'Find places, complete full addresses, resolve coordinates, IP locations, and timezones.', icon: MapPinned },
  { href: '/distance', title: 'Distance API', text: 'Measure straight-line distances, shortlist nearby locations, and calculate bearings and midpoints.', icon: Ruler },
  { href: '/geofencing', title: 'Geofencing API', text: 'Check whether coordinates fall inside boxes and polygon service zones.', icon: Fence },
  { href: '/self-hosting', title: 'Self-host OSM geocoding', text: 'Import country, continent, or planet extracts into your own PostGIS dataset.', icon: MapPinned },
  { href: '/rate-limiting', title: 'Rate limiting', text: 'See request quotas, override headers, 429 responses, and hosting limitations.', icon: Gauge },
  { href: '/picker', title: 'Reusable address picker', text: 'Try the responsive cascading picker and copy its React integration example.', icon: Compass },
  { href: '/map-viewer', title: 'Reusable map viewer', text: 'Search addresses, reverse lookup map points, and switch OpenStreetMap styles.', icon: Map },
];

export default function Home() {
  return <div className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 sm:py-16 lg:py-20">
    <PageHeading eyebrow="Geo Engine · Developer reference" title="Addresses, places, and coordinates in one API." description="Use the Address API for administrative choices, then Geocoding for street-level addresses and location data. Explore the guides or try the reusable address picker." />
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {sections.map(({ href, title, text, icon: Icon }) => <Link key={href} href={href} className="group flex min-h-48 flex-col rounded-2xl border bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6">
        <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" /></span>
        <h2 className="mt-5 text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-2 flex-1 text-sm leading-6 text-muted-foreground">{text}</p>
        <span className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary">Open page <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" /></span>
      </Link>)}
    </div>
    <section className="mt-8 rounded-2xl border bg-muted/30 p-5 sm:p-7">
      <h2 className="text-lg font-semibold">A note about frontend maps</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">Geo Engine is headless: address lookup, geocoding, reverse lookup, IP location, and timezone services return data without a map client. Use a map SDK only when your frontend needs to render a map, tiles, or pins. The address picker is an optional copyable React example for client-side integration, not a requirement for calling the APIs.</p>
    </section>
  </div>;
}
