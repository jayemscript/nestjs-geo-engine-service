import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { GEOFENCING_RATE_LIMIT, RateLimit } from '../rate-limiter';
import { GeofencingCheckDto, GeofencingMatchDto } from './geofencing.dto';
import { GeofencingService } from './geofencing.service';

@ApiTags('Geofencing')
@ApiHeader({ name: 'x-app-id', required: true, description: 'Registered consuming application slug.' })
@ApiHeader({ name: 'x-api-key', required: true, description: 'Credential issued to the consuming application.' })
@ApiOkResponse({ description: 'The geofence check completed successfully.' })
@ApiBadRequestResponse({ description: 'The point, geometry, or zone list is invalid.' })
@ApiUnauthorizedResponse({ description: 'The application credentials are missing or invalid.' })
@ApiTooManyRequestsResponse({ description: 'The application or client IP has reached a request limit.' })
@RateLimit(GEOFENCING_RATE_LIMIT)
@Controller('geofencing')
export class GeofencingController {
  constructor(private readonly geofencing: GeofencingService) {}

  @Post('check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check whether a point is inside a bounding box or GeoJSON polygon' })
  check(@Body() body: GeofencingCheckDto) {
    return this.geofencing.check(body);
  }

  @Post('match')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Find which supplied zones contain a point' })
  match(@Body() body: GeofencingMatchDto) {
    return this.geofencing.match(body);
  }
}
