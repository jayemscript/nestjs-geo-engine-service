import { ApiGuidePage } from '@/components/docs/api-guide-page';
import { RouteSimulationDemo } from '@/components/docs/route-simulation-demo';

export default function RouteMatrixApiPage() {
  return <ApiGuidePage
    path="docs/api/route-matrix/README.md"
    title="Route Matrix API"
    eyebrow="Road distance and travel time"
    description="Compare ordered coordinate sets with a generic API that any registered project can use."
    beforeGuide={<RouteSimulationDemo mode="matrix" />}
  />;
}
