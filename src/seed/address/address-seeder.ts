import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DataSource, QueryRunner } from 'typeorm';

type Row = Record<string, string | number>;
type AreaInput = {
  key: string;
  value: string;
  localCode: string;
  scheme: string;
  psgc?: string;
  parentCode?: string;
  parentKey?: string;
};
type AreaRecord = {
  id: string;
  code: string;
  areaTypeId: string;
  parentId: string | null;
  hierarchy: number;
  value: string;
  key: string;
  localCode: string;
  scheme: string;
  psgc?: string;
};

const SOURCE = 'isaacdarcilla/philippine-addresses';
const BATCH_SIZE = 500;

async function json(name: string): Promise<Row[]> {
  return JSON.parse(await readFile(join(__dirname, 'json', `${name}.json`), 'utf8'));
}

function makeInputs(
  regions: Row[],
  provinces: Row[],
  cities: Row[],
  barangays: Row[],
): AreaInput[] {
  const inputs: AreaInput[] = [];
  for (const row of regions) {
    inputs.push({ key: 'region', value: String(row.region_name), localCode: String(row.region_code), scheme: 'region_code', psgc: String(row.psgc_code) });
  }
  for (const row of provinces) {
    if (row.province_code === '1339') continue;
    inputs.push({
      key: row.region_code === '13' ? 'district' : 'province',
      value: String(row.province_name),
      localCode: String(row.province_code),
      scheme: 'province_code',
      psgc: String(row.psgc_code),
      parentCode: String(row.region_code),
      parentKey: 'region',
    });
  }
  inputs.push({ key: 'city', value: 'City of Manila', localCode: '1339', scheme: 'province_code', psgc: '133900000', parentCode: '13', parentKey: 'region' });
  for (const row of cities) {
    inputs.push({
      key: row.province_code === '1339' ? 'district' : 'city',
      value: String(row.city_name),
      localCode: String(row.city_code),
      scheme: 'city_code',
      psgc: String(row.psgc_code),
      parentCode: String(row.province_code),
      parentKey: row.province_code === '1339' ? 'city' : row.region_desc === '13' ? 'district' : 'province',
    });
  }
  for (const row of barangays) {
    const value = String(row.brgy_name).trim();
    if (!value) {
      console.warn(`Skipping unnamed barangay ${row.brgy_code}`);
      continue;
    }
    inputs.push({ key: 'barangay', value, localCode: String(row.brgy_code), scheme: 'brgy_code', parentCode: String(row.city_code), parentKey: row.province_code === '1339' ? 'district' : 'city' });
  }
  return inputs;
}

async function insertBatch(
  runner: QueryRunner,
  table: string,
  columns: string[],
  rows: unknown[][],
  conflictSql: string,
): Promise<void> {
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const values: unknown[] = [];
    const tuples = batch.map((row) => {
      const placeholders = row.map((value) => {
        values.push(value);
        return `$${values.length}`;
      });
      return `(${placeholders.join(',')})`;
    });
    await runner.query(
      `INSERT INTO ${table} (${columns.join(',')}) VALUES ${tuples.join(',')} ${conflictSql}`,
      values,
    );
  }
}

