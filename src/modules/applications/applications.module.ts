import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApplicationAuthGuard } from '../../guards/application-auth.guard';
import { Application, ApplicationCredential } from './entities';
import { ApplicationService } from './services/application.service';
import { RateLimitGuard, RateLimiterModule } from '../rate-limiter';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

@Module({
  imports: [
    TypeOrmModule.forFeature([Application, ApplicationCredential]),
    RateLimiterModule,
    ThrottlerModule.forRoot([
      {
        name: 'preauth',
        ttl: 60_000,
        limit: 1_200,
        generateKey: (_context, tracker) => `preauth:${tracker}`,
      },
    ]),
  ],
  providers: [
    ApplicationService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: ApplicationAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [ApplicationService],
})
export class ApplicationsModule {}
