import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateApplications1764600000000 implements MigrationInterface {
  name = 'CreateApplications1764600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE SCHEMA IF NOT EXISTS apps');
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS citext');
    await queryRunner.query(`CREATE TABLE apps.applications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug citext NOT NULL UNIQUE, name text NOT NULL, client_type text NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query(`CREATE TABLE apps.application_credentials (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES apps.applications(id) ON DELETE CASCADE, secret_hash char(64) NOT NULL, expires_at timestamptz, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`);
    await queryRunner.query('CREATE INDEX ix_apps_credentials_application ON apps.application_credentials(application_id)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS apps.application_credentials');
    await queryRunner.query('DROP TABLE IF EXISTS apps.applications');
    await queryRunner.query('DROP SCHEMA IF EXISTS apps');
  }
}
