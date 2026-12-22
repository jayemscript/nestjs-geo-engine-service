import { ApiGuidePage } from '@/components/docs/api-guide-page';

export default function RoutingApiPage() {
  return <ApiGuidePage
    path="docs/api/routing/README.md"
    title="Routing API"
    eyebrow="Ordered road directions"
    description="Calculate road distance, estimated travel time, and optional navigation steps for ordered coordinates."
    cacheKey="routing-multistop-curl-v1"
  />;
}
