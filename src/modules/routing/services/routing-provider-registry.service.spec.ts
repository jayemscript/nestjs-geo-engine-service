import { UnprocessableEntityException } from '@nestjs/common';
import { GeoapifyRoutingProvider } from '../../../providers/geoapify/geoapify-routing.provider';
import type { RoutingProviderRequest } from '../routing.types';
import { RoutingProviderRegistry } from './routing-provider-registry.service';

describe('RoutingProviderRegistry', () => {
  const provider = new GeoapifyRoutingProvider();
  const registry = new RoutingProviderRegistry([provider]);
  const request: RoutingProviderRequest = {
    waypoints: [
      { latitude: 14.536, longitude: 121.024 },
      { latitude: 14.54, longitude: 121.03 },
    ],
    mode: 'drive',
    trafficModel: 'freeFlow',
    avoid: [],
    includeSteps: false,
  };

  it('accepts declared capabilities and rejects unsupported combinations', () => {
    expect(() => registry.assertCapabilities(provider, request)).not.toThrow();
    expect(() => registry.assertCapabilities(provider, {
      ...request,
      mode: 'walk',
      trafficModel: 'approximated',
    })).toThrow(UnprocessableEntityException);
    expect(() => registry.assertCapabilities(provider, {
      ...request,
      mode: 'bicycle',
      avoid: ['highways'],
    })).toThrow(UnprocessableEntityException);
  });
});
