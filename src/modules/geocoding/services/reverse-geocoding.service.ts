import { Injectable } from '@nestjs/common';
import { ProviderRoutingService } from './provider-routing.service';
import { ReverseGeocodingRequest } from '../../../common/providers';
@Injectable()
export class ReverseGeocodingService {
  constructor(private readonly routing: ProviderRoutingService) {}
  execute(request: ReverseGeocodingRequest, provider?: string) { return this.routing.execute(request, provider); }
}
