import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity({ schema: 'routing', name: 'routing_cache_policies' })
export class RoutingCachePolicyEntity {
  @PrimaryColumn({ name: 'application_id', type: 'uuid' }) applicationId!: string;
  @Column({ name: 'policy_generation', type: 'integer' }) policyGeneration!: number;
  @Column({ name: 'application_generation', type: 'integer', default: 0 })
  applicationGeneration!: number;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}
