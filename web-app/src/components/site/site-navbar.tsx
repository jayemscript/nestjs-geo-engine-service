"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { cn } from '@/lib/utils';

const links = [
  { href: '/', label: 'Overview' },
  { href: '/setup', label: 'Setup' },
  { href: '/address', label: 'Address API' },
  { href: '/geocoding', label: 'Geocoding API' },
  { href: '/maps', label: 'Maps API' },
  { href: '/self-hosting', label: 'Self-hosting' },
  { href: '/rate-limiting', label: 'Rate limits' },
  { href: '/picker', label: 'Picker' },
  { href: '/map-viewer', label: 'Map viewer' },
  { href: '/health', label: 'Health' },
];

export function SiteNavbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => setMobileOpen(false), [pathname]);

  const linkClass = (href: string) => cn(
    'rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    pathname === href ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground',
  );

  return <header className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
    <div className="mx-auto flex min-h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
      <Link href="/" className="flex min-w-0 items-center gap-2 rounded-sm font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-sm text-primary-foreground">G</span>
        <span className="truncate">Geo Engine <span className="font-normal text-muted-foreground">Docs</span></span>
      </Link>

      <nav aria-label="Main navigation" className="hidden items-center gap-1 md:flex">
        {links.slice(1).map((link) => <Link key={link.href} href={link.href} aria-current={pathname === link.href ? 'page' : undefined} className={linkClass(link.href)}>{link.label}</Link>)}
      </nav>

      <button type="button" className="grid size-10 shrink-0 place-items-center rounded-md text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden" aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={mobileOpen} aria-controls="mobile-navigation" onClick={() => setMobileOpen((open) => !open)}>
        {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
    </div>

    {mobileOpen && <nav id="mobile-navigation" aria-label="Mobile navigation" className="grid gap-1 border-t px-4 py-3 md:hidden sm:px-6">
      {links.slice(1).map((link) => <Link key={link.href} href={link.href} aria-current={pathname === link.href ? 'page' : undefined} className={cn(linkClass(link.href), 'block py-3')}>{link.label}</Link>)}
    </nav>}
  </header>;
}
