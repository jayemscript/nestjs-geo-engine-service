import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ schema: 'routing', name: 'provider_budget_windows' })
export class ProviderBudgetWindow {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'billing_scope_id', type: 'varchar', length: 160 })
  billingScopeId!: string;
  @Column({ name: 'application_id', type: 'uuid', nullable: true })
  applicationId!: string | null;
  @Column({ name: 'operation', type: 'varchar', length: 32, default: 'routing' })
  operation!: string;
  @Column({ name: 'window_start', type: 'timestamptz' }) windowStart!: Date;
  @Column({ name: 'window_end', type: 'timestamptz' }) windowEnd!: Date;
  @Column({ name: 'reserved_credits', type: 'integer', default: 0 })
  reservedCredits!: number;
  @Column({ name: 'accounted_credits', type: 'integer', default: 0 })
  accountedCredits!: number;
}
