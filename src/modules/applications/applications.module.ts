import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApplicationAuthGuard } from '../../guards/application-auth.guard';
import { Application, ApplicationCredential } from './entities';
import { ApplicationService } from './services/application.service';

@Module({
  imports: [TypeOrmModule.forFeature([Application, ApplicationCredential])],
  providers: [ApplicationService, { provide: APP_GUARD, useClass: ApplicationAuthGuard }],
  exports: [ApplicationService],
})
export class ApplicationsModule {}
