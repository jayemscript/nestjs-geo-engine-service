import { BaseEntity } from '../../../common/entities/base-entity';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AddressArea } from './address-area.entity';

@Entity({ schema: 'address', name: 'address_area_external_codes' })
@Index('uq_address_external_code', ['countryId', 'source', 'scheme', 'legacyCode'], { unique: true })
export class AddressAreaExternalCode extends BaseEntity {
  @Column({ name: 'country_id', type: 'uuid' }) countryId!: string;
  @Column({ name: 'area_id', type: 'uuid' }) areaId!: string;
  @Column({ length: 150 }) source!: string;
  @Column({ length: 100 }) scheme!: string;
  @Column({ name: 'legacy_code', length: 100 }) legacyCode!: string;
  @ManyToOne(() => AddressArea, (area) => area.externalCodes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'area_id' }) area!: AddressArea;
}
