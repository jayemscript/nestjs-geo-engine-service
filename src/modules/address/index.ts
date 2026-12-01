import { Module } from '@nestjs/common';
import { AddressController } from './controllers/address.controller';
import { AddressReadService, ListCountriesService } from './services/list-countries.service';
import { AddressRepository } from './repositories/address.repository';

@Module({ controllers: [AddressController], providers: [AddressRepository, ListCountriesService, AddressReadService] })
export class AddressModule {}
