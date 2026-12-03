import { CopyTextButton } from '@/components/docs/copy-code-buttons';
import { LiveApiExplorer } from '@/components/api-explorer/live-api-explorer';
import { PageHeading } from '@/components/site/page-heading';

const healthCommand = "curl --get 'http://localhost:8000/health'";

export default function HealthPage() {
  return <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:py-14">
    <PageHeading eyebrow="Service status" title="Health endpoint" description="Use the public health endpoint for a lightweight availability check before sending API requests." />
    <div className="grid gap-5"><LiveApiExplorer category="health" /><section className="relative min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6"><h2 className="text-lg font-semibold">cURL example</h2><p className="mt-2 text-sm text-muted-foreground">You can also call the health endpoint directly.</p><div className="relative mt-4"><CopyTextButton text={healthCommand} /><pre className="max-w-full overflow-auto rounded-xl bg-zinc-950 p-4 pt-12 text-sm text-zinc-100"><code>{healthCommand}</code></pre></div></section></div>
  </div>;
}
