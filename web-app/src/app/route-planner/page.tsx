import { ApiGuidePage } from '@/components/docs/api-guide-page';
import { RouteSimulationDemo } from '@/components/docs/route-simulation-demo';

export default function RoutePlannerApiPage() {
  return <ApiGuidePage
    path="docs/api/route-planner/README.md"
    title="Route Planner API"
    eyebrow="Agent assignment and scheduling"
    description="Optimize generic jobs and pickup-and-delivery shipments for one or more agents."
    cacheKey="route-planner-provider-header-v1"
    beforeGuide={<RouteSimulationDemo mode="planner" />}
  />;
}

