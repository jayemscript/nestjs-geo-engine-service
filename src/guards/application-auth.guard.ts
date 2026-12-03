import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Repository } from 'typeorm';
import { Reflector } from '@nestjs/core';
import { Application, ApplicationCredential } from '../modules/applications/entities';
import { IS_PUBLIC_ROUTE } from './public.decorator';

const CREDENTIAL_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(.+)$/i;
const CREDENTIAL_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\./i;

@Injectable()
export class ApplicationAuthGuard implements CanActivate {
  constructor(
    @InjectRepository(Application) private readonly applications: Repository<Application>,
    @InjectRepository(ApplicationCredential) private readonly credentials: Repository<ApplicationCredential>,
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      geoEngineApplicationId?: string;
    }>();
    const appId = request.headers['x-app-id'];
    const apiKey = request.headers['x-api-key'];
    if (typeof appId !== 'string' || typeof apiKey !== 'string') return this.reject();

    const application = await this.applications.findOne({ where: { slug: appId.toLowerCase(), status: 'active' } });
    if (!application) return this.reject();

    const match = CREDENTIAL_KEY.exec(apiKey);
    if (match) {
      const credential = await this.credentials.findOne({ where: { id: match[1], applicationId: application.id } });
      if (!credential || credential.revokedAt || (credential.expiresAt && credential.expiresAt.getTime() <= Date.now())) return this.reject();
      const suppliedHash = Buffer.from(createHash('sha256').update(match[2]).digest('hex'));
      const storedHash = Buffer.from(credential.secretHash);
      if (suppliedHash.length !== storedHash.length || !timingSafeEqual(suppliedHash, storedHash)) return this.reject();
      request.geoEngineApplicationId = application.id;
      return true;
    }

    const mainKey = this.config.get<string>('API_KEY');
    if (mainKey && apiKey && !CREDENTIAL_PREFIX.test(apiKey)) {
      const supplied = Buffer.from(createHash('sha256').update(apiKey).digest());
      const expected = Buffer.from(createHash('sha256').update(mainKey).digest());
      if (timingSafeEqual(supplied, expected)) {
        request.geoEngineApplicationId = application.id;
        return true;
      }
    }
    return this.reject();
  }

  private reject(): never { throw new UnauthorizedException('Invalid application credentials'); }
}
