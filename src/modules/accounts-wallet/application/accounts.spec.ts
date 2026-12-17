import { Pool } from 'pg';
import { TransactionService } from '../../../common/db/transaction.service';
import { DailyLimits } from '../../fees-commissions/application/daily-limits';
import { Accounts } from './accounts';

function setup() {
  const account = { id: 'a', type: 'customer', status: 'active', verificationLevel: 'basic' };
  const query = jest.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes('UPDATE accounts')) {
      Object.assign(account, { status: values?.[1], verificationLevel: values?.[2] });
    }
    if (sql.includes('app_settings')) {
      return { rows: [{ value: values?.[0] === 'daily_limit_verified' ? '31000.00' : '4000.00' }], rowCount: 1 };
    }
    return { rows: [account], rowCount: 1 };
  });
  const client = { query, release: jest.fn() };
  const pool = { connect: async () => client, query } as unknown as Pool;
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const accounts = new Accounts(pool, new TransactionService(pool), audit, new DailyLimits());
  return { accounts, client, audit, query };
}

describe('Accounts transaction wiring', () => {
  it('rejects invalid login credentials generically and audits the attempt', async () => {
    const { accounts, audit } = setup();
    await expect(accounts.login('+201000000000', 'WrongPassword1!'))
      .rejects.toMatchObject({ status: 401 });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.login.failed', actor: 'anonymous' }),
    );
  });
  it('keeps account, wallet and both audits on one client', async () => {
    const { accounts, audit, client, query } = setup();
    await accounts.register('Customer', '+201000000000', 'TestPassword1!');
    expect(audit.record.mock.calls.map(([entry, db]) => [entry.action, db]))
      .toEqual([['account.register', client], ['wallet.create', client]]);
    expect(query).toHaveBeenLastCalledWith('COMMIT');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('password_hash'),
      expect.arrayContaining([expect.any(String)]),
    );
  });

  it('rolls back on audit failure', async () => {
    const { accounts, audit, query } = setup();
    audit.record.mockRejectedValueOnce(new Error('audit failed'));
    await expect(accounts.change('a', 'block', 'support', 'review')).rejects.toThrow('audit failed');
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('reads configured limits and audits only transitions', async () => {
    const { accounts, audit, client } = setup();
    expect((await accounts.getStatus('a')).dailyLimit.toFixed(2)).toBe('4000.00');
    await accounts.change('a', 'verify', 'admin', 'checked');
    await accounts.change('a', 'verify', 'admin', 'checked');
    expect((await accounts.getStatus('a')).dailyLimit.toFixed(2)).toBe('31000.00');
    await accounts.change('a', 'block', 'support', 'review');
    expect((await accounts.getStatus('a')).blocked).toBe(true);
    await accounts.change('a', 'unblock', 'support', 'cleared');
    expect((await accounts.getStatus('a')).blocked).toBe(false);
    expect(audit.record).toHaveBeenCalledTimes(3);
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: 'cleared', actor: 'support' }), client);
  });
});
