import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../../infrastructure/database';

@Injectable()
export class HealthService {
  constructor(private readonly database: DatabaseService) {}

  async check() {
    try {
      await this.database.getDataSource().query('SELECT 1');
      return {
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        checks: {
          process: 'ok',
          database: 'ok',
        },
      };
    } catch {
      throw new ServiceUnavailableException({
        message: 'Database health check failed.',
        status: 'error',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        checks: {
          process: 'ok',
          database: 'error',
        },
      });
    }
  }
}
