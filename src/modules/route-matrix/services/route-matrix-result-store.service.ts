import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { randomBytes } from 'node:crypto';
import type { MatrixResponse } from '../route-matrix.types';

interface MatrixPolicyRow {
  policy_generation: number | string;
  application_generation: number | string;
  fingerprint_secret: string;
}

interface MatrixResultRow {
  payload: MatrixResponse | string;
  computation_sequence: string;
}

export interface MatrixCacheGeneration {
  policyGeneration: number;
  applicationGeneration: number;
  fingerprintSecret: string;
}

export interface CachedMatrixResult {
  response: MatrixResponse;
  sequence: string;
}

@Injectable()
export class RouteMatrixResultStoreService {
  constructor(private readonly dataSource: DataSource) {}

  async getCurrentGeneration(applicationId: string): Promise<MatrixCacheGeneration> {
    try {
      const secret = randomBytes(32).toString('hex');
      await this.dataSource.query(
        `INSERT INTO "routing-matrix".cache_policies
          (application_id, policy_generation, application_generation, fingerprint_secret)
         VALUES ($1, 1, 0, $2)
         ON CONFLICT (application_id) DO NOTHING`,
        [applicationId, secret],
      );
      const rows = await this.dataSource.query(
        `SELECT policy_generation, application_generation, fingerprint_secret
           FROM "routing-matrix".cache_policies
          WHERE application_id = $1`,
        [applicationId],
      ) as MatrixPolicyRow[];
      const policyGeneration = Number(rows[0]?.policy_generation);
      const applicationGeneration = Number(rows[0]?.application_generation);
      const fingerprintSecret = rows[0]?.fingerprint_secret?.trim();
      if (
        !Number.isSafeInteger(policyGeneration) || policyGeneration < 1 ||
        !Number.isSafeInteger(applicationGeneration) || applicationGeneration < 0 ||
        !fingerprintSecret || !/^[0-9a-f]{64}$/.test(fingerprintSecret)
      ) {
        throw new Error('Matrix cache policy is incomplete.');
      }
      return { policyGeneration, applicationGeneration, fingerprintSecret };
    } catch {
      throw new ServiceUnavailableException({
        code: 'MATRIX_CACHE_POLICY_UNAVAILABLE',
        message: 'The matrix cache policy could not be verified.',
      });
    }
  }

  async findFresh(
    applicationId: string,
    providerPartitionId: string,
    generation: MatrixCacheGeneration,
    fingerprint: string,
  ): Promise<CachedMatrixResult | null> {
    try {
      const rows = await this.dataSource.query(
        `SELECT payload, computation_sequence
           FROM "routing-matrix".results
          WHERE application_id = $1
            AND provider_partition_id = $2
            AND contract_version = 1
            AND policy_generation = $3
            AND application_generation = $4
            AND request_fingerprint = $5
            AND fresh_until > now()
            AND delete_after > now()
          LIMIT 1`,
        [
          applicationId,
          providerPartitionId,
          generation.policyGeneration,
          generation.applicationGeneration,
          fingerprint,
        ],
      ) as MatrixResultRow[];
      const row = rows[0];
      if (!row?.payload) return null;
      return {
        response: typeof row.payload === 'string'
          ? JSON.parse(row.payload) as MatrixResponse
          : row.payload,
        sequence: String(row.computation_sequence),
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'MATRIX_RESULT_STORE_UNAVAILABLE',
        message: 'The matrix result store is temporarily unavailable.',
      });
    }
  }

  async storeIfCurrent(
    applicationId: string,
    providerPartitionId: string,
    generation: MatrixCacheGeneration,
    fingerprint: string,
    response: MatrixResponse,
    sequence: string,
  ): Promise<boolean> {
    const freshUntil = response.meta.freshUntil;
    if (!freshUntil) return false;
    const rows = await this.dataSource.query(
      `INSERT INTO "routing-matrix".results AS current_result (
         application_id, provider_id, provider_partition_id, contract_version,
         policy_generation, application_generation, request_fingerprint,
         payload, metadata, computation_sequence, computed_at, fresh_until, delete_after
       )
       SELECT $1, 'geoapify', $2, 1, $3, $4, $5, $6::jsonb, $7::jsonb,
              $8::bigint, $9::timestamptz, $10::timestamptz, $10::timestamptz
         FROM "routing-matrix".cache_policies
        WHERE application_id = $1
          AND policy_generation = $3
          AND application_generation = $4
       ON CONFLICT (
         application_id, provider_partition_id, contract_version,
         policy_generation, application_generation, request_fingerprint
       ) DO UPDATE SET
         provider_id = EXCLUDED.provider_id,
         payload = EXCLUDED.payload,
         metadata = EXCLUDED.metadata,
         computation_sequence = EXCLUDED.computation_sequence,
         computed_at = EXCLUDED.computed_at,
         fresh_until = EXCLUDED.fresh_until,
         delete_after = EXCLUDED.delete_after
       WHERE current_result.computation_sequence <= EXCLUDED.computation_sequence
       RETURNING id`,
      [
        applicationId,
        providerPartitionId,
        generation.policyGeneration,
        generation.applicationGeneration,
        fingerprint,
        JSON.stringify(response),
        JSON.stringify(response.meta),
        sequence,
        response.meta.computedAt,
        freshUntil,
      ],
    ) as Array<{ id: string }>;
    return rows.length > 0;
  }

  async invalidateApplication(applicationId: string): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const secret = randomBytes(32).toString('hex');
      await manager.query(
        `INSERT INTO "routing-matrix".cache_policies
          (application_id, policy_generation, application_generation, fingerprint_secret)
         VALUES ($1, 1, 0, $2)
         ON CONFLICT (application_id) DO NOTHING`,
        [applicationId, secret],
      );
      const rows = await manager.query(
        `UPDATE "routing-matrix".cache_policies
            SET application_generation = application_generation + 1,
                fingerprint_secret = $2,
                updated_at = now()
          WHERE application_id = $1
          RETURNING application_generation`,
        [applicationId, randomBytes(32).toString('hex')],
      ) as Array<{ application_generation: number | string }>;
      const generation = Number(rows[0]?.application_generation);
      if (!Number.isSafeInteger(generation) || generation < 1) {
        throw new ServiceUnavailableException({
          code: 'MATRIX_CACHE_POLICY_UNAVAILABLE',
          message: 'The matrix cache policy could not be invalidated.',
        });
      }
      await manager.query(
        `DELETE FROM "routing-matrix".results
          WHERE application_id = $1 AND application_generation <> $2`,
        [applicationId, generation],
      );
      return generation;
    });
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async purgeExpiredResults(): Promise<void> {
    try {
      await this.dataSource.query(`
        WITH expired AS (
          SELECT id
            FROM "routing-matrix".results
           WHERE delete_after <= now()
           ORDER BY delete_after, id
           LIMIT 1000
           FOR UPDATE SKIP LOCKED
        )
        DELETE FROM "routing-matrix".results result
        USING expired
        WHERE result.id = expired.id
      `);
    } catch {
      // Expiry is checked on every read, so a later purge can safely retry.
    }
  }
}
