import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { DatabaseModule } from './infrastructure/database';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { AddressModule } from './modules/address';
import { AddressCountry, AddressAreaType, AddressArea, AddressAreaExternalCode } from './modules/address/entities';
import { Application, ApplicationCredential } from './modules/applications/entities';
import { ApplicationsModule } from './modules/applications';
import { HealthModule } from './modules/health';
import { GeocodingModule } from './modules/geocoding';
import { MapsModule } from './modules/maps';
import { DistanceModule } from './modules/distance';
import { GeofencingModule } from './modules/geofencing';
import { RoutingModule } from './modules/routing';
import { RouteMatrixModule } from './modules/route-matrix';
import { RoutePlannerModule } from './modules/route-planner';
import { ProviderAttempt, ProviderBudgetWindow, RoutingCachePolicyEntity, RoutingResultEntity } from './modules/routing/entities';
import { RouteMatrixCachePolicyEntity, RouteMatrixResultEntity } from './modules/route-matrix/entities';
import { RoutePlannerCachePolicyEntity, RoutePlannerResultEntity } from './modules/route-planner/entities';

const ENTITIES = [AddressCountry, AddressAreaType, AddressArea, AddressAreaExternalCode, Application, ApplicationCredential, ProviderAttempt, ProviderBudgetWindow, RoutingCachePolicyEntity, RoutingResultEntity, RouteMatrixCachePolicyEntity, RouteMatrixResultEntity, RoutePlannerCachePolicyEntity, RoutePlannerResultEntity];

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres' as const,
        host: config.getOrThrow<string>('DB_HOST'),
        port: config.get<number>('DB_PORT', 5432),
        username: config.getOrThrow<string>('DB_USER'),
        password: config.getOrThrow<string>('DB_PASS'),
        database: config.getOrThrow<string>('DB_NAME'),
        schema: 'public',
        ssl:
          config.get<string>('DB_SSL') === 'true'
            ? { rejectUnauthorized: false }
            : false,
        synchronize: false,
        migrationsRun: false,
        migrationsTableName: 'migrations',
        migrationsTransactionMode: 'each' as const,
        entities: ENTITIES,
        migrations: ['dist/migrations/*.js'],
      }),
    }),
    DatabaseModule,
    AddressModule,
    ApplicationsModule,
    HealthModule,
    GeocodingModule,
    MapsModule,
    DistanceModule,
    GeofencingModule,
    RoutingModule,
    RouteMatrixModule,
    RoutePlannerModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}
