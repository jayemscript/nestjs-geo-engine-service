import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity({ schema: 'routing-planner', name: 'cache_policies' })
export class RoutePlannerCachePolicyEntity {
  @PrimaryColumn({ name: 'application_id', type: 'uuid' })
  applicationId!: string;

  @Column({ name: 'policy_generation', type: 'integer' })
  policyGeneration!: number;

  @Column({ name: 'application_generation', type: 'integer', default: 0 })
  applicationGeneration!: number;

  @Column({ name: 'fingerprint_secret', type: 'char', length: 64, select: false })
  fingerprintSecret!: string;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

