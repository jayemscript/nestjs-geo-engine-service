import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRoutingResults1764800000000 implements MigrationInterface {
  name = 'CreateRoutingResults1764800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SCHEMA IF NOT EXISTS routing');
    await queryRunner.query(`
      CREATE TABLE routing.routing_cache_policies (
        application_id uuid PRIMARY KEY REFERENCES apps.applications(id) ON DELETE CASCADE,
        policy_generation integer NOT NULL CHECK (policy_generation > 0),
        application_generation integer NOT NULL DEFAULT 0 CHECK (application_generation >= 0),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE routing.routing_results (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id uuid NOT NULL REFERENCES apps.applications(id) ON DELETE CASCADE,
        operation varchar(32) NOT NULL CHECK (operation = 'routing'),
        provider_id varchar(80) NOT NULL,
        provider_partition_id varchar(240) NOT NULL,
        contract_version integer NOT NULL CHECK (contract_version > 0),
        policy_generation integer NOT NULL CHECK (policy_generation > 0),
        application_generation integer NOT NULL DEFAULT 0 CHECK (application_generation >= 0),
        request_fingerprint char(64) NOT NULL,
        payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
        metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
        computation_sequence bigint NOT NULL DEFAULT 0,
        computed_at timestamptz NOT NULL,
        fresh_until timestamptz NOT NULL,
        delete_after timestamptz NOT NULL,
        CONSTRAINT ck_routing_result_timestamps CHECK (delete_after >= fresh_until),
        CONSTRAINT uq_routing_result_identity UNIQUE (
          application_id, operation, provider_partition_id, contract_version,
          policy_generation, application_generation, request_fingerprint
        )
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_routing_result_expiry ON routing.routing_results (delete_after, id)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS routing.ix_routing_result_expiry');
    await queryRunner.query('DROP TABLE IF EXISTS routing.routing_results');
    await queryRunner.query('DROP TABLE IF EXISTS routing.routing_cache_policies');
  }
}
