import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AddressAutocompleteDto,
  AddressQueryDto,
} from '../dto/address-query.dto';
import {
  AddressReadService,
  ListCountriesService,
} from '../services/list-countries.service';

@ApiTags('Address')
@Controller('address')
export class AddressController {
  constructor(
    private readonly countries: ListCountriesService,
    private readonly read: AddressReadService,
  ) {}
  @Get('countries')
  @ApiOperation({ summary: 'List countries with seeded address data' })
  countriesList() {
    return this.countries.execute();
  }
  @Get('countries/:countryCode/area-types') areaTypes(
    @Param('countryCode') code: string,
  ) {
    return this.read.areaTypes(code);
  }
  @Get('countries/:countryCode/areas') browse(
    @Param('countryCode') code: string,
    @Query() query: AddressQueryDto,
  ) {
    return this.read.browse(code, query);
  }
  @Get('countries/:countryCode/areas/:code') getArea(
    @Param('countryCode') country: string,
    @Param('code') code: string,
  ) {
    return this.read.getArea(country, code);
  }
  @Get('countries/:countryCode/autocomplete') autocomplete(
    @Param('countryCode') code: string,
    @Query() query: AddressAutocompleteDto,
  ) {
    return this.read.autocomplete(code, query);
  }
}
