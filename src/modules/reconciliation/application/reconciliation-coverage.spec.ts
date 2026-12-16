import Decimal from 'decimal.js';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationBrokerConsumer } from './reconciliation-broker-consumer';
import { RabbitMqReconciliationClient } from '../infrastructure/adapters/rabbitmq-reconciliation-client';

describe('Reconciliation application coverage', () => {
  it('reports no file when settlement content and file record are missing', async () => {
    const files = {
      find: jest.fn().mockResolvedValue(undefined),
      load: jest.fn().mockResolvedValue(undefined),
      save: jest.fn(),
    };
    const repository = {
      saveRecord: jest.fn(),
      findByFileName: jest.fn(),
      markProcessed: jest.fn(),
    };
    const query = { findByReference: jest.fn(), findHistory: jest.fn(), listUnknownPayments: jest.fn() };
    const commands = { applyBillerOutcome: jest.fn() };
    const service = new ReconciliationService(files as never, repository as never, query as never, commands as never);

    await expect(service.run({
      billerCode: 'ELECTROCO',
      fileName: 'missing.csv',
      settlementDate: '2026-12-16',
    })).resolves.toEqual({ fileExists: false, differences: [] });
  });

  it('runs a settlement file and fetches the difference report', async () => {
    const files = {
      find: jest.fn().mockResolvedValue(undefined),
      load: jest.fn(),
      save: jest.fn().mockResolvedValue({
        id: 'file-1',
        billerCode: 'ELECTROCO',
        fileName: 'electroco.csv',
        settlementDate: '2026-12-16',
        status: 'RECEIVED',
        createdAt: new Date(),
      }),
    };
    const savedRecords: unknown[] = [];
    const repository = {
      saveRecord: jest.fn(async (record) => {
        savedRecords.push(record);
        return record;
      }),
      findByFileName: jest.fn().mockResolvedValue([
        { id: 'record-1', result: 'MISMATCH', notes: 'Difference' },
      ]),
      markProcessed: jest.fn().mockResolvedValue(undefined),
    };
    const query = {
      findByReference: jest.fn().mockResolvedValue({
        reference: 'PAY-1',
        accountId: 'customer-1',
        walletId: 'wallet-1',
        idempotencyKey: 'idem-1',
        billerCode: 'ELECTROCO',
        customerReference: '12345678',
        amount: new Decimal('350.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('352.50'),
        state: 'Completed',
        createdAt: new Date(),
      }),
      findHistory: jest.fn(),
      listUnknownPayments: jest.fn().mockResolvedValue([]),
    };
    const commands = { applyBillerOutcome: jest.fn() };
    const service = new ReconciliationService(files as never, repository as never, query as never, commands as never);

    const run = await service.run({
      billerCode: 'ELECTROCO',
      fileName: 'electroco.csv',
      settlementDate: '2026-12-16',
      csvContent: 'biller_reference,paylink_reference,amount,status\nEC-1,PAY-1,352.50,PAID',
    });
    const report = await service.report('electroco.csv');

    expect(run.fileExists).toBe(true);
    expect(savedRecords).toHaveLength(1);
    expect(repository.markProcessed).toHaveBeenCalledWith('electroco.csv');
    expect(report).toHaveLength(1);
  });

  it('reports an existing file as missing when no CSV content can be loaded', async () => {
    const files = {
      find: jest.fn().mockResolvedValue({ id: 'file-1', fileName: 'electroco.csv' }),
      load: jest.fn().mockResolvedValue(undefined),
      save: jest.fn(),
    };
    const service = new ReconciliationService(
      files as never,
      { saveRecord: jest.fn(), findByFileName: jest.fn(), markProcessed: jest.fn() } as never,
      { findByReference: jest.fn(), findHistory: jest.fn(), listUnknownPayments: jest.fn() } as never,
      { applyBillerOutcome: jest.fn() } as never,
    );
    await expect(service.run({
      billerCode: 'ELECTROCO',
      fileName: 'electroco.csv',
      settlementDate: '2026-12-16',
    })).resolves.toEqual({ fileExists: false, differences: [] });
  });

  it('does not subscribe reconciliation when broker mode is disabled', async () => {
    delete process.env.PAYLINK_USE_BROKER;
    const broker = { subscribe: jest.fn() } as unknown as RabbitMqReconciliationClient;
    await new ReconciliationBrokerConsumer(broker).onModuleInit();
    expect(broker.subscribe).not.toHaveBeenCalled();
  });

  it('subscribes reconciliation when broker mode is enabled', async () => {
    process.env.PAYLINK_USE_BROKER = 'true';
    const broker = { subscribe: jest.fn().mockResolvedValue(undefined) } as unknown as RabbitMqReconciliationClient;
    await new ReconciliationBrokerConsumer(broker).onModuleInit();
    expect(broker.subscribe).toHaveBeenCalledTimes(5);
    delete process.env.PAYLINK_USE_BROKER;
  });
});
