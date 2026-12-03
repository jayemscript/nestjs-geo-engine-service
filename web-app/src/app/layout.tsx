import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteNavbar } from "@/components/site/site-navbar";
import { FaGithub } from 'react-icons/fa';
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Geo Engine API Reference",
  description: "Address and geocoding API guides with a reusable address picker demo.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SiteNavbar />
        <main className="min-w-0 flex-1">{children}</main>
        <footer className="border-t bg-card/50">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <span>Geo Engine API reference</span>
            <span className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4"><span>Address API · Geocoding API · Reusable React examples</span><a href="https://github.com/jayemscript/nestjs-geo-engine-service" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-medium text-foreground underline-offset-4 hover:underline"><FaGithub className="size-4" aria-hidden="true" />View source on GitHub</a></span>
          </div>
        </footer>
      </body>
    </html>
  );
}
