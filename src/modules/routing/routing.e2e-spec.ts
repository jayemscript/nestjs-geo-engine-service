import {
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { ApplicationAuthGuard } from '../../guards/application-auth.guard';
import { RateLimitGuard } from '../rate-limiter/rate-limit.guard';
import { RateLimitService } from '../rate-limiter/rate-limit.service';
import { RoutingController } from './controllers/routing.controller';
import { RoutingExecutionService } from './services/routing-execution.service';

describe('RoutingController (e2e)', () => {
  let app: INestApplication;
  const calculate = jest.fn();
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const applications = {
    findOne: jest.fn().mockResolvedValue({ id: 'app-uuid' }),
  };
  const credentials = { findOne: jest.fn() };
  const config = {
    get: jest.fn((key: string, fallback?: string) =>
      key === 'API_KEY' ? 'routing-test-main-key' : fallback,
    ),
  } as unknown as ConfigService;
  const authentication = new ApplicationAuthGuard(
    applications as never,
    credentials as never,
    config,
    new Reflector(),
  );
  const rateLimit = new RateLimitGuard(new Reflector(), config, new RateLimitService());

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RoutingController],
      providers: [
        { provide: RoutingExecutionService, useValue: { calculate } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use('/routing/calculate', (_request, response, next) => {
      response.setHeader('Cache-Control', 'no-store');
      next();
    });
    app.useGlobalGuards(authentication, rateLimit);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  beforeEach(() => {
    calculate.mockReset();
    applications.findOne.mockClear();
    credentials.findOne.mockClear();
    applications.findOne.mockResolvedValue({ id: 'app-uuid' });
  });

  afterAll(async () => {
    await app.close();
    errorLog.mockRestore();
  });

  it('returns a no-store route response for the authenticated application', async () => {
    const responseBody = {
      data: { distanceMeters: 200, durationSeconds: 30, legs: [] },
      meta: { provider: 'geoapify', freshUntil: null },
    };
    calculate.mockResolvedValue(responseBody);

    const response = await request(app.getHttpServer())
      .post('/routing/calculate')
      .set('x-app-id', 'postman')
      .set('x-api-key', 'routing-test-main-key')
      .set('x-provider-key', 'geoapify')
      .send({
        waypoints: [
          { latitude: 14.536, longitude: 121.024 },
          { latitude: 14.54, longitude: 121.03 },
        ],
        mode: 'drive',
        cacheMode: 'no-store',
      })
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-ratelimit-limit']).toBe('30');
    expect(response.headers['x-ratelimit-remaining']).toBe('29');
    expect(response.body).toEqual(responseBody);
    expect(calculate).toHaveBeenCalledWith(
      'app-uuid',
      expect.objectContaining({ mode: 'drive', cacheMode: 'no-store' }),
      'geoapify',
    );
  });

  it('returns the shared error envelope for invalid nested coordinates', async () => {
    await request(app.getHttpServer())
      .post('/routing/calculate')
      .set('x-app-id', 'postman')
      .set('x-api-key', 'routing-test-main-key')
      .send({
        waypoints: [
          { latitude: 91, longitude: 121.024 },
          { latitude: 14.54, longitude: 121.03 },
        ],
        mode: 'drive',
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body).toEqual(
          expect.objectContaining({ statusCode: 400, timestamp: expect.any(String) }),
        );
      });

    expect(calculate).not.toHaveBeenCalled();
  });

  it('rejects missing application credentials before route calculation', async () => {
    await request(app.getHttpServer())
      .post('/routing/calculate')
      .send({})
      .expect(401);

    expect(calculate).not.toHaveBeenCalled();
    expect(applications.findOne).not.toHaveBeenCalled();
  });
});
