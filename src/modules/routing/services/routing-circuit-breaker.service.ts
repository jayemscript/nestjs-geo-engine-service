import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoutingCacheService } from '../../../infrastructure/cache';

export interface RoutingCircuitIdentity {
  billingScopeId: string;
  connectionId: string;
  operation: 'routing' | 'route-matrix' | 'route-planner';
}

@Injectable()
export class RoutingCircuitBreaker {
  constructor(
    private readonly cache: RoutingCacheService,
    private readonly config: ConfigService,
  ) {}

  async assertClosed(identity: RoutingCircuitIdentity, token: string): Promise<boolean> {
    const openMilliseconds = this.integerSetting(
      'ROUTING_CIRCUIT_OPEN_MILLISECONDS',
      30_000,
      1_000,
    );
    const result = await this.cache.acquireProviderCircuit(
      identity.billingScopeId,
      identity.connectionId,
      identity.operation,
      token,
      openMilliseconds,
      15_000,
    );
    if (!result.allowed) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_CIRCUIT_OPEN',
        message: 'This operation is temporarily paused after repeated provider failures.',
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }
    return result.probe;
  }

  async releaseProbe(identity: RoutingCircuitIdentity, token: string): Promise<void> {
    await this.cache.releaseProviderCircuitProbe(
      identity.billingScopeId,
      identity.connectionId,
      identity.operation,
      token,
      this.integerSetting('ROUTING_CIRCUIT_OPEN_MILLISECONDS', 30_000, 1_000),
      15_000,
    );
  }

  recordSuccess(identity: RoutingCircuitIdentity, token: string): Promise<void> {
    return this.record(identity, token, 'success');
  }

  recordFailure(identity: RoutingCircuitIdentity, token: string): Promise<void> {
    return this.record(identity, token, 'failure');
  }

  private record(
    identity: RoutingCircuitIdentity,
    token: string,
    outcome: 'success' | 'failure',
  ): Promise<void> {
    return this.cache.recordProviderCircuitOutcome(
      identity.billingScopeId,
      identity.connectionId,
      identity.operation,
      token,
      outcome,
      this.integerSetting('ROUTING_CIRCUIT_FAILURE_THRESHOLD', 5, 1),
      this.integerSetting('ROUTING_CIRCUIT_OPEN_MILLISECONDS', 30_000, 1_000),
      15_000,
    );
  }

  private integerSetting(name: string, fallback: number, minimum: number): number {
    const value = this.config.get<string>(name);
    if (value === undefined || value.trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : fallback;
  }
}
