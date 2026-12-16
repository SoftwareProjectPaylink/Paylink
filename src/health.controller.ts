import { Controller, Get, Inject, Optional, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import amqp from 'amqplib';
import { PG_POOL } from './common/db/db.tokens';

@Controller('health')
export class HealthController {
  constructor(
    @Optional() @Inject(PG_POOL) private readonly db?: Pool,
  ) {}

  /** Liveness check used by Docker, CI and the final deployment. */
  @Get()
  async check() {
    const failed: string[] = [];

    if (!this.db) {
      failed.push('database');
    } else {
      try {
        await this.db.query('SELECT 1');
      } catch {
        failed.push('database');
      }
    }

    if (process.env.PAYLINK_USE_BROKER === 'true') {
      try {
        await this.checkRabbitMq();
      } catch {
        failed.push('rabbitmq');
      }
    }

    if (failed.length) {
      throw new ServiceUnavailableException({
        status: 'unhealthy',
        service: 'paylink',
        failed,
      });
    }

    return {
      status: 'ok',
      service: 'paylink',
      dbConfigured: Boolean(process.env.DATABASE_URL),
      checks: {
        database: 'ok',
        ...(process.env.PAYLINK_USE_BROKER === 'true' ? { rabbitmq: 'ok' } : {}),
      },
    };
  }

  private async checkRabbitMq(): Promise<void> {
    const url = process.env.RABBITMQ_URL ?? 'amqp://guest:guest@rabbitmq:5672';
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const connection = await Promise.race([
      amqp.connect(url),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('RabbitMQ health timeout')), 1500);
      }),
    ]);
    if (timeout) clearTimeout(timeout);
    await connection.close();
  }
}
