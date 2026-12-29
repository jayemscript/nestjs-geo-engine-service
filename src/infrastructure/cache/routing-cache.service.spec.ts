import { ConfigService } from '@nestjs/config';
import { RoutingCacheService } from './routing-cache.service';

describe('RoutingCacheService', () => {
  it('fails closed for matrix provider admission when shared Redis is unavailable', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const cache = new RoutingCacheService(config);

    await expect(
      cache.acquireDistributedAdmission(
        'geoapify-default',
        'application-id',
        'route-matrix',
        'attempt-id',
        5,
        10,
        15_000,
        2,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_ADMISSION_UNAVAILABLE' }),
    });
  });

  it('shares provider request and in-flight limits across Routing and Matrix', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const cache = new RoutingCacheService(config);

    await expect(cache.acquireAdmission(
      'geoapify-default', 'application-id', 'routing', 'routing-attempt', 1, 10, 15_000, 2,
    )).resolves.toBe(true);
    await expect(cache.acquireAdmission(
      'geoapify-default', 'application-id', 'route-matrix', 'matrix-attempt', 1, 10, 15_000, 2,
    )).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PROVIDER_RATE_LIMITED' }),
    });
  });
});
