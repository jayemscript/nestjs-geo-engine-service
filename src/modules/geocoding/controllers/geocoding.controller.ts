import { BadRequestException, Controller, Get, Headers, Query } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AddressSearchRequest, IpGeocodingRequest, ReverseGeocodingRequest, TimezoneGeocodingRequest } from '../../../common/providers';
import { AddressAutocompleteService } from '../services/address-autocomplete.service';
import { ForwardGeocodingService } from '../services/forward-geocoding.service';
import { IpGeocodingService } from '../services/ip-geocoding.service';
import { ReverseGeocodingService } from '../services/reverse-geocoding.service';
import { TimezoneGeocodingService } from '../services/timezone-geocoding.service';
import { AddressSearchDto, AutocompleteDto, IpGeocodingDto, ReverseGeocodingDto, TimezoneGeocodingDto } from '../dto/geocoding.dto';

@ApiTags('Geocoding')
@ApiHeader({ name: 'x-provider-key', required: false, description: 'Provider selector: geoapify, photon-komoot, or maplibre. This is not the provider API secret.' })
@ApiHeader({ name: 'x-provide-key', required: false, description: 'Deprecated alias for x-provider-key.' })
@Controller('geocoding')
export class GeocodingController {
  constructor(private readonly forward: ForwardGeocodingService, private readonly reverse: ReverseGeocodingService,
    private readonly autocomplete: AddressAutocompleteService, private readonly ip: IpGeocodingService, private readonly timezone: TimezoneGeocodingService) {}

  @Get('forward') @ApiOperation({ summary: 'Convert an address or place into coordinates' })
  forwardGeocode(@Query() query: AddressSearchDto, @Headers('x-provider-key') provider?: string, @Headers('x-provide-key') legacyProvider?: string) {
    return this.forward.execute(this.addressRequest('forward', query), provider ?? legacyProvider);
  }
  @Get('reverse') @ApiOperation({ summary: 'Find addresses or places near coordinates' })
  reverseGeocode(@Query() query: ReverseGeocodingDto, @Headers('x-provider-key') provider?: string, @Headers('x-provide-key') legacyProvider?: string) {
    const request: ReverseGeocodingRequest = { operation: 'reverse', latitude: query.lat, longitude: query.lon, limit: query.limit };
    return this.reverse.execute(request, provider ?? legacyProvider);
  }
  @Get('address-autocomplete') @ApiOperation({ summary: 'Suggest full street and building addresses' })
  addressAutocomplete(@Query() query: AutocompleteDto, @Headers('x-provider-key') provider?: string, @Headers('x-provide-key') legacyProvider?: string) {
    return this.autocomplete.execute(this.addressRequest('address-autocomplete', query), provider ?? legacyProvider);
  }
  @Get('ip') @ApiOperation({ summary: 'Estimate location from an IPv4 or IPv6 address' })
  ipGeocode(@Query() query: IpGeocodingDto, @Headers('x-provider-key') provider?: string, @Headers('x-provide-key') legacyProvider?: string) {
    const request: IpGeocodingRequest = { operation: 'ip', ip: query.ip };
    return this.ip.execute(request, provider ?? legacyProvider);
  }
  @Get('timezone') @ApiOperation({ summary: 'Get timezone, offset, and local time at coordinates' })
  timezoneGeocode(@Query() query: TimezoneGeocodingDto, @Headers('x-provider-key') provider?: string, @Headers('x-provide-key') legacyProvider?: string) {
    const instant = Date.parse(query.at);
    if (!Number.isFinite(instant) || instant < Date.parse('2025-01-01T00:00:00Z') || instant > Date.parse('2031-12-31T23:59:59Z')) {
      throw new BadRequestException({ code: 'TIMEZONE_DATE_UNSUPPORTED', message: 'The timezone date must be within Geoapify supported range, 2025-01-01 through 2031-12-31 UTC.' });
    }
    const request: TimezoneGeocodingRequest = { operation: 'timezone', latitude: query.lat, longitude: query.lon, at: query.at };
    return this.timezone.execute(request, provider ?? legacyProvider);
  }
  private addressRequest(operation: 'forward' | 'address-autocomplete', query: AddressSearchDto): AddressSearchRequest {
    return { operation, query: query.q, countryCode: query.countryCode ?? null, limit: query.limit };
  }
}
