import { ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  beforeEach(() => {
    delete process.env.PAYLINK_USE_BROKER;
    delete process.env.RABBITMQ_URL;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.PAYLINK_USE_BROKER;
    delete process.env.RABBITMQ_URL;
  });

  it('returns status ok when PostgreSQL is reachable', async () => {
    process.env.PAYLINK_USE_BROKER = 'false';
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ result: 1 }], rowCount: 1 }) } as unknown as Pool;
    const controller = new HealthController(db);
    const rabbitCheck = jest.spyOn(
      controller as unknown as { checkRabbitMq: () => Promise<void> },
      'checkRabbitMq',
    ).mockResolvedValue();

    expect(await controller.check()).toEqual(
      expect.objectContaining({ status: 'ok', checks: { database: 'ok' } }),
    );
    expect(db.query).toHaveBeenCalledWith('SELECT 1');
    expect(rabbitCheck).not.toHaveBeenCalled();
  });

  it('returns HTTP 503 when PostgreSQL is unreachable', async () => {
    process.env.PAYLINK_USE_BROKER = 'false';
    const db = { query: jest.fn().mockRejectedValue(new Error('offline')) } as unknown as Pool;
    const controller = new HealthController(db);
    jest.spyOn(
      controller as unknown as { checkRabbitMq: () => Promise<void> },
      'checkRabbitMq',
    ).mockResolvedValue();

    try {
      await controller.check();
      throw new Error('Expected health check to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
        status: 'unhealthy',
        failed: ['database'],
      });
    }
  });

  it('uses a bounded database query and reports its timeout as unhealthy', async () => {
    process.env.PAYLINK_USE_BROKER = 'false';
    const db = { query: jest.fn().mockRejectedValue(new Error('query timeout')) } as unknown as Pool;
    const controller = new HealthController(db);

    await expect(controller.check()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(db.query).toHaveBeenCalledWith({
      text: 'SELECT 1',
      query_timeout: 1500,
    });
  });

  it('returns HTTP 503 and names RabbitMQ when broker mode is enabled', async () => {
    process.env.PAYLINK_USE_BROKER = 'true';
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ result: 1 }], rowCount: 1 }) } as unknown as Pool;
    const controller = new HealthController(db);
    const rabbitCheck = jest.spyOn(
      controller as unknown as { checkRabbitMq: () => Promise<void> },
      'checkRabbitMq',
    ).mockRejectedValue(new Error('broker offline'));

    try {
      await controller.check();
      throw new Error('Expected health check to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
        status: 'unhealthy',
        failed: ['rabbitmq'],
      });
    }
    expect(rabbitCheck).toHaveBeenCalledTimes(1);
  });

  it('does not check RabbitMQ when broker mode is off', async () => {
    process.env.PAYLINK_USE_BROKER = 'false';
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ result: 1 }], rowCount: 1 }) } as unknown as Pool;
    const controller = new HealthController(db);
    const rabbitCheck = jest.spyOn(
      controller as unknown as { checkRabbitMq: () => Promise<void> },
      'checkRabbitMq',
    ).mockResolvedValue();

    await expect(controller.check()).resolves.toMatchObject({
      status: 'ok',
      checks: { database: 'ok' },
    });
    expect(rabbitCheck).not.toHaveBeenCalled();
  });
});
