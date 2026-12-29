import { DataSource } from 'typeorm';
import { config } from 'dotenv';
import { AddressCountry, AddressAreaType, AddressArea, AddressAreaExternalCode } from '../../modules/address/entities';
import { Application, ApplicationCredential } from '../../modules/applications/entities';
import { ProviderAttempt, ProviderBudgetWindow, RoutingCachePolicyEntity, RoutingResultEntity } from '../../modules/routing/entities';
import { RouteMatrixCachePolicyEntity, RouteMatrixResultEntity } from '../../modules/route-matrix/entities';
import { RoutePlannerCachePolicyEntity, RoutePlannerResultEntity } from '../../modules/route-planner/entities';

config();

const ENTITIES = [AddressCountry, AddressAreaType, AddressArea, AddressAreaExternalCode, Application, ApplicationCredential, ProviderAttempt, ProviderBudgetWindow, RoutingCachePolicyEntity, RoutingResultEntity, RouteMatrixCachePolicyEntity, RouteMatrixResultEntity, RoutePlannerCachePolicyEntity, RoutePlannerResultEntity];

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  schema: 'public',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  entities: ENTITIES,
  migrations: ['src/migrations/*.ts'],
  migrationsTableName: 'migrations',
  synchronize: false,
  migrationsRun: false,
  migrationsTransactionMode: 'each',
});
