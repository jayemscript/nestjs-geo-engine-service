import { Controller, Get } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthService } from './health.service';
import { Public } from '../../guards/public.decorator';
import { HEALTH_RATE_LIMIT, RateLimit } from '../rate-limiter';

@ApiTags('Health')
@ApiHeader({ name: 'rate-limit', required: false, description: 'Optional quota override; accepted only when RATE_LIMITER=true on the server.' })
@ApiHeader({ name: 'rate-time', required: false, description: 'Optional rolling window in seconds (1–300); accepted only when RATE_LIMITER=true on the server.' })
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @Public()
  @RateLimit(HEALTH_RATE_LIMIT)
  @ApiOperation({ summary: 'Check service and database health' })
  check() {
    return this.health.check();
  }
}
