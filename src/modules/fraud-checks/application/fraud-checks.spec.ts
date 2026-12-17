import Decimal from 'decimal.js';
import { AccountStatusPort } from '../../accounts-wallet/domain/ports/account-status.port';
import {
  AccountBlockPort,
  FraudPolicyPort,
  PaymentHistoryPort,
} from '../domain/ports/fraud-dependencies.port';
import { FraudChecks } from './fraud-checks';

describe('FraudChecks', () => {
  const at = new Date('2026-12-15T10:00:00.000Z');
  let accounts: jest.Mocked<AccountStatusPort>;
  let history: jest.Mocked<PaymentHistoryPort>;
  let blocks: jest.Mocked<AccountBlockPort>;
  let policies: jest.Mocked<FraudPolicyPort>;
  let fraud: FraudChecks;

  beforeEach(() => {
    accounts = { getStatus: jest.fn().mockResolvedValue({
      exists: true,
      blocked: false,
      verificationLevel: 'basic',
      dailyLimit: new Decimal('5000.00'),
    }) };
    history = {
      dailyTotal: jest.fn().mockResolvedValue(new Decimal('100.00')),
      recentAttemptCount: jest.fn().mockResolvedValue(2),
    };
    blocks = {
      isBlocked: jest.fn().mockResolvedValue(false),
      block: jest.fn().mockResolvedValue(undefined),
    };
    policies = { getPolicy: jest.fn().mockResolvedValue({
      maxPaymentsInWindow: 5,
      windowSeconds: 60,
      blockDurationMinutes: 10,
    }) };
    fraud = new FraudChecks(accounts, history, blocks, policies);
  });

  it('passes when account, daily limit and velocity checks pass', async () => {
    await expect(fraud.check('account-1', new Decimal('25.00'), at)).resolves.toEqual({ passed: true });
    expect(blocks.block).not.toHaveBeenCalled();
  });

  it('rejects a payment that would exceed the account daily limit', async () => {
    history.dailyTotal.mockResolvedValue(new Decimal('4990.00'));

    await expect(fraud.check('account-1', new Decimal('15.00'), at)).resolves.toEqual({
      passed: false,
      reason: 'Daily payment limit exceeded',
    });
    expect(policies.getPolicy).not.toHaveBeenCalled();
    expect(history.recentAttemptCount).not.toHaveBeenCalled();
    expect(blocks.block).not.toHaveBeenCalled();
  });

  it('allows the fifth prior attempt and blocks from the sixth', async () => {
    history.recentAttemptCount.mockResolvedValueOnce(4);
    await expect(fraud.check('account-1', new Decimal('25.00'), at)).resolves.toEqual({
      passed: true,
    });
    history.recentAttemptCount.mockResolvedValueOnce(5);
    await expect(fraud.check('account-1', new Decimal('25.00'), at)).resolves.toEqual({
      passed: false,
      reason: 'Payment velocity limit exceeded',
    });
  });

  it('blocks only after more than the configured number of recent attempts', async () => {
    history.recentAttemptCount.mockResolvedValue(6);

    await expect(fraud.check('account-1', new Decimal('25.00'), at)).resolves.toEqual({
      passed: false,
      reason: 'Payment velocity limit exceeded',
    });
    expect(blocks.block).toHaveBeenCalledWith(
      'account-1',
      'Payment velocity limit exceeded',
      new Date('2026-12-15T10:10:00.000Z'),
    );
  });

  it('rejects blocked and nonexistent accounts without querying payment history', async () => {
    accounts.getStatus.mockResolvedValueOnce({
      exists: true,
      blocked: true,
      verificationLevel: 'basic',
      dailyLimit: new Decimal('5000.00'),
    });
    await expect(fraud.check('account-1', new Decimal('25.00'), at)).resolves.toEqual({
      passed: false,
      reason: 'Account is blocked',
    });

    accounts.getStatus.mockResolvedValueOnce({
      exists: false,
      blocked: false,
      verificationLevel: 'basic',
      dailyLimit: new Decimal('5000.00'),
    });
    await expect(fraud.check('account-2', new Decimal('25.00'), at)).resolves.toEqual({
      passed: false,
      reason: 'Account does not exist',
    });
    expect(history.dailyTotal).not.toHaveBeenCalled();
  });
});
