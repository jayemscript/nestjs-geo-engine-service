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
import { ROUTE_PLANNER_RATE_LIMIT, RateLimit } from '../../rate-limiter';
import { OptimizeRoutePlanDto } from '../dto/optimize-route-plan.dto';
import { RoutePlannerExecutionService } from '../services/route-planner-execution.service';

type AuthenticatedRequest = Request & { geoEngineApplicationId: string };

@ApiTags('Route Planner')
@Controller('route-planner')
export class RoutePlannerController {
  constructor(private readonly planner: RoutePlannerExecutionService) {}

  @Post('optimize')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit(ROUTE_PLANNER_RATE_LIMIT)
  @ApiOperation({
    summary: 'Optimize a generic agent and task schedule',
    description: 'Returns a proposed assignment and ordered work plan. It does not dispatch agents or mutate caller data.',
  })
  @ApiHeader({
    name: 'x-app-id',
    required: true,
    description: 'Slug for any registered Geo Engine consuming project.',
    example: 'my-project',
  })
  @ApiHeader({
    name: 'x-api-key',
    required: true,
    description: 'Credential issued to the registered consuming project.',
  })
  @ApiHeader({
    name: 'x-provider-key',
    required: false,
    description: 'Selects an enabled planner provider by name.',
    example: 'geoapify',
  })
  @ApiResponse({
    status: 200,
    description: 'A complete, partial, or explicitly unassigned proposed plan.',
    schema: {
      example: {
        data: {
          status: 'complete',
          agentPlans: [{
            agentId: 'agent-1',
            distanceMeters: 3627,
            travelSeconds: 482,
            elapsedSeconds: 782,
            actions: [
              {
                kind: 'start',
                location: { latitude: 14.536, longitude: 121.024 },
                arrivalAt: '2027-01-01T09:00:00.000Z',
                serviceStartsAt: '2027-01-01T09:00:00.000Z',
                departsAt: '2027-01-01T09:00:00.000Z',
              },
              {
                kind: 'pickup',
                taskId: 'order-1',
                location: { latitude: 14.54, longitude: 121.03 },
                arrivalAt: '2027-01-01T09:06:00.000Z',
                serviceStartsAt: '2027-01-01T09:06:00.000Z',
                departsAt: '2027-01-01T09:07:00.000Z',
              },
              {
                kind: 'delivery',
                taskId: 'order-1',
                location: { latitude: 14.55, longitude: 121.04 },
                arrivalAt: '2027-01-01T09:13:00.000Z',
                serviceStartsAt: '2027-01-01T09:13:00.000Z',
                departsAt: '2027-01-01T09:14:00.000Z',
              },
            ],
          }],
          unusedAgentIds: [],
          unassignedTasks: [],
        },
        meta: {
          provider: 'geoapify',
          profileRevision: 'geoapify-routing-v1',
          computedAt: '2027-01-01T08:55:00.000Z',
          freshUntil: null,
          attribution: '© Geoapify · © OpenStreetMap contributors',
        },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'The request or provider selector is invalid.' })
  @ApiUnprocessableEntityResponse({ description: 'The plan has invalid constraints or exceeds a configured limit.' })
  optimize(
    @Req() request: AuthenticatedRequest,
    @Body() body: OptimizeRoutePlanDto,
  ) {
    const provider = request.headers['x-provider-key'];
    if (provider !== undefined && typeof provider !== 'string') {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested planner provider selector is invalid.',
      });
    }
    return this.planner.optimize(
      request.geoEngineApplicationId,
      body,
      typeof provider === 'string' ? provider : undefined,
    );
  }
}

