import { Injectable } from '@nestjs/common';
import { AddressSearchRequest } from '../../../common/providers';
import { ProviderRoutingService } from './provider-routing.service';
@Injectable()
export class AddressAutocompleteService {
  constructor(private readonly routing: ProviderRoutingService) {}
  execute(request: AddressSearchRequest, provider?: string) { return this.routing.execute(request, provider); }
}
