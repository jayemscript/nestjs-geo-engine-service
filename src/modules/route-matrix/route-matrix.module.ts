import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RoutingModule } from '../routing/routing.module';
import { GeoapifyMatrixProvider } from '../../providers/geoapify/geoapify-matrix.provider';
import { RouteMatrixController } from './controllers/route-matrix.controller';
import { RouteMatrixCachePolicyEntity, RouteMatrixResultEntity } from './entities';
import { RouteMatrixExecutionService } from './services/route-matrix-execution.service';
import { RouteMatrixResultStoreService } from './services/route-matrix-result-store.service';

@Module({
  imports: [
    ConfigModule,
    RoutingModule,
    TypeOrmModule.forFeature([RouteMatrixCachePolicyEntity, RouteMatrixResultEntity]),
  ],
  controllers: [RouteMatrixController],
  providers: [
    GeoapifyMatrixProvider,
    RouteMatrixExecutionService,
    RouteMatrixResultStoreService,
  ],
  exports: [RouteMatrixExecutionService],
})
export class RouteMatrixModule {}
