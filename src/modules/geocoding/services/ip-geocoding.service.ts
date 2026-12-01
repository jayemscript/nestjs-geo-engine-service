import { Injectable } from '@nestjs/common';
import { IpGeocodingRequest } from '../../../common/providers';
import { ProviderRoutingService } from './provider-routing.service';
@Injectable()
export class IpGeocodingService {
  constructor(private readonly routing: ProviderRoutingService) {}
  execute(request: IpGeocodingRequest, provider?: string) { return this.routing.execute(request, provider); }
}
