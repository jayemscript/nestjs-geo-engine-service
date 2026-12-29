import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ schema: 'routing-planner', name: 'results' })
@Index('uq_route_planner_result_identity', [
  'applicationId',
  'providerPartitionId',
  'contractVersion',
  'policyGeneration',
  'applicationGeneration',
  'requestFingerprint',
], { unique: true })
@Index('ix_route_planner_result_expiry', ['deleteAfter', 'id'])
export class RoutePlannerResultEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'application_id', type: 'uuid' })
  applicationId!: string;

  @Column({ name: 'provider_id', type: 'varchar', length: 80 })
  providerId!: string;

  @Column({ name: 'provider_partition_id', type: 'varchar', length: 240 })
  providerPartitionId!: string;

  @Column({ name: 'contract_version', type: 'integer' })
  contractVersion!: number;

  @Column({ name: 'policy_generation', type: 'integer' })
  policyGeneration!: number;

  @Column({ name: 'application_generation', type: 'integer' })
  applicationGeneration!: number;

  @Column({ name: 'request_fingerprint', type: 'char', length: 64 })
  requestFingerprint!: string;

  @Column({ type: 'jsonb' })
  payload!: object;

  @Column({ type: 'jsonb' })
  metadata!: object;

  @Column({ name: 'computation_sequence', type: 'bigint' })
  computationSequence!: string;

  @Column({ name: 'computed_at', type: 'timestamptz' })
  computedAt!: Date;

  @Column({ name: 'fresh_until', type: 'timestamptz' })
  freshUntil!: Date;

  @Column({ name: 'delete_after', type: 'timestamptz' })
  deleteAfter!: Date;
}

