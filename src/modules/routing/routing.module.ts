import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RoutingCacheService } from '../../infrastructure/cache';
import { GeoapifyRoutingProvider } from '../../providers/geoapify/geoapify-routing.provider';
import { RoutingController } from './controllers/routing.controller';
import {
  ProviderAttempt,
  ProviderBudgetWindow,
  RoutingCachePolicyEntity,
  RoutingResultEntity,
} from './entities';
import {
  ROUTING_PROVIDERS,
  RoutingProviderRegistry,
} from './services/routing-provider-registry.service';
import { ProviderBudgetService } from './services/provider-budget.service';
import { RoutingCircuitBreaker } from './services/routing-circuit-breaker.service';
import { RoutingExecutionService } from './services/routing-execution.service';
import { RoutingResultStoreService } from './services/routing-result-store.service';
import { RouteLanguageRequiresStepsConstraint } from './dto/calculate-route.dto';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([
      ProviderAttempt,
      ProviderBudgetWindow,
      RoutingCachePolicyEntity,
      RoutingResultEntity,
    ]),
  ],
  controllers: [RoutingController],
  providers: [
    GeoapifyRoutingProvider,
    {
      provide: ROUTING_PROVIDERS,
      useFactory: (provider: GeoapifyRoutingProvider) => [provider],
      inject: [GeoapifyRoutingProvider],
    },
    {
      provide: RoutingProviderRegistry,
      useFactory: (providers: GeoapifyRoutingProvider[]) =>
        new RoutingProviderRegistry(providers),
      inject: [ROUTING_PROVIDERS],
    },
    RoutingCacheService,
    ProviderBudgetService,
    RoutingCircuitBreaker,
    RoutingResultStoreService,
    RoutingExecutionService,
    RouteLanguageRequiresStepsConstraint,
  ],
  exports: [
    RoutingExecutionService,
    RoutingCacheService,
    ProviderBudgetService,
    RoutingCircuitBreaker,
  ],
})
export class RoutingModule {}
