import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CalculateRouteDto } from './calculate-route.dto';

describe('CalculateRouteDto', () => {
  it('validates nested coordinates and supported route options', async () => {
    const body = plainToInstance(CalculateRouteDto, {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.546, longitude: 121.039 },
      ],
      mode: 'drive',
      includeSteps: true,
      language: 'en',
      cacheMode: 'no-store',
    });

    await expect(validate(body)).resolves.toHaveLength(0);
  });

  it('rejects nested coordinates outside WGS 84 ranges and null options', async () => {
    const body = plainToInstance(CalculateRouteDto, {
      waypoints: [
        { latitude: 91, longitude: 121.024 },
        { latitude: 14.546, longitude: 181 },
      ],
      mode: 'drive',
      includeSteps: null,
    });

    const errors = await validate(body);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'waypoints', children: expect.any(Array) }),
        expect.objectContaining({ property: 'includeSteps' }),
      ]),
    );
  });

  it('requires a supported language to be requested with route steps', async () => {
    const body = plainToInstance(CalculateRouteDto, {
      waypoints: [
        { latitude: 14.536, longitude: 121.024 },
        { latitude: 14.546, longitude: 121.039 },
      ],
      mode: 'drive',
      language: 'en',
    });

    const errors = await validate(body);
    expect(errors.map((error) => error.property)).toContain('language');
  });
});
