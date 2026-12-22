import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

const logError = jest
  .spyOn(Logger.prototype, 'error')
  .mockImplementation(() => undefined);

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();
  const response = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    setHeader: jest.fn(),
  };
  const request = { method: 'POST', url: '/v1/auth/login' };
  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => logError.mockRestore());

  it('returns a readable message and preserves a client-facing error code', () => {
    const exception = new ConflictException({
      code: 'SESSION_LIMIT_REACHED',
      message:
        'You have reached the maximum number of active sessions for this app. End another session before signing in again.',
    });

    filter.catch(exception, host as never);

    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        error: 'Conflict',
        code: 'SESSION_LIMIT_REACHED',
        message:
          'You have reached the maximum number of active sessions for this app. End another session before signing in again.',
        path: '/v1/auth/login',
      }),
    );
  });

  it('does not expose unexpected internal error details', () => {
    filter.catch(new Error('database password leaked'), host as never);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 500,
        message: 'Something went wrong. Please try again later.',
      }),
    );
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      'database password leaked',
    );
  });

  it('returns a retry header for a temporarily open provider circuit', () => {
    filter.catch(
      new ServiceUnavailableException({
        code: 'PROVIDER_CIRCUIT_OPEN',
        message: 'Routing is temporarily paused after repeated provider failures.',
        retryAfterSeconds: 4,
      }),
      host as never,
    );

    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '4');
  });
});
