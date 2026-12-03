import { ApiGuidePage } from '@/components/docs/api-guide-page';
import { DistanceCalculator } from '@/components/docs/distance-calculator';

export default function DistanceApiPage() {
  return <ApiGuidePage
    path="docs/api/distance/README.md"
    title="Distance API"
    eyebrow="Coordinate calculations"
    description="Measure straight-line distances, shortlist nearby coordinates, and calculate bearings, destinations, and midpoints. Authenticated with your Geo Engine app credentials."
    beforeGuide={<DistanceCalculator />}
    cacheKey="distance-multiline-curl-v2"
  />;
}
