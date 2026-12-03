import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  RATE_LIMIT_POLICY,
  RateLimitPolicy,
} from './rate-limit-policy.decorator';
import { RateLimitService } from './rate-limit.service';

type RateLimitedRequest = Request & { geoEngineApplicationId?: string };

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly limits: RateLimitService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.getAllAndOverride<RateLimitPolicy>(
      RATE_LIMIT_POLICY,
      [context.getHandler(), context.getClass()],
    );
    if (!policy) return true;

    const request = context.switchToHttp().getRequest<RateLimitedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const allowOverrides = this.config.get<string>('RATE_LIMITER', 'false') === 'true';
    const { limit, windowSeconds } = this.resolveQuota(request, policy, allowOverrides);
    const identity = request.geoEngineApplicationId ?? request.ip ?? 'unknown-client';
    const result = this.limits.consume(
      `${policy.scope}:${identity}`,
      limit,
      windowSeconds,
      policy.ceilingPerMinute,
    );

    response.setHeader('X-RateLimit-Limit', String(result.limit));
    response.setHeader('X-RateLimit-Remaining', String(result.remaining));
    response.setHeader('X-RateLimit-Window', String(result.windowSeconds));
    response.setHeader('X-RateLimit-Reset', String(result.resetAt));
    if (!result.allowed) {
      response.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new HttpException(
        {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `Request limit reached. Try again in ${result.retryAfterSeconds} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private resolveQuota(
    request: RateLimitedRequest,
    policy: RateLimitPolicy,
    allowOverrides: boolean,
  ): { limit: number; windowSeconds: number } {
    if (!allowOverrides) {
      return {
        limit: policy.limit,
        windowSeconds: policy.windowSeconds ?? 60,
      };
    }

    const rawLimit = request.headers['rate-limit'];
    const rawWindow = request.headers['rate-time'];
    const limit = this.parseOptionalInteger(rawLimit, 'rate-limit');
    const windowSeconds = this.parseOptionalInteger(rawWindow, 'rate-time');
    const resolvedLimit = limit ?? policy.limit;
    const resolvedWindow = windowSeconds ?? policy.windowSeconds ?? 60;

    if (resolvedLimit > policy.ceilingPerMinute) {
      throw new BadRequestException({
        code: 'RATE_LIMIT_OVERRIDE_EXCEEDS_CEILING',
        message: `rate-limit cannot exceed ${policy.ceilingPerMinute} requests for this API operation.`,
      });
    }
    if (resolvedWindow > 300) {
      throw new BadRequestException({
        code: 'RATE_LIMIT_WINDOW_INVALID',
        message: 'rate-time must be between 1 and 300 seconds.',
      });
    }
    return { limit: resolvedLimit, windowSeconds: resolvedWindow };
  }

  private parseOptionalInteger(
    value: string | string[] | undefined,
    headerName: string,
  ): number | undefined {
    if (value === undefined) return undefined;
    if (Array.isArray(value) || !/^\d+$/.test(value)) {
      throw new BadRequestException({
        code: 'RATE_LIMIT_OVERRIDE_INVALID',
        message: `${headerName} must be a positive whole number.`,
      });
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new BadRequestException({
        code: 'RATE_LIMIT_OVERRIDE_INVALID',
        message: `${headerName} must be a positive whole number.`,
      });
    }
    return parsed;
  }
}
