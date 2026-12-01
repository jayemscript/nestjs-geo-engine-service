import { Injectable } from '@nestjs/common';
import { TimezoneGeocodingRequest } from '../../../common/providers';
import { ProviderRoutingService } from './provider-routing.service';
@Injectable()
export class TimezoneGeocodingService {
  constructor(private readonly routing: ProviderRoutingService) {}
  execute(request: TimezoneGeocodingRequest, provider?: string) { return this.routing.execute(request, provider); }
}
