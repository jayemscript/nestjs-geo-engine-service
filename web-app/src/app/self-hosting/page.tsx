import { ApiGuidePage } from '@/components/docs/api-guide-page';

export default function SelfHostingPage() {
  return (
    <ApiGuidePage
      path="web-app/docs/self-hosting.md"
      title="Self-host OSM geocoding"
      eyebrow="Bring your own OSM extract"
      description="Enable PostGIS, import a country or larger OpenStreetMap extract, and use local data as the default geocoding provider."
    />
  );
}
