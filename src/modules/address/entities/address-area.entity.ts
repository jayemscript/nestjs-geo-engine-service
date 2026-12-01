import { BaseEntity } from '../../../common/entities/base-entity';
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { AddressCountry } from './address-country.entity';
import { AddressAreaType } from './address-area-type.entity';
import { AddressAreaExternalCode } from './address-area-external-code.entity';

@Entity({ schema: 'address', name: 'address_areas' })
@Index('uq_address_areas_country_code', ['countryId', 'code'], { unique: true })
export class AddressArea extends BaseEntity {
  @Column({ name: 'country_id', type: 'uuid' }) countryId!: string;
  @Column({ name: 'area_type_id', type: 'uuid' }) areaTypeId!: string;
  @Column({ name: 'parent_id', type: 'uuid', nullable: true }) parentId!: string | null;
  @Column({ type: 'integer' }) hierarchy!: number;
  @Column({ length: 200 }) value!: string;
  @Column({ length: 32 }) code!: string;
  @ManyToOne(() => AddressCountry, (country) => country.areas, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'country_id' }) country!: AddressCountry;
  @ManyToOne(() => AddressAreaType, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'area_type_id' }) areaType!: AddressAreaType;
  @ManyToOne(() => AddressArea, (area) => area.children, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'parent_id' }) parent!: AddressArea | null;
  @OneToMany(() => AddressArea, (area) => area.parent) children!: AddressArea[];
  @OneToMany(() => AddressAreaExternalCode, (external) => external.area) externalCodes!: AddressAreaExternalCode[];
}
