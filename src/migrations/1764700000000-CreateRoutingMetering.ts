import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRoutingMetering1764700000000 implements MigrationInterface {
  name = 'CreateRoutingMetering1764700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SCHEMA IF NOT EXISTS routing');
    await queryRunner.query(`
      CREATE TABLE routing.provider_budget_windows (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        billing_scope_id varchar(160) NOT NULL,
        application_id uuid REFERENCES apps.applications(id) ON DELETE CASCADE,
        operation varchar(32) NOT NULL DEFAULT 'routing' CHECK (operation = 'routing'),
        window_start timestamptz NOT NULL,
        window_end timestamptz NOT NULL,
        reserved_credits integer NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
        accounted_credits integer NOT NULL DEFAULT 0 CHECK (accounted_credits >= 0),
        CONSTRAINT ck_provider_budget_window_order CHECK (window_end > window_start)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_provider_budget_scope_window
      ON routing.provider_budget_windows (billing_scope_id, operation, window_start)
      WHERE application_id IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_provider_budget_app_scope_window
      ON routing.provider_budget_windows (billing_scope_id, application_id, operation, window_start)
      WHERE application_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE routing.provider_attempts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sequence bigserial NOT NULL UNIQUE,
        budget_window_id uuid NOT NULL REFERENCES routing.provider_budget_windows(id),
        application_budget_window_id uuid REFERENCES routing.provider_budget_windows(id) ON DELETE SET NULL,
        application_id uuid REFERENCES apps.applications(id) ON DELETE SET NULL,
        operation varchar(32) NOT NULL CHECK (operation = 'routing'),
        admitted_credits integer NOT NULL CHECK (admitted_credits > 0),
        accounted_credits integer,
        status varchar(24) NOT NULL DEFAULT 'reserved'
          CHECK (status IN ('reserved', 'sent', 'settled', 'possibly_billed', 'released')),
        started_at timestamptz NOT NULL DEFAULT now(),
        sent_at timestamptz,
        finished_at timestamptz,
        CONSTRAINT ck_provider_attempt_accounted_credits
          CHECK (accounted_credits IS NULL OR accounted_credits >= 0)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX ix_provider_attempts_unsettled ON routing.provider_attempts (status, started_at) WHERE status IN (\'reserved\', \'sent\')',
    );
    await queryRunner.query(
      'CREATE INDEX ix_provider_attempts_application ON routing.provider_attempts (application_id, started_at)',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS routing.ix_provider_attempts_application');
    await queryRunner.query('DROP INDEX IF EXISTS routing.ix_provider_attempts_unsettled');
    await queryRunner.query('DROP TABLE IF EXISTS routing.provider_attempts');
    await queryRunner.query('DROP INDEX IF EXISTS routing.uq_provider_budget_app_scope_window');
    await queryRunner.query('DROP INDEX IF EXISTS routing.uq_provider_budget_scope_window');
    await queryRunner.query('DROP TABLE IF EXISTS routing.provider_budget_windows');
    await queryRunner.query('DROP SCHEMA IF EXISTS routing');
  }
}
