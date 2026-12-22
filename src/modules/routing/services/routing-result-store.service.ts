import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import type { RoutingResponse } from '../routing.types';

interface CachedRoutingRow {
  payload: RoutingResponse | string;
  computation_sequence: string;
  fresh_until: Date | string;
}

export interface RoutingCacheGeneration {
  policyGeneration: number;
  applicationGeneration: number;
}

export interface CachedRoutingResult {
  response: RoutingResponse;
  sequence: string;
}

@Injectable()
export class RoutingResultStoreService {
  constructor(private readonly dataSource: DataSource) {}

  async getCurrentPolicyGeneration(
    applicationId: string,
    configuredGeneration: number,
  ): Promise<RoutingCacheGeneration> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO routing.routing_cache_policies (application_id, policy_generation)
         VALUES ($1, $2)
         ON CONFLICT (application_id) DO NOTHING`,
        [applicationId, configuredGeneration],
      );
      await manager.query(
        `UPDATE routing.routing_cache_policies
            SET policy_generation = $2,
                application_generation = application_generation + 1,
                updated_at = now()
          WHERE application_id = $1 AND policy_generation < $2`,
        [applicationId, configuredGeneration],
      );
      const rows = await manager.query(
        `SELECT policy_generation, application_generation
           FROM routing.routing_cache_policies
          WHERE application_id = $1`,
        [applicationId],
      );
      const policyGeneration = Number(rows[0]?.policy_generation);
      const applicationGeneration = Number(rows[0]?.application_generation);
      if (!Number.isInteger(policyGeneration) || !Number.isInteger(applicationGeneration)) {
        throw new ServiceUnavailableException({
          code: 'ROUTING_CACHE_POLICY_UNAVAILABLE',
          message: 'The routing result policy could not be verified.',
        });
      }
      if (policyGeneration !== configuredGeneration) {
        throw new ConflictException({
          code: 'ROUTING_CACHE_POLICY_STALE',
          message: 'Routing is paused while its storage policy is updated.',
        });
      }
      await manager.query(
        `DELETE FROM routing.routing_results
          WHERE application_id = $1
            AND (policy_generation <> $2 OR application_generation <> $3)`,
        [applicationId, policyGeneration, applicationGeneration],
      );
      return { policyGeneration, applicationGeneration };
    });
  }

  async findFresh(
    applicationId: string,
    providerPartitionId: string,
    policyGeneration: number,
    applicationGeneration: number,
    fingerprint: string,
  ): Promise<CachedRoutingResult | null> {
    const rows = (await this.dataSource.query(
      `SELECT payload, computation_sequence, fresh_until
         FROM routing.routing_results
        WHERE application_id = $1
          AND operation = 'routing'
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
        policyGeneration,
        applicationGeneration,
        fingerprint,
      ],
    )) as CachedRoutingRow[];
    const payload = rows[0]?.payload;
    if (!payload) return null;
    return {
      response: typeof payload === 'string'
        ? (JSON.parse(payload) as RoutingResponse)
        : payload,
      sequence: String(rows[0].computation_sequence),
    };
  }

  async storeIfCurrent(
    applicationId: string,
    providerPartitionId: string,
    policyGeneration: number,
    applicationGeneration: number,
    fingerprint: string,
    response: RoutingResponse,
    computationSequence: string,
    physicalRetentionSeconds: number,
  ): Promise<void> {
    const computedAt = response.meta.computedAt;
    const freshUntil = response.meta.freshUntil;
    if (!freshUntil) return;

    await this.dataSource.query(
      `INSERT INTO routing.routing_results AS current_result (
         application_id, operation, provider_id, provider_partition_id,
         contract_version, policy_generation, application_generation,
         request_fingerprint, payload,
         metadata, computation_sequence, computed_at, fresh_until, delete_after
       )
       SELECT $1, 'routing', 'geoapify', $2, 1, $3, $4, $5, $6::jsonb,
              $7::jsonb, $8::bigint, $9::timestamptz, $10::timestamptz,
              $9::timestamptz + ($11::double precision * interval '1 second')
         FROM routing.routing_cache_policies
        WHERE application_id = $1
          AND policy_generation = $3
          AND application_generation = $4
       ON CONFLICT (
         application_id, operation, provider_partition_id, contract_version,
         policy_generation, application_generation, request_fingerprint
       ) DO UPDATE SET
         provider_id = EXCLUDED.provider_id,
         payload = EXCLUDED.payload,
         metadata = EXCLUDED.metadata,
         computation_sequence = EXCLUDED.computation_sequence,
         computed_at = EXCLUDED.computed_at,
         fresh_until = EXCLUDED.fresh_until,
         delete_after = EXCLUDED.delete_after
       WHERE current_result.computation_sequence <= EXCLUDED.computation_sequence`,
      [
        applicationId,
        providerPartitionId,
        policyGeneration,
        applicationGeneration,
        fingerprint,
        JSON.stringify(response),
        JSON.stringify(response.meta),
        computationSequence,
        computedAt,
        freshUntil,
        physicalRetentionSeconds,
      ],
    );
  }

  async invalidateApplication(
    applicationId: string,
    configuredGeneration: number,
  ): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO routing.routing_cache_policies AS current_policy (
           application_id, policy_generation, application_generation
         )
         VALUES ($1, $2, 1)
         ON CONFLICT (application_id)
         DO UPDATE SET policy_generation = GREATEST(
                         current_policy.policy_generation, EXCLUDED.policy_generation
                       ),
                       application_generation = current_policy.application_generation + 1,
                       updated_at = now()`,
        [applicationId, configuredGeneration],
      );
      await manager.query(
        'DELETE FROM routing.routing_results WHERE application_id = $1',
        [applicationId],
      );
      const rows = await manager.query(
        `SELECT application_generation
           FROM routing.routing_cache_policies
          WHERE application_id = $1`,
        [applicationId],
      );
      return Number(rows[0].application_generation);
    });
  }

  @Cron(CronExpression.EVERY_HOUR)
  async purgeExpired(): Promise<void> {
    try {
      await this.dataSource.query(
        `WITH expired AS (
           SELECT id
             FROM routing.routing_results
            WHERE delete_after <= now()
            ORDER BY delete_after, id
            LIMIT 500
            FOR UPDATE SKIP LOCKED
         )
         DELETE FROM routing.routing_results
          WHERE id IN (SELECT id FROM expired)`,
      );
    } catch {
      // Expiration checks on reads keep old results inaccessible during an outage.
    }
  }
}
