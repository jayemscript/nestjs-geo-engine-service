import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodingOperation, GeocodingProvider, ProviderData, ProviderExecution, ProviderRequest, StandardAddressResult, StandardOffsetState, StandardTimezone, StandardTimezoneTransition, emptyAddress } from '../../common/providers';

@Injectable()
export class GeoapifyProvider implements GeocodingProvider {
  readonly name = 'geoapify';
  private readonly apiKey: string;

  constructor(config: ConfigService) {
    const configured = config.get<string>('GEOAPIFY_API_KEY')?.trim() ?? '';
    this.apiKey = configured.toLowerCase() === 'your_api_key' ? '' : configured;
  }

  hasApiKey(): boolean { return this.apiKey.length > 0; }

  supports(_operation: GeocodingOperation): boolean { return true; }

  async execute(request: ProviderRequest): Promise<ProviderExecution> {
    if (!this.hasApiKey()) throw Object.assign(new Error('Geoapify API key is missing'), { code: 'PROVIDER_KEY_MISSING', status: 503 });
    const url = new URL('https://api.geoapify.com/v1/' + this.endpoint(request));
    url.searchParams.set('apiKey', this.apiKey);
    if (request.operation === 'forward' || request.operation === 'address-autocomplete') {
      url.searchParams.set('text', request.query);
      url.searchParams.set('format', 'geojson');
      url.searchParams.set('limit', String(request.limit));
      if (request.countryCode) url.searchParams.set('filter', `countrycode:${request.countryCode.toLowerCase()}`);
      if (request.operation === 'forward') url.searchParams.set('bias', 'countrycode:none');
    } else if (request.operation === 'reverse') {
      url.searchParams.set('lat', String(request.latitude));
      url.searchParams.set('lon', String(request.longitude));
      url.searchParams.set('format', 'geojson');
      url.searchParams.set('limit', String(request.limit));
    } else if (request.operation === 'ip') {
      url.searchParams.set('ip', request.ip);
    } else if (request.operation === 'timezone') {
      url.searchParams.set('lat', String(request.latitude));
      url.searchParams.set('lon', String(request.longitude));
      url.searchParams.set('at', request.at);
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const payload = await response.json().catch(() => ({})) as any;
    if (response.status === 401 || response.status === 403) throw Object.assign(new Error('Geoapify rejected its API key'), { code: 'PROVIDER_KEY_INVALID', status: 503 });
    if (!response.ok) throw Object.assign(new Error('Geoapify request failed'), { status: response.status });
    if (request.operation === 'ip') return { data: this.normalizeIp(payload), raw_response_provider: payload };
    if (request.operation === 'timezone') return { data: this.normalizeTimezone(payload, request), raw_response_provider: payload };
    if (!Array.isArray(payload.features)) throw Object.assign(new Error('Malformed Geoapify response'), { status: 502 });
    return { data: { results: payload.features.map((feature: any, index: number) => this.normalizeAddress(feature, index + 1)) }, raw_response_provider: payload };
  }

  private endpoint(request: ProviderRequest): string {
    if (request.operation === 'forward') return 'geocode/search';
    if (request.operation === 'reverse') return 'geocode/reverse';
    if (request.operation === 'address-autocomplete') return 'geocode/autocomplete';
    if (request.operation === 'ip') return 'ipinfo';
    return 'timezone';
  }

  private normalizeAddress(feature: any, rank: number): StandardAddressResult {
    const p = feature?.properties ?? {};
    const c = feature?.geometry?.coordinates;
    const text = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null;
    const address = emptyAddress();
    Object.assign(address, { houseNumber: text(p.housenumber), street: text(p.street), district: text(p.district) ?? text(p.suburb),
      city: text(p.city), county: text(p.county), state: text(p.state), postcode: text(p.postcode),
      country: text(p.country), countryCode: text(p.country_code)?.toUpperCase() ?? null });
    return { name: text(p.name), formattedAddress: text(p.formatted), latitude: Array.isArray(c) && Number.isFinite(c[1]) ? c[1] : null,
      longitude: Array.isArray(c) && Number.isFinite(c[0]) ? c[0] : null, address,
      match: { rank, confidence: typeof p.rank?.confidence === 'number' ? p.rank.confidence : null, level: text(p.result_type) ?? text(p.rank?.match_type), coordinateMethod: null } };
  }

  private normalizeIp(p: any): ProviderData {
    const text = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : null;
    return { ip: text(p.ip), country: text(p.country?.name), countryCode: text(p.country?.iso_code)?.toUpperCase() ?? null,
      region: text(p.state?.name), city: text(p.city?.name), latitude: Number.isFinite(p.location?.latitude) ? p.location.latitude : null,
      longitude: Number.isFinite(p.location?.longitude) ? p.location.longitude : null };
  }

  private normalizeTimezone(p: any, request: Extract<ProviderRequest, { operation: 'timezone' }>): ProviderData {
    if (!Array.isArray(p.timezones)) throw Object.assign(new Error('Malformed Geoapify response'), { status: 502 });
    const state = (value: any): StandardOffsetState => ({ type: value?.type ?? null, utcOffset: value?.utc_offset ?? null,
      offsetSeconds: Number.isFinite(value?.offset_seconds) ? value.offset_seconds : null, abbreviation: value?.abbreviation ?? null });
    const timezones: StandardTimezone[] = p.timezones.map((zone: any) => {
      const next = zone?.next_transition;
      const transition: StandardTimezoneTransition | null = next ? { at: next.at ?? null, kind: next.kind ?? null,
        offsetChangeSeconds: Number.isFinite(next.offset_change_seconds) ? next.offset_change_seconds : null,
        before: state(next.before), after: state(next.after) } : null;
      return { name: zone?.name ?? null, type: zone?.type ?? null, utcOffset: zone?.utc_offset ?? null,
        offsetSeconds: Number.isFinite(zone?.offset_seconds) ? zone.offset_seconds : null, abbreviation: zone?.abbreviation ?? null,
        localTime: zone?.local_time ?? null, nextTransition: transition };
    });
    return { latitude: request.latitude, longitude: request.longitude, at: p.at ?? request.at, tzdbVersion: p.tzdb_version ?? null, timezones };
  }
}
