import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { addressAreaSelect } from '../mappers/address.mapper';

@Injectable()
export class AddressRepository {
  constructor(private readonly dataSource: DataSource) {}
  query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> { return this.dataSource.query(sql, params); }
  areaSelect(): string { return addressAreaSelect; }
}
