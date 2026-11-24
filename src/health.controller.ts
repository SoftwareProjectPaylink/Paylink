import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  /** Liveness check used by Docker, CI and the final deployment. */
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'paylink',
      dbConfigured: Boolean(process.env.DATABASE_URL),
    };
  }
}
