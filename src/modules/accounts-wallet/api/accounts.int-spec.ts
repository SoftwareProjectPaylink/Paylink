import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { Pool } from 'pg';
import { runner } from 'node-pg-migrate';
import path from 'node:path';
import { AppModule } from '../../../app.module';
import { PG_POOL } from '../../../common/db/db.tokens';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { withTransaction } from '../../../common/db/transaction';
import { ACCOUNT_STATUS_PORT, AccountStatusPort, WALLET_OPERATIONS_PORT,
  WalletOperationsPort, WalletBlockedError } from '../domain/ports';

jest.setTimeout(30000);

describe('Accounts API (PostgreSQL)', () => {
  let app: INestApplication;
  let db: Pool;
  let statuses: AccountStatusPort;
  let wallets: WalletOperationsPort;
  const admin = randomUUID();
  const support = randomUUID();
  let id: string;
  let wallet: string;
  let serial = 10000000;

  async function request(path: string, code: number, actor?: string, body?: object) {
    const response = await fetch((await app.getUrl()) + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(actor ? { 'x-actor-id': actor } : {}) },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    expect(response.status).toBe(code);
    return result;
  }

  beforeAll(async () => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../migrations'),
      migrationsTable: 'pgmigrations',
      direction: 'up',
      log: () => undefined,
    });
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    db = app.get(PG_POOL);
    statuses = app.get(ACCOUNT_STATUS_PORT);
    wallets = app.get(WALLET_OPERATIONS_PORT);
    for (const [actor, role] of [[admin, 'admin'], [support, 'support']]) {
      await db.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
        VALUES ($1,$2,$2,$3,'verified','active')`, [actor, role, actor]);
    }
  });

  afterAll(async () => { await app?.close(); });

  beforeEach(async () => {
    const account = await request('/accounts', 201, undefined,
      { name: 'Customer', phone: '+2011' + serial++, password: 'TestPassword1!' });
    id = account.id;
    wallet = account.walletId;
    expect(account.verificationLevel).toBe('basic');
  });

  it('registers one empty wallet and audits it, rejects duplicates and invalid input', async () => {
    const account = await request('/accounts/' + id, 200, id);
    expect(account).toMatchObject({ id, walletId: wallet, dailyLimit: '5000.00', status: 'active' });
    expect(await request('/wallets/' + wallet + '/balance', 200, id))
      .toEqual({ availableBalance: '0.00', heldBalance: '0.00' });
    await request('/accounts', 409, undefined, { name: 'Other', phone: account.phone, password: 'TestPassword1!' });
    await request('/accounts', 409, undefined, { name: 'Other', phone: account.phone.replace('+20', '0'), password: 'TestPassword1!' });
    await request('/accounts', 400, undefined, { name: ' ', phone: 'invalid', password: 'TestPassword1!' });
    await request('/accounts', 400, undefined, { name: 'Name', phone: '+201012345678', password: 'TestPassword1!', type: 'admin' });
    await request('/auth/login', 401, undefined, { phone: account.phone, password: 'WrongPassword1!' });
    await request('/auth/login', 200, undefined, { phone: account.phone, password: 'TestPassword1!' });
    await request('/accounts/staff', 201, admin, {
      name: 'Support Staff',
      phone: '+2015' + serial++,
      password: 'StaffPassword1!',
      role: 'support',
    });
    expect((await db.query('SELECT action FROM audit_log WHERE entity_id=$1', [id])).rows)
      .toEqual(expect.arrayContaining([
        { action: 'account.register' },
        { action: 'auth.login' },
      ]));
    expect((await db.query('SELECT action FROM audit_log WHERE entity_id=$1', [wallet])).rows)
      .toEqual([{ action: 'wallet.create' }]);
  });

  const cash = (s: string) => new Decimal(s);
  const failed = { paymentState: 'Failed' as const, reason: 'Biller confirmed failure' };
  const approved = () => ({ paymentState: 'Completed' as const, approvedBy: support, reason: 'Approved refund' });
  const topup = (amount: string, paymentRef: string) => request('/wallets/' + wallet + '/topups',
    201, id, { method: 'CARD', amount, paymentRef });

  it('replays a card top-up, records one immutable ledger row and one audit', async () => {
    const ref = randomUUID();
    const first = await topup('23.41', ref);
    expect(await topup('23.41', ref)).toEqual(first);
    expect((await wallets.getBalance(wallet)).availableBalance.toString()).toBe('23.41');
    expect((await db.query('SELECT amount FROM topups WHERE wallet_id=$1', [wallet])).rows)
      .toEqual([{ amount: '23.41' }]);
    expect((await db.query('SELECT amount FROM ledger_entries WHERE payment_ref=$1', [ref])).rows)
      .toEqual([{ amount: '23.41' }]);
    for (const sql of ['UPDATE ledger_entries SET amount=1', 'DELETE FROM ledger_entries']) {
      await expect(db.query(sql + ' WHERE payment_ref=$1', [ref])).rejects.toThrow(/append-only/);
    }
    expect((await db.query("SELECT actor FROM audit_log WHERE entity_id=$1 AND action='wallet.topup'", [wallet])).rows)
      .toEqual([{ actor: id }]);
  });

  it('serializes competing holds and releases the winning hold exactly once', async () => {
    await wallets.credit(wallet, cash('10'), 'fund', randomUUID());
    const refs = [randomUUID(), randomUUID()];
    const outcomes = await Promise.allSettled(refs.map(ref => wallets.hold(wallet, cash('8'), ref)));
    expect(outcomes.filter(item => item.status === 'rejected')).toMatchObject([
      { reason: { name: 'InsufficientFundsError' } },
    ]);
    const ref = refs[outcomes.findIndex(item => item.status === 'fulfilled')];
    expect(await wallets.hold(wallet, cash('8'), ref)).toEqual(
      (outcomes.find(item => item.status === 'fulfilled') as PromiseFulfilledResult<unknown>).value);
    expect(await request('/wallets/' + wallet + '/holds', 200, id))
      .toMatchObject([{ paymentRef: ref, amount: '8.00', status: 'ACTIVE' }]);
    const first = await wallets.release(wallet, ref, failed);
    expect(await wallets.release(wallet, ref, failed)).toEqual(first);
    await expect(wallets.capture(wallet, ref, cash('0'))).rejects.toThrow();
    expect(await wallets.getBalance(wallet)).toEqual({ availableBalance: cash('10'), heldBalance: cash('0') });
    expect((await db.query('SELECT id FROM ledger_entries WHERE wallet_id=$1', [wallet])).rowCount).toBe(5);
    expect((await db.query('SELECT action FROM audit_log WHERE entity_id=$1 ORDER BY id', [wallet])).rows
      .map(row => row.action)).toEqual(['wallet.create', 'wallet.credit', 'wallet.hold', 'wallet.release']);
  });

  it('settles an agent payment atomically and refunds the captured total once', async () => {
    const agent = randomUUID(), agentWallet = randomUUID(), ref = randomUUID();
    await db.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
      VALUES ($1,'agent','Agent',$2,'verified','active')`, [agent, agent]);
    const path = '/wallets/' + wallet + '/topups';
    const body = { amount: '15.11', method: 'AGENT_CASH', agentWalletId: agentWallet, paymentRef: randomUUID() };
    await request(path, 404, agent, body);
    await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [agentWallet, agent]);
    const funded = await request(path, 201, agent, body);
    await wallets.hold(wallet, cash('15.11'), ref);
    const settle = () => wallets.capture(wallet, ref, cash('2.50'), agentWallet);
    const capture = await settle();
    expect(await settle()).toEqual(capture);
    expect(capture.commissionAmount).toEqual(cash('1'));
    expect((await db.query('SELECT entry_type,amount FROM ledger_entries WHERE payment_ref=$1 ORDER BY id', [ref]))
      .rows.slice(2)).toEqual([{ entry_type: 'CAPTURE', amount: '15.11' },
        { entry_type: 'FEE_INCOME', amount: '1.50' }, { entry_type: 'COMMISSION', amount: '1.00' }]);
    expect((await wallets.getBalance(agentWallet)).availableBalance).toEqual(cash('1'));
    const commissionSpend = randomUUID();
    await wallets.hold(agentWallet, cash('1'), commissionSpend);
    await expect(wallets.refund(ref, approved())).rejects.toThrow(/Insufficient funds/);
    expect((await db.query("SELECT id FROM ledger_entries WHERE payment_ref=$1 AND entry_type IN ('REFUND','FEE_REVERSAL','COMMISSION_REVERSAL')", [ref])).rowCount).toBe(0);
    await wallets.release(agentWallet, commissionSpend, failed);
    await request('/accounts/' + agent + '/block', 200, support, { reason: 'review' });
    expect(await request(path, 201, agent, body)).toEqual(funded);
    await request(path, 403, agent, { ...body, paymentRef: randomUUID() });
    expect(await settle()).toEqual(capture);
    const first = await wallets.refund(ref, approved());
    expect(await wallets.refund(ref, approved())).toEqual(first);
    expect((await wallets.getBalance(agentWallet)).availableBalance).toEqual(cash('0'));
    expect((await db.query("SELECT entry_type,amount FROM ledger_entries WHERE payment_ref=$1 AND entry_type LIKE '%REVERSAL'", [ref])).rows)
      .toEqual([{ entry_type: 'FEE_REVERSAL', amount: '1.50' }, { entry_type: 'COMMISSION_REVERSAL', amount: '1.00' }]);
    expect(await wallets.getBalance(wallet)).toEqual({ availableBalance: cash('15.11'), heldBalance: cash('0') });
    expect((await db.query('SELECT action FROM audit_log WHERE entity_id=$1 ORDER BY id', [wallet])).rows
      .map(row => row.action)).toEqual(['wallet.create','wallet.topup','wallet.hold','wallet.capture','wallet.refund']);
  });

  it('refunds an active hold by release and rolls back a movement if auditing fails', async () => {
    const ref = randomUUID();
    const creditRef = randomUUID();
    const credit = () => wallets.credit(wallet, cash('7'), 'fund', creditRef);
    const first = await credit();
    expect(await credit()).toEqual(first);
    await wallets.hold(wallet, cash('7'), ref);
    const spy = jest.spyOn(app.get<AuditPort>(AUDIT_PORT), 'record').mockRejectedValueOnce(new Error('offline'));
    try { await expect(wallets.refund(ref, failed)).rejects.toThrow('offline'); } finally { spy.mockRestore(); }
    expect((await wallets.getBalance(wallet)).heldBalance).toEqual(cash('7'));
    const refund = await wallets.refund(ref, failed);
    expect(await wallets.refund(ref, failed)).toEqual(refund);
    expect((await db.query('SELECT entry_type FROM ledger_entries WHERE payment_ref=$1 ORDER BY id', [ref]))
      .rows.map(row => row.entry_type)).toEqual(['HOLD','HOLD','HOLD_RELEASE','HOLD_RELEASE']);
    expect((await wallets.getBalance(wallet)).availableBalance).toEqual(cash('7'));
  });

  it('requires confirmed failure or support approval and keeps Unknown funds held', async () => {
    const ref = randomUUID();
    await wallets.credit(wallet, cash('10'), 'fund', randomUUID());
    await wallets.hold(wallet, cash('10'), ref);
    await expect(wallets.refund(ref)).rejects.toThrow();
    await expect(wallets.release(wallet, ref)).rejects.toThrow();
    await expect(wallets.refund(ref, { paymentState: 'Unknown', reason: 'timeout' } as never)).rejects.toThrow();
    expect((await wallets.getBalance(wallet)).heldBalance).toEqual(cash('10'));
    await wallets.capture(wallet, ref, cash('0'));
    await expect(wallets.refund(ref, failed)).rejects.toThrow();
    await expect(wallets.refund(ref, { ...approved(), approvedBy: id })).rejects.toThrow();
    await wallets.refund(ref, approved());
    expect((await wallets.getBalance(wallet)).availableBalance).toEqual(cash('10'));
  });

  it('replays funding and holds after blocking while settling existing holds', async () => {
    const topRef = randomUUID(), ref = randomUUID();
    const funding = await topup('10', topRef);
    const held = await wallets.hold(wallet, cash('10'), ref);
    await request('/accounts/' + id + '/block', 200, support, { reason: 'review' });
    expect(await topup('10', topRef)).toEqual(funding);
    expect(await wallets.hold(wallet, cash('10'), ref)).toEqual(held);
    await expect(wallets.hold(wallet, cash('1'), randomUUID())).rejects.toThrow(WalletBlockedError);
    await wallets.capture(wallet, ref, cash('0'));
    await wallets.refund(ref, approved());
    expect((await wallets.getBalance(wallet)).availableBalance).toEqual(cash('10'));
  });

  it('releases and refunds failed holds after blocking without authorizing new credits', async () => {
    await wallets.credit(wallet, cash('10'), 'fund', randomUUID());
    const refs = [randomUUID(), randomUUID()];
    for (const ref of refs) await wallets.hold(wallet, cash('5'), ref);
    await request('/accounts/' + id + '/block', 200, support, { reason: 'review' });
    await wallets.release(wallet, refs[0], failed);
    await wallets.refund(refs[1], failed);
    await expect(wallets.credit(wallet, cash('1'), 'fund', randomUUID())).rejects.toThrow(WalletBlockedError);
    expect((await wallets.getBalance(wallet)).availableBalance).toEqual(cash('10'));
  });

  it('recovers from a real PostgreSQL deadlock without duplicating committed writes', async () => {
    const other = await request('/accounts', 201, undefined, { name: 'Other', phone: '+2011' + serial++, password: 'TestPassword1!' });
    let ready = 0;
    let unlock!: () => void;
    const barrier = new Promise<void>(resolve => { unlock = resolve; });
    const attempts = [0, 0];
    const refs = [randomUUID(), randomUUID()];
    await Promise.all([[wallet, other.walletId], [other.walletId, wallet]].map(([first, second], index) =>
      withTransaction(db, async client => {
        attempts[index]++;
        await client.query('SELECT id FROM wallets WHERE id=$1 FOR UPDATE', [first]);
        if (attempts[index] === 1) {
          if (++ready === 2) unlock();
          await barrier;
        }
        await client.query('SELECT id FROM wallets WHERE id=$1 FOR UPDATE', [second]);
        await client.query(`INSERT INTO ledger_entries(wallet_id,bucket,entry_type,amount,payment_ref,created_by,reason)
          VALUES ($1,'AVAILABLE','ADJUSTMENT','1.00',$2,'test','deadlock recovery')`, [first, refs[index]]);
      })));
    expect(attempts.reduce((a, b) => a + b)).toBeGreaterThan(2);
    expect((await db.query('SELECT id FROM ledger_entries WHERE payment_ref=ANY($1)', [refs])).rowCount).toBe(2);
  });

  it('rolls back an account block and its history when auditing fails', async () => {
    const spy = jest.spyOn(app.get<AuditPort>(AUDIT_PORT), 'record')
      .mockRejectedValueOnce(new Error('audit unavailable'));
    try {
      await request('/accounts/' + id + '/block', 500, support, { reason: 'review' });
      expect((await statuses.getStatus(id)).blocked).toBe(false);
      expect((await db.query('SELECT id FROM account_blocks WHERE account_id=$1', [id])).rowCount).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it('rolls back registration and wallet creation when the second audit fails', async () => {
    const port = app.get<AuditPort>(AUDIT_PORT);
    const record = port.record.bind(port);
    const spy = jest.spyOn(port, 'record').mockImplementationOnce(record)
      .mockRejectedValueOnce(new Error('audit unavailable'));
    const phone = '+2012' + serial++;
    try {
      await request('/accounts', 500, undefined, { name: 'Rollback', phone, password: 'TestPassword1!' });
      const accountId = spy.mock.calls[0][0].entityId;
      for (const sql of ['SELECT id FROM accounts WHERE id=$1',
        'SELECT id FROM wallets WHERE account_id=$1', 'SELECT id FROM audit_log WHERE entity_id=$1']) {
        expect((await db.query(sql, [accountId])).rowCount).toBe(0);
      }
    } finally { spy.mockRestore(); }
  });

  it.each([admin, support])('verifies once with staff actor %s and reads live limits', async actor => {
    const path = '/accounts/' + id + '/verify';
    await request(path, 403, id, {});
    await request(path, 200, actor, {});
    await request(path, 200, actor, {});
    expect((await statuses.getStatus(id)).dailyLimit.eq('30000')).toBe(true);
    expect((await db.query("SELECT actor FROM audit_log WHERE entity_id=$1 AND action='account.verify'", [id])).rows)
      .toEqual([{ actor }]);
    try {
      await db.query("UPDATE app_settings SET value='31000.00' WHERE key='daily_limit_verified'");
      expect((await request('/accounts/' + id, 200, id)).dailyLimit).toBe('31000.00');
    } finally {
      await db.query("UPDATE app_settings SET value='30000.00' WHERE key='daily_limit_verified'");
    }
  });

  it('only support can block and unblock, with reasons and one open interval', async () => {
    const path = '/accounts/' + id;
    for (const action of ['block', 'unblock']) {
      await request(path + '/' + action, 403, admin, { reason: 'review' });
      await request(path + '/' + action, 400, support, { reason: '  ' });
      await Promise.all([1, 2].map(() => request(path + '/' + action, 200, support, { reason: action })));
      expect((await statuses.getStatus(id)).blocked).toBe(action === 'block');
      if (action === 'block') {
        await expect(wallets.hold(wallet, new Decimal('1'), 'test')).rejects.toThrow(WalletBlockedError);
        await request('/wallets/' + wallet + '/balance', 200, id);
      }
    }
    expect((await db.query('SELECT reason,unblocked_at IS NOT NULL AS closed FROM account_blocks WHERE account_id=$1', [id])).rows)
      .toEqual([{ reason: 'block', closed: true }]);
    expect((await db.query('SELECT reason FROM audit_log WHERE entity_id=$1 AND actor=$2 ORDER BY id', [id, support])).rows)
      .toEqual([{ reason: 'block' }, { reason: 'unblock' }]);
  });

  it('sums exact ledger amounts and pages newest first with deterministic ties', async () => {
    await db.query(`INSERT INTO ledger_entries(wallet_id,bucket,entry_type,amount,created_by,reason)
      VALUES ($1,'AVAILABLE','TOPUP',100.11,'test','seed'),
             ($1,'AVAILABLE','HOLD',30.10,'test','seed'),
             ($1,'HELD','HOLD',30.10,'test','seed'),
             ($1,'HELD','CAPTURE',10.01,'test','seed'),
             ($1,'HELD','HOLD_RELEASE',5.02,'test','seed'),
             ($1,'AVAILABLE','HOLD_RELEASE',5.02,'test','seed')`, [wallet]);
    const path = '/wallets/' + wallet;
    expect(await request(path + '/balance', 200, id))
      .toEqual({ availableBalance: '75.03', heldBalance: '15.07' });
    const page = await request(path + '/transactions?page=2&limit=2', 200, id);
    expect(page.items.map((item: { entryType: string }) => item.entryType)).toEqual(['CAPTURE', 'HOLD']);
    expect(page.total).toBe(6);
    await request(path + '/transactions?page=0', 400, id);
    await request(path + '/transactions?limit=101', 400, id);
    await request(path + '/transactions', 401);
    await request('/accounts/bad', 400, support);
    const missing = randomUUID();
    await request('/accounts/' + missing, 404, support);
    expect((await statuses.getStatus(missing)).exists).toBe(false);
    const other = await request('/accounts', 201, undefined, { name: 'Other', phone: '+2011' + serial++, password: 'TestPassword1!' });
    await request(path + '/balance', 403, other.id);
    await request(path + '/transactions', 403, other.id);
    await request('/accounts/' + id, 403, other.id);
  });
});
