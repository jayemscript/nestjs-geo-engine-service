import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';

export interface ProviderAttemptReservation {
  attemptId: string;
  budgetWindowId: string;
  applicationBudgetWindowId: string;
  billingScopeId: string;
  admittedCredits: number;
  sequence: string;
}

export interface ProviderBudgetConfiguration {
  connectionId: string;
  billingScopeId: string;
  apiKey: string;
  profileRevision: string;
  dailyCreditLimit: number;
  maximumCreditsPerRoute: number;
  maximumRouteDistanceMeters: number;
  requestsPerSecond: number;
  maximumInFlight: number;
  appRequestsPerSecond: number;
  budgetResetUtcHour: number;
}

interface BudgetWindowRow {
  id: string;
}

interface AttemptBudgetRow {
  budget_window_id: string;
  application_budget_window_id: string | null;
  admitted_credits: number;
}

function rowsFromUpdate<T>(result: unknown): T[] {
  if (!Array.isArray(result)) return [];
  // TypeORM 1.x returns [rows, rowCount] for UPDATE queries; older versions return rows.
  if (
    result.length === 2 &&
    Array.isArray(result[0]) &&
    typeof result[1] === 'number'
  ) {
    return result[0] as T[];
  }
  return result as T[];
}

const DEFAULT_ROUTING_BILLING_SCOPE = 'geoapify-default';

export type ProviderOperation = 'routing' | 'route-matrix' | 'route-planner';

@Injectable()
export class ProviderBudgetService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  getConfiguration(): ProviderBudgetConfiguration {
    const apiKey = this.config.get<string>('GEOAPIFY_API_KEY') ?? '';
    const billingScopeId = DEFAULT_ROUTING_BILLING_SCOPE;
    const dailyCreditLimit = this.integerSetting(
      'GEOAPIFY_ROUTING_DAILY_CREDIT_LIMIT',
      0,
      1,
    );
    const maximumCreditsPerRoute = this.integerSetting(
      'GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST',
      0,
      1,
    );
    const creditBoundVerified =
      this.config.get<string>('GEOAPIFY_ROUTING_CREDIT_BOUND_VERIFIED', 'false') ===
      'true';
    const maximumRouteDistanceMeters = this.integerSetting(
      'GEOAPIFY_ROUTING_MAX_DISTANCE_METERS',
      0,
      1,
    );
    const resetHour = this.integerSetting(
      'GEOAPIFY_ROUTING_BUDGET_RESET_UTC_HOUR',
      0,
      0,
    );
    const requestsPerSecond = this.integerSetting(
      'GEOAPIFY_ROUTING_REQUESTS_PER_SECOND',
      5,
      1,
    );
    const maximumInFlight = this.integerSetting(
      'GEOAPIFY_ROUTING_MAX_IN_FLIGHT',
      10,
      1,
    );
    const appRequestsPerSecond = this.integerSetting(
      'GEOAPIFY_ROUTING_REQUESTS_PER_SECOND_PER_APP',
      2,
      1,
    );

    if (
      !dailyCreditLimit ||
      !maximumCreditsPerRoute ||
      !creditBoundVerified ||
      !maximumRouteDistanceMeters ||
      dailyCreditLimit < maximumCreditsPerRoute ||
      resetHour > 23
    ) {
      throw new ServiceUnavailableException({
        code: 'ROUTING_BUDGET_NOT_CONFIGURED',
        message:
          'Routing provider credentials and approved quota settings are not configured.',
      });
    }

