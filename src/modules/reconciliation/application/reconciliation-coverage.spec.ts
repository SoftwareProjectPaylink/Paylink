
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationBrokerConsumer } from './reconciliation-broker-consumer';
import { RabbitMqReconciliationClient } from '../infrastructure/adapters/rabbitmq-reconciliation-client';

describe('Reconciliation application coverage', () => {
  const input = {
    billerCode: 'ELECTROCO', fileName: 'electroco.csv', settlementDate: '2026-12-16',
    csvContent: 'biller_reference,paylink_reference,amount,status\nEC-1,PAY-1,350.00,PAID',
  };

  function fixture() {
    const files = { find: jest.fn(), save: jest.fn(async (record, csvContent) => ({ ...record, csvContent })) };
    const repository = {
      savePlan: jest.fn(async (_id, plan) => plan), finish: jest.fn(),
      findByFileName: jest.fn().mockResolvedValue([]),
    };
    const query = { findByReference: jest.fn(), findHistory: jest.fn(), findLedgerEntries: jest.fn(), listUnknownPayments: jest.fn() };
    const commands = { applyBillerOutcome: jest.fn() };
    return { files, repository, query, commands, service: new ReconciliationService(files, repository, query, commands) };
  }

  it('reports missing files and saves the evidence for unmatched references', async () => {
    const { service, repository } = fixture();
    await expect(service.run({ ...input, csvContent: undefined })).resolves.toEqual({ fileExists: false, differences: [] });
    await service.run(input);
    expect(repository.finish).toHaveBeenCalledWith(expect.any(String), [expect.objectContaining({
      billerReference: 'EC-1', paylinkReference: 'PAY-1', amount: '350.00', billerStatus: 'PAID',
      result: 'MISMATCH', linkedPayment: false,
    })]);
  });

  it('returns the persisted report on replay without rerunning outcomes', async () => {
    const { files, repository, service, commands } = fixture();
    const line = { paylinkReference: 'PAY-1', amount: '350.00', billerReference: 'EC-1',
      billerStatus: 'PAID', result: 'MISMATCH', notes: 'Payment was not found' };
    files.find.mockResolvedValue({ ...input, status: 'PROCESSED', complete: true });
    repository.findByFileName.mockResolvedValue([{ ...line, id: 'record' }]);
    await expect(service.run({ ...input, csvContent: undefined })).resolves.toEqual({ fileExists: true, differences: [line] });
    expect(commands.applyBillerOutcome).not.toHaveBeenCalled();
    expect(repository.finish).not.toHaveBeenCalled();
  });

  it.each([{ billerCode: 'AQUACO' }, { settlementDate: '2026-12-17' }, { csvContent: 'replacement' }, { complete: true }])(
    'rejects conflicting submissions %j before applying any outcome', async override => {
      const { files, repository, service } = fixture();
      files.find.mockResolvedValue({ ...input, status: 'PROCESSED', complete: false });
      await expect(service.run({ ...input, ...override })).rejects.toThrow('Conflicting settlement');
      expect(repository.finish).not.toHaveBeenCalled();
    });

  it('resumes the original decision after an interrupted report write', async () => {
    const { files, repository, service, commands, query } = fixture();
    files.find.mockResolvedValue({ ...input, id: 'file', status: 'RECEIVED', complete: true, plan: [{
      paylinkReference: 'MISSING', billerReference: '', linkedPayment: true, amount: '1.00',
      billerStatus: 'MISSING', result: 'MISMATCH', notes: 'Payment missing', outcome: 'FAILED',
    }] });
    commands.applyBillerOutcome.mockResolvedValue({ state: 'Completed' });
    await service.run(input);
    expect(query.listUnknownPayments).not.toHaveBeenCalled();
    expect(repository.finish).toHaveBeenCalledWith('file', [expect.objectContaining({
      paylinkReference: 'MISSING', result: 'MISMATCH', notes: expect.stringContaining('conflicts'),
    })]);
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

