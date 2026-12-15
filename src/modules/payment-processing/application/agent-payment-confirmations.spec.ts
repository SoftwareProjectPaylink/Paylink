import Decimal from 'decimal.js';
import {
  AgentConfirmationPolicy,
  AgentPaymentConfirmation,
  AgentPaymentConfirmationStorePort,
  CustomerDirectoryPort,
  AgentConfirmationNotificationPort,
} from '../domain/ports/agent-payment-confirmation.port';
import { AgentPaymentConfirmations } from './agent-payment-confirmations';

class ConfirmationStoreFake implements AgentPaymentConfirmationStorePort {
  record?: AgentPaymentConfirmation;

  async create(record: AgentPaymentConfirmation) {
    this.record = { ...record, failedAttempts: 0 };
  }

  async find(id: string, agentAccountId: string) {
    return this.record?.id === id && this.record.agentAccountId === agentAccountId
      ? this.record
      : undefined;
  }

  async incrementFailedAttempts(id: string, agentAccountId: string, expected: number, max: number) {
    if (!this.record || this.record.id !== id || this.record.agentAccountId !== agentAccountId ||
        this.record.failedAttempts !== expected || this.record.usedAt ||
        this.record.failedAttempts >= max) return false;
    this.record.failedAttempts += 1;
    return true;
  }

  async markUsed(id: string, agentAccountId: string, expected: number, max: number) {
    if (!this.record || this.record.id !== id || this.record.agentAccountId !== agentAccountId ||
        this.record.failedAttempts !== expected || this.record.usedAt ||
        this.record.failedAttempts >= max) return false;
    this.record.usedAt = new Date();
    return true;
  }

  async expire(id: string) {
    if (this.record?.id === id) this.record.expiresAt = new Date(0);
  }
}

describe('AgentPaymentConfirmations', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  const policy: AgentConfirmationPolicy = {
    codeDigits: 6,
    expirySeconds: 300,
    maxFailedAttempts: 3,
  };
  let store: ConfirmationStoreFake;
  let customers: jest.Mocked<CustomerDirectoryPort>;
  let notifications: jest.Mocked<AgentConfirmationNotificationPort>;
  let service: AgentPaymentConfirmations;

  beforeEach(() => {
    store = new ConfirmationStoreFake();
    customers = {
      findCustomerAccount: jest.fn().mockResolvedValue({ accountId: 'customer-1' }),
    };
    notifications = { sendAgentPaymentCode: jest.fn().mockResolvedValue(undefined) };
    service = new AgentPaymentConfirmations(store, customers, notifications, policy);
  });

  it('stores only a salted hash and sends a code expiring after the configured duration', async () => {
    const result = await service.issue({
      agentAccountId: 'agent-1',
      customerAccountId: 'customer-1',
      billerCode: 'AQUACO',
      customerReference: 'water-1',
      amount: new Decimal('50.00'),
      idempotencyKey: 'agent-payment-1',
    }, now);

    expect(store.record?.codeSalt).toMatch(/^[a-f0-9]+$/);
    expect(store.record?.codeHash).toMatch(/^[a-f0-9]+$/);
    expect(store.record?.codeHash).not.toBe(notifications.sendAgentPaymentCode.mock.calls[0][1]);
    expect(notifications.sendAgentPaymentCode).toHaveBeenCalledWith(
      'customer-1',
      expect.stringMatching(/^\d{6}$/),
      new Date('2026-12-15T10:05:00.000Z'),
    );
    expect(result.expiresAt).toEqual(new Date('2026-12-15T10:05:00.000Z'));
  });

  it('returns a generic acknowledgement without storing or sending for an unknown customer', async () => {
    customers.findCustomerAccount.mockResolvedValue(undefined);

    const result = await service.issue({
      agentAccountId: 'agent-1',
      customerAccountId: 'unknown',
      billerCode: 'AQUACO',
      customerReference: 'water-1',
      amount: new Decimal('50.00'),
      idempotencyKey: 'agent-payment-1',
    }, now);

    expect(Object.keys(result).sort()).toEqual(['confirmationId', 'expiresAt']);
    expect(store.record).toBeUndefined();
    expect(notifications.sendAgentPaymentCode).not.toHaveBeenCalled();
  });

  it('consumes a valid code once and binds it to the original payment details', async () => {
    const request = {
      agentAccountId: 'agent-1',
      customerAccountId: 'customer-1',
      billerCode: 'AQUACO',
      customerReference: 'water-1',
      amount: new Decimal('50.00'),
      idempotencyKey: 'agent-payment-1',
    };
    const issued = await service.issue(request, now);
    const code = notifications.sendAgentPaymentCode.mock.calls[0][1];
    const consumed = await service.consume({
      ...request,
      confirmationId: issued.confirmationId,
      code,
    }, now);

    expect(consumed.customerAccountId).toBe('customer-1');
    expect(store.record?.usedAt).toBeInstanceOf(Date);
    await expect(service.consume({
      ...request,
      confirmationId: issued.confirmationId,
      code,
    }, now)).resolves.toEqual({ customerAccountId: 'customer-1' });
  });

  it('locks the code after the configured number of wrong attempts', async () => {
    const request = {
      agentAccountId: 'agent-1',
      customerAccountId: 'customer-1',
      billerCode: 'AQUACO',
      customerReference: 'water-1',
      amount: new Decimal('50.00'),
      idempotencyKey: 'agent-payment-1',
    };
    const issued = await service.issue(request, now);
    const correctCode = notifications.sendAgentPaymentCode.mock.calls[0][1];
    const wrongCode = correctCode === '000000' ? '000001' : '000000';

    for (let attempt = 0; attempt < policy.maxFailedAttempts; attempt += 1) {
      await expect(service.consume({
        ...request,
        confirmationId: issued.confirmationId,
        code: wrongCode,
      }, now)).rejects.toThrow();
    }

    await expect(service.consume({
      ...request,
      confirmationId: issued.confirmationId,
      code: correctCode,
    }, now)).rejects.toThrow();
    expect(store.record?.failedAttempts).toBe(policy.maxFailedAttempts);
  });
});
