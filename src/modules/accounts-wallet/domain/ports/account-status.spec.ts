import Decimal from 'decimal.js';
import {
  ACCOUNT_STATUS_PORT,
  AccountStatus,
} from './account-status.port';
import { FakeAccountStatusAdapter } from '../../infrastructure/adapters/fake-account-status.adapter';

describe('AccountStatusPort & FakeAccountStatusAdapter', () => {
  let adapter: FakeAccountStatusAdapter;

  beforeEach(() => {
    adapter = new FakeAccountStatusAdapter();
  });

  it('should verify token defined', () => {
    expect(ACCOUNT_STATUS_PORT).toBeDefined();
  });

  it('should return default not found status for unconfigured account', async () => {
    const status: AccountStatus = await adapter.getStatus('unknown-acc');
    expect(status.exists).toBe(false);
    expect(status.blocked).toBe(false);
    expect(status.verificationLevel).toBe('basic');
    expect(status.dailyLimit.equals(new Decimal('5000.00'))).toBe(true);
  });

  it('should return configured account status for basic customer', async () => {
    adapter.setAccountStatus('acc-1', {
      exists: true,
      blocked: false,
      verificationLevel: 'basic',
      dailyLimit: new Decimal('5000.00'),
    });

    const status = await adapter.getStatus('acc-1');
    expect(status.exists).toBe(true);
    expect(status.blocked).toBe(false);
    expect(status.verificationLevel).toBe('basic');
    expect(status.dailyLimit.equals(new Decimal('5000.00'))).toBe(true);
  });

  it('should return configured account status for verified customer', async () => {
    adapter.setAccountStatus('acc-2', {
      exists: true,
      blocked: true,
      verificationLevel: 'verified',
      dailyLimit: new Decimal('30000.00'),
    });

    const status = await adapter.getStatus('acc-2');
    expect(status.exists).toBe(true);
    expect(status.blocked).toBe(true);
    expect(status.verificationLevel).toBe('verified');
    expect(status.dailyLimit.equals(new Decimal('30000.00'))).toBe(true);
  });
});
