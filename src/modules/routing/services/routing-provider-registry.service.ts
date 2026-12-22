import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { RoutingProvider, RoutingProviderRequest } from '../routing.types';

export const ROUTING_PROVIDERS = Symbol('ROUTING_PROVIDERS');

@Injectable()
export class RoutingProviderRegistry {
  private readonly providers: Map<string, RoutingProvider>;

  constructor(providers: RoutingProvider[]) {
    this.providers = new Map(providers.map((provider) => [provider.name, provider]));
  }

  select(requestedName?: string): RoutingProvider {
    const name = requestedName?.trim().toLowerCase() || 'geoapify';
    if (!['geoapify', 'google-maps', 'google-map', 'here', 'mapbox', 'osrm', 'valhalla', 'self-hosted'].includes(name)) {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested routing provider is not recognized.',
      });
    }
    const provider = this.providers.get(name);
    if (!provider) {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_FEATURE_UNAVAILABLE',
        message: 'The requested routing provider is not enabled for this operation.',
      });
    }
    return provider;
  }

  assertCapabilities(
    provider: RoutingProvider,
    request: RoutingProviderRequest,
  ): void {
    const capabilities = provider.capabilities;
    const trafficModels =
      capabilities.trafficModelsByMode?.[request.mode] ?? capabilities.trafficModels;
    const avoidOptions = capabilities.avoidByMode[request.mode] ?? [];
    if (
      !capabilities.modes.includes(request.mode) ||
      !trafficModels.includes(request.trafficModel) ||
      request.waypoints.length > capabilities.maximumWaypoints ||
      (request.includeSteps && !capabilities.supportsSteps) ||
      request.avoid.some((option) => !avoidOptions.includes(option))
    ) {
      throw new UnprocessableEntityException({
        code: 'PROVIDER_FEATURE_UNAVAILABLE',
        message: 'The selected routing provider does not support these route options.',
      });
    }
  }

  list(): RoutingProvider[] {
    return [...this.providers.values()];
  }
}
