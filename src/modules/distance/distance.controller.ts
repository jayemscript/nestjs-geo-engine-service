import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { DISTANCE_RATE_LIMIT, RateLimit } from '../rate-limiter';
import {
  BatchDistanceDto,
  CalculateDistanceDto,
  CoordinatePairDto,
  DistanceDestinationDto,
  NearestDistanceDto,
  WithinRadiusDto,
} from './distance.dto';
import { DistanceService } from './distance.service';

@ApiTags('Distance')
@ApiHeader({ name: 'x-app-id', required: true, description: 'Registered consuming application slug.' })
@ApiHeader({ name: 'x-api-key', required: true, description: 'Credential issued to the consuming application.' })
@ApiOkResponse({ description: 'The calculation completed successfully.' })
@ApiBadRequestResponse({ description: 'The request is invalid or the calculation has no unique result.' })
@ApiTooManyRequestsResponse({ description: 'The application or client IP has reached a request limit.' })
@RateLimit(DISTANCE_RATE_LIMIT)
@Controller('distance')
export class DistanceController {
  constructor(private readonly distances: DistanceService) {}

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate the great-circle distance between two coordinates' })
  calculate(@Body() body: CalculateDistanceDto) {
    return this.distances.calculate(body);
  }

  @Post('batch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate distances for multiple coordinate pairs' })
  batch(@Body() body: BatchDistanceDto) {
    return this.distances.batch(body);
  }

  @Post('nearest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rank candidate coordinates by distance from an origin' })
  nearest(@Body() body: NearestDistanceDto) {
    return this.distances.nearest(body);
  }

  @Post('within-radius')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Find candidate coordinates within an inclusive radius' })
  withinRadius(@Body() body: WithinRadiusDto) {
    return this.distances.withinRadius(body);
  }

  @Post('bearing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate the initial bearing clockwise from true north' })
  bearing(@Body() body: CoordinatePairDto) {
    return this.distances.bearing(body);
  }

  @Post('destination')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Project a coordinate along a bearing for a given distance' })
  destination(@Body() body: DistanceDestinationDto) {
    return this.distances.destination(body);
  }

  @Post('midpoint')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Find the midpoint along the shortest great-circle path' })
  midpoint(@Body() body: CoordinatePairDto) {
    return this.distances.midpoint(body);
  }
}
