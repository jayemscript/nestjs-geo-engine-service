import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ schema: 'routing', name: 'provider_attempts' })
@Index('ix_provider_attempts_unsettled', ['status', 'startedAt'])
@Index('ix_provider_attempts_application', ['applicationId', 'startedAt'])
export class ProviderAttempt {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'sequence', type: 'bigint', unique: true }) sequence!: string;
  @Column({ name: 'budget_window_id', type: 'uuid' }) budgetWindowId!: string;
  @Column({ name: 'application_budget_window_id', type: 'uuid', nullable: true })
  applicationBudgetWindowId!: string | null;
  @Column({ name: 'application_id', type: 'uuid', nullable: true })
  applicationId!: string | null;
  @Column({ name: 'operation', type: 'varchar', length: 32 }) operation!: string;
  @Column({ name: 'admitted_credits', type: 'integer' }) admittedCredits!: number;
  @Column({ name: 'accounted_credits', type: 'integer', nullable: true })
  accountedCredits!: number | null;
  @Column({ name: 'status', type: 'varchar', length: 24, default: 'reserved' })
  status!: string;
  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'now()' })
  startedAt!: Date;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt!: Date | null;
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
