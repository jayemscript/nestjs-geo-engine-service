import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RoutingModule } from '../routing/routing.module';
import { GeoapifyRoutePlannerProvider } from '../../providers/geoapify/geoapify-route-planner.provider';
import { RoutePlannerController } from './controllers/route-planner.controller';
import { RoutePlannerCachePolicyEntity, RoutePlannerResultEntity } from './entities';
import { RoutePlannerExecutionService } from './services/route-planner-execution.service';
import { RoutePlannerResultStoreService } from './services/route-planner-result-store.service';

@Module({
  imports: [
    ConfigModule,
    RoutingModule,
    TypeOrmModule.forFeature([RoutePlannerCachePolicyEntity, RoutePlannerResultEntity]),
  ],
  controllers: [RoutePlannerController],
  providers: [
    GeoapifyRoutePlannerProvider,
    RoutePlannerExecutionService,
    RoutePlannerResultStoreService,
  ],
  exports: [RoutePlannerExecutionService],
})
export class RoutePlannerModule {}

