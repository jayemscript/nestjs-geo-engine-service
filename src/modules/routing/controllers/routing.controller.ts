import {
  BadRequestException,
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { RateLimit, ROUTING_RATE_LIMIT } from '../../rate-limiter';
import { CalculateRouteDto } from '../dto/calculate-route.dto';
import { RoutingExecutionService } from '../services/routing-execution.service';

type AuthenticatedRequest = Request & { geoEngineApplicationId: string };

@ApiTags('Routing')
@Controller('routing')
export class RoutingController {
  constructor(private readonly routing: RoutingExecutionService) {}

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit(ROUTING_RATE_LIMIT)
  @ApiOperation({
    summary: 'Calculate an ordered road route',
    description:
      'Estimates distance and travel time over the provider road network. Interior waypoints are fixed stopovers.',
  })
  @ApiHeader({
    name: 'x-app-id',
    required: true,
    description: 'Registered Geo Engine application slug.',
    example: 'postman',
  })
  @ApiHeader({
    name: 'x-api-key',
    required: true,
    description: 'Application credential issued by Geo Engine.',
  })
  @ApiHeader({
    name: 'x-provider-key',
    required: false,
    description: 'Pins the operation to an enabled route provider.',
    example: 'geoapify',
  })
  @ApiResponse({
    status: 200,
    description: 'A route with ordered geometry, legs, travel estimates, and attribution.',
    schema: {
      example: {
        data: {
          distanceMeters: 4820,
          durationSeconds: 930,
          geometry: {
            type: 'MultiLineString',
            coordinates: [
              [[121.024, 14.536], [121.03, 14.54]],
              [[121.03, 14.54], [121.039, 14.546]],
            ],
          },
          waypoints: [
            { inputIndex: 0, requested: { latitude: 14.536, longitude: 121.024 }, snapped: { latitude: 14.5362, longitude: 121.0241 } },
            { inputIndex: 1, requested: { latitude: 14.54, longitude: 121.03 } },
            { inputIndex: 2, requested: { latitude: 14.546, longitude: 121.039 }, snapped: { latitude: 14.5461, longitude: 121.0391 } },
          ],
          legs: [
            {
              distanceMeters: 2100,
              durationSeconds: 390,
              geometryPartIndex: 0,
              steps: [{ instruction: 'Continue onto the next road', distanceMeters: 160, durationSeconds: 36, fromIndex: 0, toIndex: 1 }],
            },
            { distanceMeters: 2720, durationSeconds: 540, geometryPartIndex: 1, steps: [] },
          ],
        },
        meta: {
          provider: 'geoapify',
          profileRevision: 'geoapify-routing-v1',
          computedAt: '2027-01-01T10:00:00.000Z',
          freshUntil: null,
          attribution: '© Geoapify · © OpenStreetMap contributors',
        },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'The request or provider selector is invalid.' })
  @ApiUnprocessableEntityResponse({ description: 'The requested provider capability or route is unavailable.' })
  calculate(
    @Req() request: AuthenticatedRequest,
    @Body() body: CalculateRouteDto,
  ) {
    const provider = request.headers['x-provider-key'];
    if (provider !== undefined && typeof provider !== 'string') {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested routing provider selector is invalid.',
      });
    }
    return this.routing.calculate(
      request.geoEngineApplicationId,
      body,
      typeof provider === 'string' ? provider : undefined,
    );
  }
}
