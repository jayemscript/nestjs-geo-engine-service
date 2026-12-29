import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRoutePlanner1765000000000 implements MigrationInterface {
  name = 'CreateRoutePlanner1765000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SCHEMA IF NOT EXISTS "routing-planner"');
    await queryRunner.query(`
      CREATE TABLE "routing-planner".cache_policies (
        application_id uuid PRIMARY KEY REFERENCES apps.applications(id) ON DELETE CASCADE,
        policy_generation integer NOT NULL CHECK (policy_generation > 0),
        application_generation integer NOT NULL DEFAULT 0 CHECK (application_generation >= 0),
        fingerprint_secret char(64) NOT NULL CHECK (fingerprint_secret ~ '^[0-9a-f]{64}$'),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "routing-planner".results (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id uuid NOT NULL REFERENCES apps.applications(id) ON DELETE CASCADE,
        provider_id varchar(80) NOT NULL,
        provider_partition_id varchar(240) NOT NULL,
        contract_version integer NOT NULL CHECK (contract_version > 0),
        policy_generation integer NOT NULL CHECK (policy_generation > 0),
        application_generation integer NOT NULL DEFAULT 0 CHECK (application_generation >= 0),
        request_fingerprint char(64) NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
        payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
        metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
        computation_sequence bigint NOT NULL CHECK (computation_sequence >= 0),
        computed_at timestamptz NOT NULL,
        fresh_until timestamptz NOT NULL,
        delete_after timestamptz NOT NULL,
        CONSTRAINT ck_route_planner_result_timestamps
          CHECK (computed_at <= fresh_until AND fresh_until <= delete_after),
        CONSTRAINT uq_route_planner_result_identity UNIQUE (
          application_id, provider_partition_id, contract_version,
          policy_generation, application_generation, request_fingerprint
        )
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_route_planner_result_expiry ON "routing-planner".results (delete_after, id)',
    );

    await queryRunner.query(
      'ALTER TABLE routing.provider_budget_windows DROP CONSTRAINT IF EXISTS provider_budget_windows_operation_check',
    );
    await queryRunner.query(
      'ALTER TABLE routing.provider_budget_windows DROP CONSTRAINT IF EXISTS ck_provider_budget_window_operation',
    );
    await queryRunner.query(`
      ALTER TABLE routing.provider_budget_windows
        ADD CONSTRAINT ck_provider_budget_window_operation
        CHECK (operation IN ('routing', 'route-matrix', 'route-planner', 'provider-shared'))
    `);
    await queryRunner.query(
      'ALTER TABLE routing.provider_attempts DROP CONSTRAINT IF EXISTS provider_attempts_operation_check',
    );
    await queryRunner.query(
      'ALTER TABLE routing.provider_attempts DROP CONSTRAINT IF EXISTS ck_provider_attempt_operation',
    );
    await queryRunner.query(`
      ALTER TABLE routing.provider_attempts
        ADD CONSTRAINT ck_provider_attempt_operation
        CHECK (operation IN ('routing', 'route-matrix', 'route-planner'))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "routing-planner".ix_route_planner_result_expiry',
    );
    await queryRunner.query('DROP TABLE IF EXISTS "routing-planner".results');
    await queryRunner.query('DROP TABLE IF EXISTS "routing-planner".cache_policies');
    await queryRunner.query('DROP SCHEMA IF EXISTS "routing-planner"');

    await queryRunner.query(
      'ALTER TABLE routing.provider_budget_windows DROP CONSTRAINT IF EXISTS ck_provider_budget_window_operation',
    );
    await queryRunner.query(
      'ALTER TABLE routing.provider_attempts DROP CONSTRAINT IF EXISTS ck_provider_attempt_operation',
    );
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows AS routing_window
         SET reserved_credits = routing_window.reserved_credits + planner_window.reserved_credits,
             accounted_credits = routing_window.accounted_credits + planner_window.accounted_credits
        FROM routing.provider_budget_windows AS planner_window
       WHERE routing_window.application_id IS NOT NULL
         AND planner_window.application_id = routing_window.application_id
         AND planner_window.billing_scope_id = routing_window.billing_scope_id
         AND planner_window.window_start = routing_window.window_start
         AND routing_window.operation = 'routing'
         AND planner_window.operation = 'route-planner'
    `);
    await queryRunner.query(`
      UPDATE routing.provider_attempts AS attempt
         SET application_budget_window_id = routing_window.id,
             operation = 'routing'
        FROM routing.provider_budget_windows AS planner_window
        JOIN routing.provider_budget_windows AS routing_window
          ON routing_window.application_id = planner_window.application_id
         AND routing_window.billing_scope_id = planner_window.billing_scope_id
         AND routing_window.window_start = planner_window.window_start
         AND routing_window.operation = 'routing'
       WHERE planner_window.operation = 'route-planner'
         AND attempt.application_budget_window_id = planner_window.id
    `);
    await queryRunner.query(`
      DELETE FROM routing.provider_budget_windows AS planner_window
       WHERE planner_window.application_id IS NOT NULL
         AND planner_window.operation = 'route-planner'
         AND EXISTS (
           SELECT 1
             FROM routing.provider_budget_windows AS routing_window
            WHERE routing_window.application_id = planner_window.application_id
              AND routing_window.billing_scope_id = planner_window.billing_scope_id
              AND routing_window.window_start = planner_window.window_start
              AND routing_window.operation = 'routing'
         )
    `);
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows
         SET operation = 'routing'
       WHERE application_id IS NOT NULL AND operation = 'route-planner'
    `);
    await queryRunner.query(`
      UPDATE routing.provider_attempts
         SET operation = 'routing'
       WHERE operation = 'route-planner'
    `);
    await queryRunner.query(`
      ALTER TABLE routing.provider_budget_windows
        ADD CONSTRAINT ck_provider_budget_window_operation
        CHECK (operation IN ('routing', 'route-matrix', 'provider-shared'))
    `);
    await queryRunner.query(`
      ALTER TABLE routing.provider_attempts
        ADD CONSTRAINT ck_provider_attempt_operation
        CHECK (operation IN ('routing', 'route-matrix'))
    `);
  }
}

