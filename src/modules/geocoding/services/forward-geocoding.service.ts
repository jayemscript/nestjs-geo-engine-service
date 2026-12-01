import { Injectable } from '@nestjs/common';
import { ProviderRoutingService } from './provider-routing.service';
import { AddressSearchRequest } from '../../../common/providers';
@Injectable()
export class ForwardGeocodingService {
  constructor(private readonly routing: ProviderRoutingService) {}
  execute(request: AddressSearchRequest, provider?: string) { return this.routing.execute(request, provider); }
}
