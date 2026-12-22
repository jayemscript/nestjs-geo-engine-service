import { ConfigService } from '@nestjs/config';
import { RoutingCacheService } from './routing-cache.service';

describe('RoutingCacheService', () => {
  it('fails closed when the shared Redis endpoint is not configured', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const cache = new RoutingCacheService(config);

    await expect(
      cache.get('geo:route:production:1:app:routing:key'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'SHARED_CACHE_UNAVAILABLE' }),
    });
  });
});
