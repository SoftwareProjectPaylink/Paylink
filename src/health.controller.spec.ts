import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { PG_POOL } from './common/db/db.tokens';
import { ServiceUnavailableException } from '@nestjs/common';

describe('HealthController', () => {
  it('returns status ok when PostgreSQL is reachable', async () => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PG_POOL, useValue: { query: async () => ({ rows: [{ result: 1 }] }) } },
      ],
    }).compile();
    const controller = module.get(HealthController);
    expect(await controller.check()).toEqual(
      expect.objectContaining({ status: 'ok', checks: { database: 'ok' } }),
    );
  });

  it('returns HTTP 503 when PostgreSQL is unreachable', async () => {
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PG_POOL, useValue: { query: async () => { throw new Error('offline'); } } },
      ],
    }).compile();
    const controller = module.get(HealthController);

    await expect(controller.check()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns HTTP 503 and names RabbitMQ when broker mode is enabled', async () => {
    process.env.PAYLINK_USE_BROKER = 'true';
    process.env.RABBITMQ_URL = 'amqp://127.0.0.1:1';
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: PG_POOL, useValue: { query: async () => ({ rows: [{ result: 1 }] }) } },
      ],
    }).compile();
    const controller = module.get(HealthController);

    await expect(controller.check()).rejects.toMatchObject({
      response: expect.objectContaining({ failed: expect.arrayContaining(['rabbitmq']) }),
    });
    delete process.env.PAYLINK_USE_BROKER;
    delete process.env.RABBITMQ_URL;
  });
});
