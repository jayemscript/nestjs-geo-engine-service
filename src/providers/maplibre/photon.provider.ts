import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeocodingOperation, GeocodingProvider, ProviderExecution, ProviderRequest, StandardAddressResult, emptyAddress } from '../../common/providers';

const PHOTON_REQUEST_TIMEOUT_MS = 10_000;

@Injectable()
export class PhotonProvider implements GeocodingProvider {
  readonly name = 'photon-komoot';
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.baseUrl = (config.get<string>('PHOTON_BASE_URL') || 'https://photon.komoot.io').replace(/\/$/, '');
  }

  supports(operation: GeocodingOperation): boolean {
    return operation === 'forward' || operation === 'reverse' || operation === 'address-autocomplete';
  }

  async execute(request: ProviderRequest): Promise<ProviderExecution> {
    if (request.operation === 'ip' || request.operation === 'timezone') throw new Error('Unsupported Photon operation');
    const url = new URL(this.baseUrl + (request.operation === 'reverse' ? '/reverse' : '/api'));
    if (request.operation === 'reverse') {
      url.searchParams.set('lat', String(request.latitude));
      url.searchParams.set('lon', String(request.longitude));
      url.searchParams.set('limit', String(request.limit));
    } else {
      url.searchParams.set('q', request.query);
      url.searchParams.set('limit', String(request.limit));
      if (request.countryCode) url.searchParams.set('countrycode', request.countryCode);
    }
    const response = await fetch(url, {
      headers: { Accept: 'application/geo+json, application/json' },
      signal: AbortSignal.timeout(PHOTON_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw Object.assign(new Error('Photon request failed'), { status: response.status });
    const payload = await response.json() as { features?: any[] };
    if (!Array.isArray(payload.features)) throw Object.assign(new Error('Malformed Photon response'), { status: 502 });
    const results = payload.features.map((feature, index) => this.normalize(feature, index + 1));
    return { data: { results }, raw_response_provider: payload };
  }

  private normalize(feature: any, rank: number): StandardAddressResult {
    const properties = feature?.properties ?? {};
    const coordinates = feature?.geometry?.coordinates;
    const longitude = Array.isArray(coordinates) && Number.isFinite(coordinates[0]) ? coordinates[0] : null;
    const latitude = Array.isArray(coordinates) && Number.isFinite(coordinates[1]) ? coordinates[1] : null;
    const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
    const name = text(properties.name);
    const address = emptyAddress();
    Object.assign(address, {
      houseNumber: text(properties.housenumber), street: text(properties.street), district: text(properties.district),
      city: text(properties.city), county: text(properties.county), state: text(properties.state), postcode: text(properties.postcode),
      country: text(properties.country), countryCode: text(properties.countrycode)?.toUpperCase() ?? null,
    });
    const formattedAddress = [name, address.street && address.houseNumber ? `${address.street} ${address.houseNumber}` : address.street,
      address.city, address.state, address.postcode, address.country].filter((value, index, values) => value && values.indexOf(value) === index).join(', ') || null;
    return { name, formattedAddress, latitude, longitude, address, match: { rank, confidence: null, level: text(properties.osm_value) ?? text(properties.type), coordinateMethod: null } };
  }
}