export async function seedPhilippineAddresses(dataSource: DataSource): Promise<void> {
  const [regions, provinces, cities, barangays] = await Promise.all(
    ['region', 'province', 'city', 'barangay'].map(json),
  );
  const inputs = makeInputs(regions, provinces, cities, barangays);
  const runner = dataSource.createQueryRunner();
  await runner.connect();

  try {
    await runner.startTransaction();
    await runner.query(`SELECT pg_advisory_xact_lock(hashtext('address-seed-PH'))`);
    const [country] = await runner.query(
      `INSERT INTO address.address_countries(country_code,name) VALUES ('PH','Philippines') ON CONFLICT(country_code) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
    );
    const countryId = country.id as string;

    const typeIds = new Map<string, string>();
    for (const key of ['region', 'province', 'city', 'district', 'barangay']) {
      const [type] = await runner.query(
        `INSERT INTO address.address_area_types(country_id,key) VALUES ($1,$2) ON CONFLICT(country_id,key) DO UPDATE SET key=EXCLUDED.key RETURNING id`,
        [countryId, key],
      );
      typeIds.set(key, type.id as string);
    }

    const existingCodes = await runner.query(
      `SELECT x.scheme, x.legacy_code AS "legacyCode", a.id, a.code FROM address.address_area_external_codes x JOIN address.address_areas a ON a.id=x.area_id WHERE x.country_id=$1 AND x.source=$2`,
      [countryId, SOURCE],
    );
    const existingByExternalCode = new Map<string, { id: string; code: string }>();
    for (const row of existingCodes) {
      existingByExternalCode.set(`${row.scheme}\u0000${row.legacyCode}`, { id: row.id, code: row.code });
    }

    const newInputs = inputs.filter(
      (input) => !existingByExternalCode.has(`${input.scheme}\u0000${input.localCode}`),
    );
    const generatedSequenceValues = newInputs.length
      ? await runner.query(
          `SELECT nextval('address.address_area_code_seq') AS value FROM generate_series(1, $1) AS sequence_rows(n) ORDER BY n`,
          [newInputs.length],
        )
      : [];
    let newCodeIndex = 0;
    const idsByKey = new Map<string, string>();
    const areas: AreaRecord[] = [];

    for (const input of inputs) {
      const parentKey = input.parentKey ?? (input.key === 'province' ? 'region' : 'city');
      const parentId = input.parentCode
        ? idsByKey.get(`${parentKey}\u0000${input.parentCode}`)
        : null;
      if (input.parentCode && !parentId) {
        throw new Error(`Missing parent ${input.parentCode} for ${input.localCode}`);
      }
      const existing = existingByExternalCode.get(`${input.scheme}\u0000${input.localCode}`);
      const sequenceValue = existing ? null : generatedSequenceValues[newCodeIndex++].value;
      const id = existing?.id ?? randomUUID();
      const code = existing?.code ?? `PH-${String(sequenceValue).padStart(6, '0')}`;
      const hierarchy = input.key === 'region' ? 1 : parentKey === 'region' ? 2 : input.key === 'barangay' ? 4 : 3;
      areas.push({
        id,
        code,
        areaTypeId: typeIds.get(input.key)!,
        parentId: parentId ?? null,
        hierarchy,
        value: input.value,
        key: input.key,
        localCode: input.localCode,
        scheme: input.scheme,
        psgc: input.psgc,
      });
      idsByKey.set(`${input.key}\u0000${input.localCode}`, id);
    }

    await insertBatch(
      runner,
      'address.address_areas',
      ['id', 'country_id', 'area_type_id', 'parent_id', 'hierarchy', 'value', 'code'],
      areas.map((area) => [area.id, countryId, area.areaTypeId, area.parentId, area.hierarchy, area.value, area.code]),
      `ON CONFLICT (id) DO UPDATE SET area_type_id=EXCLUDED.area_type_id, parent_id=EXCLUDED.parent_id, hierarchy=EXCLUDED.hierarchy, value=EXCLUDED.value, updated_at=now()`,
    );
    console.log(`Saved ${areas.length} address areas`);

    const externalCodes: unknown[][] = [];
    for (const area of areas) {
      externalCodes.push([countryId, area.id, SOURCE, area.scheme, area.localCode]);
      if (area.psgc) externalCodes.push([countryId, area.id, SOURCE, 'psgc_code', area.psgc]);
    }
    await insertBatch(
      runner,
      'address.address_area_external_codes',
      ['country_id', 'area_id', 'source', 'scheme', 'legacy_code'],
      externalCodes,
      `ON CONFLICT (country_id, source, scheme, legacy_code) DO UPDATE SET area_id=EXCLUDED.area_id, updated_at=now()`,
    );
    console.log(`Saved ${externalCodes.length} source codes`);

    await runner.commitTransaction();
    console.log('Philippine address seed completed');
  } catch (error) {
    await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
  }
}
