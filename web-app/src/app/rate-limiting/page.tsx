import { ApiGuidePage } from '@/components/docs/api-guide-page';

export default function RateLimitingPage() {
  return <ApiGuidePage
    path="docs/api/rate-limiting/README.md"
    title="Rate limiting"
    eyebrow="Traffic controls"
    description="Review the default quotas, optional server-enabled request overrides, response headers, and deployment behavior."
  />;
}
