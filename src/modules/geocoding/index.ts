import { Module } from '@nestjs/common';
import { GeocodingController } from './controllers/geocoding.controller';
import { ProviderRoutingService } from './services/provider-routing.service';
import { ForwardGeocodingService } from './services/forward-geocoding.service';
import { ReverseGeocodingService } from './services/reverse-geocoding.service';
import { AddressAutocompleteService } from './services/address-autocomplete.service';
import { IpGeocodingService } from './services/ip-geocoding.service';
import { TimezoneGeocodingService } from './services/timezone-geocoding.service';
import { GeoapifyProvider } from '../../providers/geoapify/geoapify.provider';
import { PhotonProvider } from '../../providers/maplibre/photon.provider';
import { SelfHostedGeocodingProvider } from '../../providers/self-hosted';

@Module({
  controllers: [GeocodingController],
  providers: [ProviderRoutingService, ForwardGeocodingService, ReverseGeocodingService, AddressAutocompleteService, IpGeocodingService, TimezoneGeocodingService, GeoapifyProvider, PhotonProvider, SelfHostedGeocodingProvider],
})
export class GeocodingModule {}
