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
import { ROUTE_MATRIX_RATE_LIMIT, RateLimit } from '../../rate-limiter';
import { CalculateRouteMatrixDto } from '../dto/calculate-route-matrix.dto';
import { RouteMatrixExecutionService } from '../services/route-matrix-execution.service';

type AuthenticatedRequest = Request & { geoEngineApplicationId: string };

@ApiTags('Route Matrix')
@Controller('route-matrix')
export class RouteMatrixController {
  constructor(private readonly matrices: RouteMatrixExecutionService) {}

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @RateLimit(ROUTE_MATRIX_RATE_LIMIT)
  @ApiOperation({
    summary: 'Calculate a directed road distance and time matrix',
    description: 'Returns one row for each source and one column for each target in the submitted order.',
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
    description: 'Selects an enabled matrix provider by name.',
    example: 'geoapify',
  })
  @ApiResponse({
    status: 200,
    description: 'A complete matrix with ordered axes, cells and provider attribution.',
    schema: {
      example: {
        data: {
          sourceCount: 2,
          targetCount: 1,
          sources: [
            { inputIndex: 0, requested: { latitude: 14.536, longitude: 121.024 } },
            { inputIndex: 1, requested: { latitude: 14.54, longitude: 121.039 } },
          ],
          targets: [{ inputIndex: 0, requested: { latitude: 14.546, longitude: 121.03 } }],
          cells: [[
            { sourceIndex: 0, targetIndex: 0, status: 'reachable', distanceMeters: 4820, durationSeconds: 930 },
          ], [
            { sourceIndex: 1, targetIndex: 0, status: 'unreachable', distanceMeters: null, durationSeconds: null },
          ]],
        },
        meta: {
          provider: 'geoapify',
          profileRevision: 'geoapify-routing-v1',
          computedAt: '2027-01-01T10:00:00.000Z',
          freshUntil: '2027-01-01T11:00:00.000Z',
          attribution: '© Geoapify · © OpenStreetMap contributors',
        },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'The request or provider selector is invalid.' })
  @ApiUnprocessableEntityResponse({ description: 'The matrix exceeds a configured limit or provider capability.' })
  calculate(
    @Req() request: AuthenticatedRequest,
    @Body() body: CalculateRouteMatrixDto,
  ) {
    const provider = request.headers['x-provider-key'];
    if (provider !== undefined && typeof provider !== 'string') {
      throw new BadRequestException({
        code: 'UNKNOWN_PROVIDER',
        message: 'The requested matrix provider selector is invalid.',
      });
    }
    return this.matrices.calculate(
      request.geoEngineApplicationId,
      body,
      typeof provider === 'string' ? provider : undefined,
    );
  }
}