    return {
      connectionId:
        this.config.get<string>('GEOAPIFY_ROUTING_CONNECTION_ID') ??
        'geoapify-default',
      billingScopeId,
      apiKey,
      profileRevision:
        this.config.get<string>('ROUTING_PROFILE_REVISION') ??
        'geoapify-routing-v1',
      dailyCreditLimit,
      maximumCreditsPerRoute,
      maximumRouteDistanceMeters,
      requestsPerSecond,
      maximumInFlight,
      appRequestsPerSecond,
      budgetResetUtcHour: resetHour,
    };
  }

  getConnectionIdentity(): {
    billingScopeId: string;
    profileRevision: string;
    connectionId: string;
  } {
    return {
      billingScopeId: DEFAULT_ROUTING_BILLING_SCOPE,
      connectionId:
        this.config.get<string>('GEOAPIFY_ROUTING_CONNECTION_ID') ??
        'geoapify-default',
      profileRevision:
        this.config.get<string>('ROUTING_PROFILE_REVISION') ??
        'geoapify-routing-v1',
    };
  }

  calculateMaximumReservation(
    configuration: ProviderBudgetConfiguration,
  ): number {
    // Reserve the operator's per-request ceiling before the provider can bill
    // for a route whose network distance is only known in its response.
    return configuration.maximumCreditsPerRoute;
  }

  async reserve(
    applicationId: string,
    credits: number,
    configuration: ProviderBudgetConfiguration,
    operation: ProviderOperation = 'routing',
  ): Promise<ProviderAttemptReservation> {
    if (credits > configuration.maximumCreditsPerRoute) {
      throw new ServiceUnavailableException({
        code: 'ROUTE_CREDIT_BOUND_EXCEEDED',
        message:
          'The configured route distance bound cannot cover this request.',
      });
    }

    const now = new Date();
    const windowStart = this.budgetWindowStart(
      now,
      configuration.budgetResetUtcHour,
    );
    const windowEnd = new Date(windowStart.getTime() + 86_400_000);
    const reservationId = randomUUID();
    const attemptId = randomUUID();

    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO routing.provider_budget_windows
          (id, billing_scope_id, application_id, operation, window_start, window_end)
         VALUES ($1, $2, NULL, 'provider-shared', $3, $4)
         ON CONFLICT (billing_scope_id, operation, window_start)
           WHERE application_id IS NULL DO NOTHING`,
        [reservationId, configuration.billingScopeId, windowStart, windowEnd],
      );
      const appWindowReservationId = randomUUID();
      await manager.query(
        `INSERT INTO routing.provider_budget_windows
          (id, billing_scope_id, application_id, operation, window_start, window_end)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (billing_scope_id, application_id, operation, window_start)
           WHERE application_id IS NOT NULL DO NOTHING`,
        [
          appWindowReservationId,
          configuration.billingScopeId,
          applicationId,
          operation,
          windowStart,
          windowEnd,
        ],
      );
      const windows = rowsFromUpdate<BudgetWindowRow>(
        await manager.query(
          `UPDATE routing.provider_budget_windows
             SET reserved_credits = reserved_credits + $3
           WHERE billing_scope_id = $1
             AND window_start = $2
             AND application_id IS NULL
             AND operation = 'provider-shared'
             AND reserved_credits + accounted_credits + $3 <= $4
           RETURNING id`,
          [
            configuration.billingScopeId,
            windowStart,
            credits,
            configuration.dailyCreditLimit,
          ],
        ),
      );
      if (!windows.length) {
        throw this.dailyBudgetExceeded(windowEnd, 'The routing provider daily credit allowance has been reached.');
      }
      const appWindows = rowsFromUpdate<BudgetWindowRow>(
        await manager.query(
          `UPDATE routing.provider_budget_windows
             SET reserved_credits = reserved_credits + $4
           WHERE billing_scope_id = $1
             AND application_id = $2
             AND operation = $5
             AND window_start = $3
           RETURNING id`,
          [
            configuration.billingScopeId,
            applicationId,
            windowStart,
            credits,
            operation,
          ],
        ),
      );
      if (!appWindows.length) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_ADMISSION_UNAVAILABLE',
          message: 'Routing provider admission is temporarily unavailable.',
        });
      }
      const attempts = (await manager.query(
        `INSERT INTO routing.provider_attempts
          (id, budget_window_id, application_budget_window_id, application_id, operation, admitted_credits)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING sequence`,
        [attemptId, windows[0].id, appWindows[0].id, applicationId, operation, credits],
      )) as Array<{ sequence: string }>;
      if (!attempts.length) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_ADMISSION_UNAVAILABLE',
          message: 'Routing provider admission is temporarily unavailable.',
        });
      }
      return {
        attemptId,
        budgetWindowId: windows[0].id,
        applicationBudgetWindowId: appWindows[0].id,
        billingScopeId: configuration.billingScopeId,
        admittedCredits: credits,
        sequence: String(attempts[0].sequence),
      };
    });
  }

  async markSent(reservation: ProviderAttemptReservation): Promise<void> {
    const updated = rowsFromUpdate<{ id: string }>(
      await this.dataSource.query(
        `UPDATE routing.provider_attempts
           SET status = 'sent', sent_at = now()
         WHERE id = $1 AND status = 'reserved'
         RETURNING id`,
        [reservation.attemptId],
      ),
    );
    if (!updated.length) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_ADMISSION_UNAVAILABLE',
        message: 'Routing provider admission is temporarily unavailable.',
      });
    }
  }

  async releaseUnsent(reservation: ProviderAttemptReservation): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const released = rowsFromUpdate<AttemptBudgetRow>(
        await manager.query(
          `UPDATE routing.provider_attempts
             SET status = 'released', finished_at = now()
           WHERE id = $1 AND status = 'reserved'
           RETURNING budget_window_id, application_budget_window_id, admitted_credits`,
          [reservation.attemptId],
        ),
      );
      if (released.length) {
        await manager.query(
          `UPDATE routing.provider_budget_windows
             SET reserved_credits = reserved_credits - $2
           WHERE id = $1`,
          [released[0].budget_window_id, released[0].admitted_credits],
        );
        if (released[0].application_budget_window_id) {
          await manager.query(
            `UPDATE routing.provider_budget_windows
               SET reserved_credits = reserved_credits - $2
             WHERE id = $1`,
            [released[0].application_budget_window_id, released[0].admitted_credits],
          );
        }
      }
    });
  }

  async releaseConfirmedUnsent(
    reservation: ProviderAttemptReservation,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const released = rowsFromUpdate<AttemptBudgetRow>(
        await manager.query(
          `UPDATE routing.provider_attempts
             SET status = 'released', finished_at = now()
           WHERE id = $1 AND status IN ('reserved', 'sent')
           RETURNING budget_window_id, application_budget_window_id, admitted_credits`,
          [reservation.attemptId],
        ),
      );
      if (!released.length) return false;

      await manager.query(
        `UPDATE routing.provider_budget_windows
           SET reserved_credits = reserved_credits - $2
         WHERE id = $1`,
        [released[0].budget_window_id, released[0].admitted_credits],
      );
      if (released[0].application_budget_window_id) {
        await manager.query(
          `UPDATE routing.provider_budget_windows
             SET reserved_credits = reserved_credits - $2
           WHERE id = $1`,
          [released[0].application_budget_window_id, released[0].admitted_credits],
        );
      }
      return true;
    });
  }

  async settle(
    reservation: ProviderAttemptReservation,
    accountedCredits: number,
  ): Promise<void> {
    await this.finishSentAttempt(reservation, 'settled', accountedCredits);
  }

  markPossiblyBilled(reservation: ProviderAttemptReservation): Promise<boolean> {
    return this.finishSentAttempt(
      reservation,
      'possibly_billed',
      reservation.admittedCredits,
    );
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async recoverAbandonedAttempts(): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        const abandoned = await manager.query(
          `SELECT id, budget_window_id, application_budget_window_id, admitted_credits, status
             FROM routing.provider_attempts
            WHERE ((status = 'reserved' AND started_at < now() - interval '10 minutes')
               OR (status = 'sent' AND sent_at < now() - interval '10 minutes'))
            ORDER BY started_at
            LIMIT 200
            FOR UPDATE SKIP LOCKED`,
        );
        for (const attempt of abandoned) {
          const wasSent = attempt.status === 'sent';
          await manager.query(
            `UPDATE routing.provider_attempts
               SET status = $2, accounted_credits = $3, finished_at = now()
             WHERE id = $1`,
            [
              attempt.id,
              wasSent ? 'possibly_billed' : 'released',
              wasSent ? attempt.admitted_credits : null,
            ],
          );
          if (attempt.application_budget_window_id) {
            await manager.query(
              `UPDATE routing.provider_budget_windows
                 SET reserved_credits = reserved_credits - $2,
                     accounted_credits = accounted_credits + $3
               WHERE id = $1`,
              [
                attempt.application_budget_window_id,
                attempt.admitted_credits,
                wasSent ? attempt.admitted_credits : 0,
              ],
            );
          }
          await manager.query(
            `UPDATE routing.provider_budget_windows
               SET reserved_credits = reserved_credits - $2,
                   accounted_credits = accounted_credits + $3
             WHERE id = $1`,
            [
              attempt.budget_window_id,
              attempt.admitted_credits,
              wasSent ? attempt.admitted_credits : 0,
            ],
          );
        }
      });
    } catch {
      // Admission remains fail-closed when recovery cannot reach PostgreSQL.
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpiredMetering(): Promise<void> {
    const retentionDays = this.integerSetting(
      'GEOAPIFY_ROUTING_METERING_RETENTION_DAYS',
      90,
      1,
    );
    if (!retentionDays) return;

    const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
    try {
      await this.dataSource.transaction(async (manager) => {
        await manager.query(
          `WITH expired AS (
             SELECT id
               FROM routing.provider_attempts
              WHERE finished_at < $1
                AND status IN ('settled', 'possibly_billed', 'released')
              ORDER BY finished_at, id
              LIMIT 1000
              FOR UPDATE SKIP LOCKED
           )
           DELETE FROM routing.provider_attempts
            WHERE id IN (SELECT id FROM expired)`,
          [cutoff],
        );
        await manager.query(
          `WITH expired AS (
             SELECT budget_window.id
               FROM routing.provider_budget_windows budget_window
              WHERE budget_window.window_end < $1
                AND NOT EXISTS (
                  SELECT 1
                    FROM routing.provider_attempts attempt
                   WHERE attempt.budget_window_id = budget_window.id
                      OR attempt.application_budget_window_id = budget_window.id
                )
              ORDER BY budget_window.window_end, budget_window.id
              LIMIT 500
              FOR UPDATE OF budget_window SKIP LOCKED
           )
           DELETE FROM routing.provider_budget_windows
            WHERE id IN (SELECT id FROM expired)`,
          [cutoff],
        );
      });
    } catch {
      // A cleanup outage does not affect provider admission or settlement.
    }
  }

  private async finishSentAttempt(
    reservation: ProviderAttemptReservation,
    status: 'settled' | 'possibly_billed',
    accountedCredits: number,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const settled = rowsFromUpdate<AttemptBudgetRow>(
        await manager.query(
          `UPDATE routing.provider_attempts
             SET status = $2, accounted_credits = $3, finished_at = now()
           WHERE id = $1 AND status = 'sent'
           RETURNING budget_window_id, application_budget_window_id, admitted_credits`,
          [reservation.attemptId, status, accountedCredits],
        ),
      );
      if (settled.length) {
        await manager.query(
          `UPDATE routing.provider_budget_windows
             SET reserved_credits = reserved_credits - $2,
                 accounted_credits = accounted_credits + $3
           WHERE id = $1`,
          [
            settled[0].budget_window_id,
            settled[0].admitted_credits,
            accountedCredits,
          ],
        );
        if (settled[0].application_budget_window_id) {
          await manager.query(
            `UPDATE routing.provider_budget_windows
               SET reserved_credits = reserved_credits - $2,
                   accounted_credits = accounted_credits + $3
             WHERE id = $1`,
            [
              settled[0].application_budget_window_id,
              settled[0].admitted_credits,
              accountedCredits,
            ],
          );
        }
      }
      return settled.length > 0;
    });
  }

  private budgetWindowStart(now: Date, resetHour: number): Date {
    const reset = new Date(now);
    reset.setUTCHours(resetHour, 0, 0, 0);
    if (now < reset) reset.setUTCDate(reset.getUTCDate() - 1);
    return reset;
  }

  private dailyBudgetExceeded(windowEnd: Date, message: string): HttpException {
    return new HttpException(
      {
        code: 'PROVIDER_DAILY_BUDGET_EXCEEDED',
        message,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowEnd.getTime() - Date.now()) / 1000),
        ),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private integerSetting(name: string, fallback: number, minimum: number): number {
    const value = this.config.get<string>(name);
    if (value === undefined || value.trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : 0;
  }
}
