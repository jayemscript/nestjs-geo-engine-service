import { ApiGuidePage } from '@/components/docs/api-guide-page';
import { PhilippineAddressSetup } from '@/components/docs/philippine-address-setup';

export default function AddressApiPage() {
  return <ApiGuidePage path="docs/api/address/README.md" title="Address API" eyebrow="Administrative areas" description="Browse the country and administrative-area catalog for pickers, dropdowns, and structured address forms." liveCategory="address" beforeGuide={<PhilippineAddressSetup />} cacheKey="address-seed-origin-guide-v2" />;
}
