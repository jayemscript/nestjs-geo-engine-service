import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAddressCatalog1764500000000 implements MigrationInterface {
  name = 'CreateAddressCatalog1764500000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS address`);
    await queryRunner.query(`CREATE SEQUENCE address.address_area_code_seq`);
    await queryRunner.query(`CREATE TABLE address.address_countries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), country_code varchar(2) NOT NULL UNIQUE, name varchar(100) NOT NULL, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz)`);
    await queryRunner.query(`CREATE TABLE address.address_area_types (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), country_id uuid NOT NULL REFERENCES address.address_countries(id) ON DELETE CASCADE, key varchar(50) NOT NULL, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, UNIQUE(country_id, id), UNIQUE(country_id, key))`);
    await queryRunner.query(`CREATE TABLE address.address_areas (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), country_id uuid NOT NULL REFERENCES address.address_countries(id) ON DELETE CASCADE, area_type_id uuid NOT NULL, parent_id uuid, hierarchy integer NOT NULL CHECK (hierarchy > 0), value varchar(200) NOT NULL, code varchar(32) NOT NULL, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, UNIQUE(country_id, id), UNIQUE(country_id, code), FOREIGN KEY(country_id, area_type_id) REFERENCES address.address_area_types(country_id, id) ON DELETE RESTRICT, FOREIGN KEY(country_id, parent_id) REFERENCES address.address_areas(country_id, id) ON DELETE RESTRICT, CHECK ((hierarchy = 1 AND parent_id IS NULL) OR (hierarchy > 1 AND parent_id IS NOT NULL)))`);
    await queryRunner.query(`CREATE INDEX ix_address_areas_browse ON address.address_areas(country_id, hierarchy, value, code)`);
    await queryRunner.query(`CREATE INDEX ix_address_areas_parent ON address.address_areas(country_id, parent_id)`);
    await queryRunner.query(`CREATE TABLE address.address_area_external_codes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), country_id uuid NOT NULL, area_id uuid NOT NULL, source varchar(150) NOT NULL, scheme varchar(100) NOT NULL, legacy_code varchar(100) NOT NULL, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, UNIQUE(country_id, source, scheme, legacy_code), FOREIGN KEY(country_id, area_id) REFERENCES address.address_areas(country_id, id) ON DELETE CASCADE)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS address.address_area_external_codes`);
    await queryRunner.query(`DROP TABLE IF EXISTS address.address_areas`);
    await queryRunner.query(`DROP TABLE IF EXISTS address.address_area_types`);
    await queryRunner.query(`DROP TABLE IF EXISTS address.address_countries`);
    await queryRunner.query(`DROP SEQUENCE IF EXISTS address.address_area_code_seq`);
    await queryRunner.query(`DROP TABLE IF EXISTS public.address_area_external_codes`);
    await queryRunner.query(`DROP TABLE IF EXISTS public.address_areas`);
    await queryRunner.query(`DROP TABLE IF EXISTS public.address_area_types`);
    await queryRunner.query(`DROP TABLE IF EXISTS public.address_countries`);
    await queryRunner.query(`DROP SEQUENCE IF EXISTS public.address_area_code_seq`);
  }
}
