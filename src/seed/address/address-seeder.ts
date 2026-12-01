import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

type Row = Record<string, string | number>;
type AreaInput = { key: string; value: string; localCode: string; scheme: string; psgc?: string; parentCode?: string; parentKey?: string };

async function json(name: string): Promise<Row[]> {
  return JSON.parse(await readFile(join(__dirname, 'json', `${name}.json`), 'utf8'));
}

export async function seedPhilippineAddresses(dataSource: DataSource): Promise<void> {
  const [regions, provinces, cities, barangays] = await Promise.all(['region', 'province', 'city', 'barangay'].map(json));
  const inputs: AreaInput[] = [];
  for (const r of regions) inputs.push({ key: 'region', value: String(r.region_name), localCode: String(r.region_code), scheme: 'region_code', psgc: String(r.psgc_code) });
  for (const r of provinces) {
    if (r.province_code === '1339') continue;
    const isNcrDistrict = r.region_code === '13';
    inputs.push({ key: isNcrDistrict ? 'district' : 'province', value: String(r.province_name), localCode: String(r.province_code), scheme: 'province_code', psgc: String(r.psgc_code), parentCode: String(r.region_code), parentKey: 'region' });
  }
  inputs.push({ key: 'city', value: 'City of Manila', localCode: '1339', scheme: 'province_code', psgc: '133900000', parentCode: '13', parentKey: 'region' });
  for (const r of cities) inputs.push({ key: r.province_code === '1339' ? 'district' : 'city', value: String(r.city_name), localCode: String(r.city_code), scheme: 'city_code', psgc: String(r.psgc_code), parentCode: String(r.province_code), parentKey: r.province_code === '1339' ? 'city' : 'province' });
  for (const r of barangays) {
    if (!String(r.brgy_name).trim()) { console.warn(`Skipping unnamed barangay ${r.brgy_code}`); continue; }
    inputs.push({ key: 'barangay', value: String(r.brgy_name).trim(), localCode: String(r.brgy_code), scheme: 'brgy_code', parentCode: String(r.city_code) });
  }
  const codesByType: Record<string, Map<string, string>> = { region: new Map(), province: new Map(), city: new Map(), district: new Map(), barangay: new Map() };
  const lock = await dataSource.createQueryRunner();
  await lock.connect();
  try {
    await lock.startTransaction();
    await lock.query(`SELECT pg_advisory_xact_lock(hashtext('address-seed-PH'))`);
    const existing = await lock.query(`INSERT INTO address.address_countries(country_code,name) VALUES ('PH','Philippines') ON CONFLICT(country_code) DO UPDATE SET name=EXCLUDED.name RETURNING id`);
    const countryId = existing[0].id;
    const typeIds = new Map<string,string>();
    for (const key of ['region','province','city','district','barangay']) {
      const rows = await lock.query(`INSERT INTO address.address_area_types(country_id,key) VALUES ($1,$2) ON CONFLICT(country_id,key) DO UPDATE SET key=EXCLUDED.key RETURNING id`, [countryId,key]);
      typeIds.set(key,rows[0].id);
    }
    for (const input of inputs) {
      const parentId = input.parentCode ? codesByType[input.parentKey ?? (input.key === 'province' ? 'region' : input.key === 'barangay' ? 'city' : 'province')].get(input.parentCode) : null;
      if (input.parentCode && !parentId) throw new Error(`Missing parent ${input.parentCode} for ${input.localCode}`);
      const hierarchy = input.key === 'region' ? 1 : input.parentKey === 'region' ? 2 : input.key === 'barangay' ? 4 : 3;
      const external = await lock.query(`SELECT a.id,a.code FROM address.address_area_external_codes x JOIN address.address_areas a ON a.id=x.area_id WHERE x.country_id=$1 AND x.source='isaacdarcilla/philippine-addresses' AND x.scheme=$2 AND x.legacy_code=$3`, [countryId,input.scheme,input.localCode]);
      let areaId: string; let publicCode: string;
      if (external.length) {
        areaId=external[0].id; publicCode=external[0].code;
        await lock.query(`UPDATE address.address_areas SET area_type_id=$1,parent_id=$2,hierarchy=$3,value=$4,updated_at=now() WHERE id=$5`,[typeIds.get(input.key),parentId,hierarchy,input.value,areaId]);
      } else {
        const seq = await lock.query(`SELECT nextval('address.address_area_code_seq') AS value`);
        publicCode = `PH-${String(seq[0].value).padStart(6,'0')}`; areaId=randomUUID();
        await lock.query(`INSERT INTO address.address_areas(id,country_id,area_type_id,parent_id,hierarchy,value,code) VALUES($1,$2,$3,$4,$5,$6,$7)`,[areaId,countryId,typeIds.get(input.key),parentId,hierarchy,input.value,publicCode]);
      }
      codesByType[input.key].set(input.localCode,areaId);
      await lock.query(`INSERT INTO address.address_area_external_codes(country_id,area_id,source,scheme,legacy_code) VALUES($1,$2,'isaacdarcilla/philippine-addresses',$3,$4) ON CONFLICT(country_id,source,scheme,legacy_code) DO NOTHING`,[countryId,areaId,input.scheme,input.localCode]);
      if (input.psgc) await lock.query(`INSERT INTO address.address_area_external_codes(country_id,area_id,source,scheme,legacy_code) VALUES($1,$2,'isaacdarcilla/philippine-addresses','psgc_code',$3) ON CONFLICT(country_id,source,scheme,legacy_code) DO NOTHING`,[countryId,areaId,input.psgc]);
    }
    await lock.commitTransaction();
  } catch (error) { await lock.rollbackTransaction(); throw error; }
  finally { await lock.release(); }
}
