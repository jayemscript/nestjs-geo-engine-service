import { ConfigService } from '@nestjs/config';
import { RoutingCircuitBreaker } from './routing-circuit-breaker.service';

describe('RoutingCircuitBreaker', () => {
  const identity = {
    billingScopeId: 'geoapify-project',
    connectionId: 'geoapify-default',
    operation: 'routing' as const,
  };

  it('uses shared admission storage for circuit probes and outcomes', async () => {
    const cache = {
      acquireProviderCircuit: jest.fn().mockResolvedValue({
        allowed: true,
        retryAfterSeconds: 0,
        probe: true,
      }),
      recordProviderCircuitOutcome: jest.fn().mockResolvedValue(undefined),
    };
    const circuit = new RoutingCircuitBreaker(
      cache as never,
      { get: jest.fn((_key: string, fallback?: string) => fallback) } as unknown as ConfigService,
    );

    await expect(circuit.assertClosed(identity, 'attempt-token')).resolves.toBe(true);
    await circuit.recordFailure(identity, 'attempt-token');
    await circuit.recordSuccess(identity, 'probe-token');

    expect(cache.acquireProviderCircuit).toHaveBeenCalledWith(
      'geoapify-project', 'geoapify-default', 'routing', 'attempt-token', 30_000, 15_000,
    );
    expect(cache.recordProviderCircuitOutcome).toHaveBeenNthCalledWith(
      1, 'geoapify-project', 'geoapify-default', 'routing', 'attempt-token',
      'failure', 5, 30_000, 15_000,
    );
    expect(cache.recordProviderCircuitOutcome).toHaveBeenNthCalledWith(
      2, 'geoapify-project', 'geoapify-default', 'routing', 'probe-token',
      'success', 5, 30_000, 15_000,
    );
  });

  it('returns a retry delay when shared storage reports an open circuit', async () => {
    const cache = {
      acquireProviderCircuit: jest.fn().mockResolvedValue({ allowed: false, retryAfterSeconds: 4 }),
      recordProviderCircuitOutcome: jest.fn(),
    };
    const circuit = new RoutingCircuitBreaker(cache as never, { get: jest.fn() } as never);

    await expect(circuit.assertClosed(identity, 'attempt-token')).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'PROVIDER_CIRCUIT_OPEN',
        retryAfterSeconds: 4,
      }),
    });
  });
});
