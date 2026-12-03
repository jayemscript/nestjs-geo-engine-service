import { ApiGuidePage } from '@/components/docs/api-guide-page';
import { GeofencingDemo } from '@/components/docs/geofencing-demo';

export default function GeofencingApiPage() {
  return <ApiGuidePage
    path="docs/api/geofencing/README.md"
    title="Geofencing API"
    eyebrow="Point in area checks"
    description="Check coordinates against bounding boxes, polygons, and service zones with your Geo Engine app credentials."
    beforeGuide={<GeofencingDemo />}
    cacheKey="geofencing-live-demo-v1"
  />;
}
