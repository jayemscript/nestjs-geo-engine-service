import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { randomBytes } from 'node:crypto';
import type { RoutePlannerResponse } from '../route-planner.types';

interface PlannerPolicyRow {
  policy_generation: number | string;
  application_generation: number | string;
  fingerprint_secret: string;
}

interface PlannerResultRow {
  payload: RoutePlannerResponse | string;
  computation_sequence: string;
}

export interface PlannerCacheGeneration {
  policyGeneration: number;
  applicationGeneration: number;
  fingerprintSecret: string;
}

export interface CachedPlannerResult {
  response: RoutePlannerResponse;
  sequence: string;
}

@Injectable()
export class RoutePlannerResultStoreService {
  constructor(private readonly dataSource: DataSource) {}

  async getCurrentGeneration(applicationId: string): Promise<PlannerCacheGeneration> {
    try {
      await this.dataSource.query(
        `INSERT INTO "routing-planner".cache_policies
          (application_id, policy_generation, application_generation, fingerprint_secret)
         VALUES ($1, 1, 0, $2)
         ON CONFLICT (application_id) DO NOTHING`,
        [applicationId, randomBytes(32).toString('hex')],
      );
      const rows = await this.dataSource.query(
        `SELECT policy_generation, application_generation, fingerprint_secret
           FROM "routing-planner".cache_policies
          WHERE application_id = $1`,
        [applicationId],
      ) as PlannerPolicyRow[];
      const row = rows[0];
      const policyGeneration = Number(row?.policy_generation);
      const applicationGeneration = Number(row?.application_generation);
      const fingerprintSecret = row?.fingerprint_secret?.trim();
      if (
        !Number.isSafeInteger(policyGeneration) ||
        policyGeneration < 1 ||
        !Number.isSafeInteger(applicationGeneration) ||
        applicationGeneration < 0 ||
        !fingerprintSecret ||
        !/^[0-9a-f]{64}$/.test(fingerprintSecret)
      ) {
        throw new Error('Planner cache policy is incomplete.');
      }
      return { policyGeneration, applicationGeneration, fingerprintSecret };
    } catch {
      throw new ServiceUnavailableException({
        code: 'PLANNER_CACHE_POLICY_UNAVAILABLE',
        message: 'The route planner cache policy could not be verified.',
      });
    }
  }

  async findFresh(
    applicationId: string,
    providerPartitionId: string,
    generation: PlannerCacheGeneration,
    fingerprint: string,
  ): Promise<CachedPlannerResult | null> {
    try {
      const rows = await this.dataSource.query(
        `SELECT payload, computation_sequence
           FROM "routing-planner".results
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
      ) as PlannerResultRow[];
      const row = rows[0];
      if (!row?.payload) return null;
      return {
        response: typeof row.payload === 'string'
          ? JSON.parse(row.payload) as RoutePlannerResponse
          : row.payload,
        sequence: String(row.computation_sequence),
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'PLANNER_RESULT_STORE_UNAVAILABLE',
        message: 'The route planner result store is temporarily unavailable.',
      });
    }
  }

  async storeIfCurrent(
    applicationId: string,
    providerPartitionId: string,
    generation: PlannerCacheGeneration,
    fingerprint: string,
    response: RoutePlannerResponse,
    sequence: string,
  ): Promise<boolean> {
    const freshUntil = response.meta.freshUntil;
    if (!freshUntil) return false;
    const rows = await this.dataSource.query(
      `INSERT INTO "routing-planner".results AS current_result (
         application_id, provider_id, provider_partition_id, contract_version,
         policy_generation, application_generation, request_fingerprint,
         payload, metadata, computation_sequence, computed_at, fresh_until, delete_after
       )
       SELECT $1, 'geoapify', $2, 1, $3, $4, $5, $6::jsonb, $7::jsonb,
              $8::bigint, $9::timestamptz, $10::timestamptz, $10::timestamptz
         FROM "routing-planner".cache_policies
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
      await manager.query(
        `INSERT INTO "routing-planner".cache_policies
          (application_id, policy_generation, application_generation, fingerprint_secret)
         VALUES ($1, 1, 0, $2)
         ON CONFLICT (application_id) DO NOTHING`,
        [applicationId, randomBytes(32).toString('hex')],
      );
      const rows = await manager.query(
        `UPDATE "routing-planner".cache_policies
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
          code: 'PLANNER_CACHE_POLICY_UNAVAILABLE',
          message: 'The route planner cache policy could not be invalidated.',
        });
      }
      await manager.query(
        `DELETE FROM "routing-planner".results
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
            FROM "routing-planner".results
           WHERE delete_after <= now()
           ORDER BY delete_after, id
           LIMIT 1000
           FOR UPDATE SKIP LOCKED
        )
        DELETE FROM "routing-planner".results result
        USING expired
        WHERE result.id = expired.id
      `);
    } catch {
      // Expiry is also checked on every read.
    }
  }
}

