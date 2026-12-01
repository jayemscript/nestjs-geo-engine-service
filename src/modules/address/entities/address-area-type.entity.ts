import { BaseEntity } from '../../../common/entities/base-entity';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AddressCountry } from './address-country.entity';

@Entity({ schema: 'address', name: 'address_area_types' })
@Index('uq_address_area_types_country_key', ['countryId', 'key'], { unique: true })
export class AddressAreaType extends BaseEntity {
  @Column({ name: 'country_id', type: 'uuid' }) countryId!: string;
  @Column({ length: 50 }) key!: string;
  @ManyToOne(() => AddressCountry, (country) => country.areaTypes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'country_id' }) country!: AddressCountry;
}
