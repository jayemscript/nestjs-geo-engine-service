import { Injectable, NotFoundException } from '@nestjs/common';
import { AddressRepository } from '../repositories/address.repository';
import { mapAddressArea } from '../mappers/address.mapper';

@Injectable()
export class ListCountriesService {
  constructor(private readonly repo: AddressRepository) {}
  async execute() {
    return this.repo.query(
      `SELECT country_code AS "countryCode", name AS country FROM address.address_countries WHERE deleted_at IS NULL ORDER BY name`,
    );
  }
}

@Injectable()
export class AddressReadService {
  constructor(private readonly repo: AddressRepository) {}
  async country(code: string) {
    const rows = await this.repo.query(
      `SELECT id, country_code AS "countryCode", name AS country FROM address.address_countries WHERE country_code = $1 AND deleted_at IS NULL`,
      [code.toUpperCase()],
    );
    if (!rows[0]) throw new NotFoundException('Country not found');
    return rows[0];
  }
  async areaTypes(code: string) {
    const country = await this.country(code);
    return this.repo.query(
      `SELECT key FROM address.address_area_types WHERE country_id = $1 AND deleted_at IS NULL ORDER BY key`,
      [country.id],
    );
  }
  async browse(code: string, query: any) {
    const country = await this.country(code);
    const params: any[] = [country.id];
    const filters = [
      'a.country_id = $1',
      'a.deleted_at IS NULL',
      't.deleted_at IS NULL',
    ];
    if (query.parentCode) {
      params.push(query.parentCode);
      filters.push(
        `a.parent_id = (SELECT id FROM address.address_areas WHERE country_id = $1 AND code = $${params.length} AND deleted_at IS NULL)`,
      );
    } else filters.push('a.parent_id IS NULL');
    if (query.key) {
      params.push(query.key);
      filters.push(`t.key = $${params.length}`);
    }
    if (query.hierarchy) {
      params.push(query.hierarchy);
      filters.push(`a.hierarchy = $${params.length}`);
    }
    return this.page(country, filters, params, query.offset, query.limit);
  }
  async autocomplete(code: string, query: any) {
    const country = await this.country(code);
    const params: any[] = [
      country.id,
      `${query.q.replace(/[\\%_]/g, '\\$&').toLowerCase()}%`,
    ];
    const filters = [
      'a.country_id = $1',
      'a.deleted_at IS NULL',
      't.deleted_at IS NULL',
      `lower(a.value) LIKE $2 ESCAPE '\\'`,
    ];
    if (query.key) {
      params.push(query.key);
      filters.push(`t.key = $${params.length}`);
    }
    if (query.parentCode) {
      params.push(query.parentCode);
      filters.push(
      `a.parent_id = (SELECT id FROM address.address_areas WHERE country_id=$1 AND code=$${params.length} AND deleted_at IS NULL)`,
      );
    }
    return this.page(country, filters, params, query.offset, query.limit);
  }
  async getArea(code: string, areaCode: string) {
    const country = await this.country(code);
    const rows = await this.repo.query(
      `WITH RECURSIVE lineage AS (SELECT a.*, 0 AS distance FROM address.address_areas a WHERE a.country_id=$1 AND a.code=$2 AND a.deleted_at IS NULL UNION ALL SELECT p.*, l.distance + 1 FROM address.address_areas p JOIN lineage l ON p.id=l.parent_id WHERE p.deleted_at IS NULL) SELECT ${this.repo.areaSelect()}, l.distance FROM lineage l JOIN address.address_areas a ON a.id=l.id JOIN address.address_area_types t ON t.id=a.area_type_id JOIN address.address_countries c ON c.id=a.country_id LEFT JOIN address.address_areas p ON p.id=a.parent_id ORDER BY l.distance DESC`,
      [country.id, areaCode],
    );
    if (!rows.length) throw new NotFoundException('Area not found');
    return {
      ...mapAddressArea(rows[rows.length - 1]),
      ancestors: rows.slice(0, -1).map(mapAddressArea),
    };
  }
  private async page(
    country: any,
    filters: string[],
    params: any[],
    offset: number,
    limit: number,
  ) {
    const where = filters.join(' AND ');
    const pageParams = [...params, limit + 1, offset];
    const rows = await this.repo.query(
      `SELECT ${this.repo.areaSelect()} FROM address.address_areas a JOIN address.address_area_types t ON t.id=a.area_type_id JOIN address.address_countries c ON c.id=a.country_id LEFT JOIN address.address_areas p ON p.id=a.parent_id WHERE ${where} ORDER BY a.hierarchy, a.value, a.code LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
      pageParams,
    );
    const hasMore = rows.length > limit;
    return {
      items: rows.slice(0, limit).map(mapAddressArea),
      nextOffset: hasMore ? offset + limit : null,
    };
  }
}
