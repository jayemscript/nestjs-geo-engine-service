export const addressAreaSelect = `a.id, a.code, t.key, a.hierarchy, a.value, c.name AS country, c.country_code AS "countryCode", p.code AS "parentCode"`;

export function mapAddressArea(row: Record<string, any>) {
  return {
    id: row.id,
    code: row.code,
    key: row.key,
    hierarchy: row.hierarchy,
    value: row.value,
    country: row.country,
    countryCode: row.countryCode,
    parentCode: row.parentCode ?? null,
  };
}
