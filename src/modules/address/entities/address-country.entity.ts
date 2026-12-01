import { BaseEntity } from '../../../common/entities/base-entity';
import { Column, Entity, Index, OneToMany } from 'typeorm';
import { AddressAreaType } from './address-area-type.entity';
import { AddressArea } from './address-area.entity';

@Entity({ schema: 'address', name: 'address_countries' })
@Index('uq_address_countries_country_code', ['countryCode'], { unique: true })
export class AddressCountry extends BaseEntity {
  @Column({ name: 'country_code', length: 2 }) countryCode!: string;
  @Column({ length: 100 }) name!: string;
  @OneToMany(() => AddressAreaType, (type) => type.country) areaTypes!: AddressAreaType[];
  @OneToMany(() => AddressArea, (area) => area.country) areas!: AddressArea[];
}
