import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRouteMatrix1764900000000 implements MigrationInterface {
  name = 'CreateRouteMatrix1764900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SCHEMA IF NOT EXISTS "routing-matrix"');
    await queryRunner.query(`
      CREATE TABLE "routing-matrix".cache_policies (
        application_id uuid PRIMARY KEY REFERENCES apps.applications(id) ON DELETE CASCADE,
        policy_generation integer NOT NULL CHECK (policy_generation > 0),
        application_generation integer NOT NULL DEFAULT 0 CHECK (application_generation >= 0),
        fingerprint_secret char(64) NOT NULL CHECK (fingerprint_secret ~ '^[0-9a-f]{64}$'),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "routing-matrix".results (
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
        CONSTRAINT ck_route_matrix_result_timestamps
          CHECK (computed_at <= fresh_until AND fresh_until <= delete_after),
        CONSTRAINT uq_route_matrix_result_identity UNIQUE (
          application_id, provider_partition_id, contract_version,
          policy_generation, application_generation, request_fingerprint
        )
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_route_matrix_result_expiry ON "routing-matrix".results (delete_after, id)',
    );

    // Existing account-wide routing reservations become the shared provider budget.
    await queryRunner.query(
      'ALTER TABLE routing.provider_budget_windows DROP CONSTRAINT IF EXISTS provider_budget_windows_operation_check',
    );
    await queryRunner.query(`
      ALTER TABLE routing.provider_budget_windows
        ADD CONSTRAINT ck_provider_budget_window_operation
        CHECK (operation IN ('routing', 'route-matrix', 'provider-shared'))
    `);
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows
         SET operation = 'provider-shared'
       WHERE application_id IS NULL AND operation = 'routing'
    `);
    await queryRunner.query(
      'ALTER TABLE routing.provider_attempts DROP CONSTRAINT IF EXISTS provider_attempts_operation_check',
    );
    await queryRunner.query(`
      ALTER TABLE routing.provider_attempts
        ADD CONSTRAINT ck_provider_attempt_operation
        CHECK (operation IN ('routing', 'route-matrix'))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS "routing-matrix".ix_route_matrix_result_expiry');
    await queryRunner.query('DROP TABLE IF EXISTS "routing-matrix".results');
    await queryRunner.query('DROP TABLE IF EXISTS "routing-matrix".cache_policies');
    await queryRunner.query('DROP SCHEMA IF EXISTS "routing-matrix"');
    await queryRunner.query(
      'ALTER TABLE routing.provider_budget_windows DROP CONSTRAINT IF EXISTS ck_provider_budget_window_operation',
    );
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows AS routing_window
         SET reserved_credits = routing_window.reserved_credits + matrix_window.reserved_credits,
             accounted_credits = routing_window.accounted_credits + matrix_window.accounted_credits
        FROM routing.provider_budget_windows AS matrix_window
       WHERE routing_window.application_id IS NOT NULL
         AND matrix_window.application_id = routing_window.application_id
         AND matrix_window.billing_scope_id = routing_window.billing_scope_id
         AND matrix_window.window_start = routing_window.window_start
         AND routing_window.operation = 'routing'
         AND matrix_window.operation = 'route-matrix'
    `);
    await queryRunner.query(`
      UPDATE routing.provider_attempts AS attempt
         SET application_budget_window_id = routing_window.id
        FROM routing.provider_budget_windows AS matrix_window
        JOIN routing.provider_budget_windows AS routing_window
          ON routing_window.application_id = matrix_window.application_id
         AND routing_window.billing_scope_id = matrix_window.billing_scope_id
         AND routing_window.window_start = matrix_window.window_start
         AND routing_window.operation = 'routing'
       WHERE matrix_window.operation = 'route-matrix'
         AND attempt.application_budget_window_id = matrix_window.id
    `);
    await queryRunner.query(`
      DELETE FROM routing.provider_budget_windows AS matrix_window
       WHERE matrix_window.application_id IS NOT NULL
         AND matrix_window.operation = 'route-matrix'
         AND EXISTS (
           SELECT 1
             FROM routing.provider_budget_windows AS routing_window
            WHERE routing_window.application_id = matrix_window.application_id
              AND routing_window.billing_scope_id = matrix_window.billing_scope_id
              AND routing_window.window_start = matrix_window.window_start
              AND routing_window.operation = 'routing'
         )
    `);
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows
         SET operation = 'routing'
       WHERE application_id IS NOT NULL AND operation = 'route-matrix'
    `);
    await queryRunner.query(`
      UPDATE routing.provider_budget_windows
         SET operation = 'routing'
       WHERE application_id IS NULL AND operation = 'provider-shared'
    `);
    await queryRunner.query(`
      ALTER TABLE routing.provider_budget_windows
        ADD CONSTRAINT provider_budget_windows_operation_check CHECK (operation = 'routing')
    `);
    await queryRunner.query(
      'ALTER TABLE routing.provider_attempts DROP CONSTRAINT IF EXISTS ck_provider_attempt_operation',
    );
    await queryRunner.query(`
      UPDATE routing.provider_attempts SET operation = 'routing' WHERE operation = 'route-matrix'
    `);
    await queryRunner.query(`
      ALTER TABLE routing.provider_attempts
        ADD CONSTRAINT provider_attempts_operation_check CHECK (operation = 'routing')
    `);
  }
}
