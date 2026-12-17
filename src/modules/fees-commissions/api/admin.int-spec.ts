import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { AppModule } from '../../../app.module';
import { AUDIT_PORT, AuditPort } from '../../../common/audit/audit.port';
import { PG_POOL } from '../../../common/db/db.tokens';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { FEE_CALCULATOR_PORT, FeeCalculatorPort } from '../domain/ports/fee-calculator.port';
import { WALLET_OPERATIONS_PORT, WalletOperationsPort } from '../../accounts-wallet/domain/ports';

jest.setTimeout(30000);
describe('Admin configuration and agent commission (PostgreSQL)', () => {
  let app: INestApplication, db: Pool, fees: FeeCalculatorPort, wallets: WalletOperationsPort;
  const admin = randomUUID(), support = randomUUID(), agent = randomUUID(), agentWallet = randomUUID();
  const at = new Date('2020-01-01T00:00:00Z');
  const fee = () => fees.calculate({ billerCode: 'ELECTROCO', amount: new Decimal('100'), at });
  async function request(method: string, route: string, status: number, actor: string | undefined = admin, body?: object) {
    const response = await fetch((await app.getUrl()) + route, {
      method, headers: { 'content-type': 'application/json', ...(actor ? { 'x-actor-id': actor } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    expect(response.status).toBe(status);
    return result;
  }
  beforeAll(async () => {
    await runner({ databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../migrations'), direction: 'up', migrationsTable: 'pgmigrations',
      log: () => undefined });
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    db = app.get(PG_POOL); fees = app.get(FEE_CALCULATOR_PORT); wallets = app.get(WALLET_OPERATIONS_PORT);
    for (const [id, role] of [[admin, 'admin'], [support, 'support'], [agent, 'agent']]) {
      await db.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
        VALUES ($1,$2,$2,$3,'verified','active')`, [id, role, id]);
    }
    await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [agentWallet, agent]);
  });
  afterAll(async () => { await app?.close(); });

  it('edits fees through the API and audits the admin and old/new values', async () => {
    const rules = await request('GET', '/admin/fee-rules', 200);
    const rule = rules.find((item: { billerCode: string }) => item.billerCode === 'ELECTROCO');
    expect((await fee()).fee.toFixed(2)).toBe('2.50');
    const body = { strategy: 'FIXED', params: { amount: '3.75' }, active: true, reason: 'New utility fee' };
    try {
      await request('PUT', '/admin/fee-rules/' + rule.id, 200, admin, body);
      expect((await fee()).fee.toFixed(2)).toBe('3.75');
      const audit = (await db.query("SELECT actor,reason,metadata FROM audit_log WHERE entity_id=$1 AND action='fee-rule.update'", [rule.id])).rows;
      expect(audit).toMatchObject([{ actor: admin, reason: body.reason,
        metadata: { old: { params: { amount: '2.50' } }, new: { params: { amount: '3.75' } } } }]);
    } finally {
      await request('PUT', '/admin/fee-rules/' + rule.id, 200, admin,
        { ...body, params: { amount: '2.50' }, reason: 'Restore fixture' });
    }
  });

  it('reads commission settings afresh without an intervening fee calculation and returns zero without an agent', async () => {
    expect((await fees.commissionFor(new Decimal('2.50'), agentWallet)).toFixed(2)).toBe('1.00');
    const oldRate = (await db.query("SELECT value FROM app_settings WHERE key='commission_rate'")).rows[0].value as string;
    try {
      await request('PUT', '/admin/settings/commission_rate', 200, admin, { value: '0.25', reason: 'Rate change' });
      expect((await fees.commissionFor(new Decimal('2.50'), agentWallet)).toFixed(2)).toBe('0.63');
      expect((await fees.commissionFor(new Decimal('2.50'))).toFixed(2)).toBe('0.00');
      const audit = (await db.query("SELECT actor,metadata FROM audit_log WHERE entity_id='commission_rate' AND action='settings.update' ORDER BY id DESC LIMIT 1")).rows[0];
      expect(audit).toMatchObject({ actor: admin, metadata: {
        old: { commission_rate: oldRate, agent_commission_percent: '40' },
        new: { commission_rate: '0.25', agent_commission_percent: '25' },
      } });
      const settings = await request('GET', '/admin/settings', 200);
      expect(settings).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: 'agent_commission_percent', value: '25' }),
      ]));
    } finally {
      await request('PUT', '/admin/settings/agent_commission_percent', 200, admin, { value: '40', reason: 'Restore fixture' });
    }
  });

  it('creates and edits a promotion with immediate effects and rejects a duplicate biller', async () => {
    const body = { billerCode: 'TOPUPNET', startsAt: '2020-01-01T00:00:00Z',
      endsAt: '2020-01-02T00:00:00Z', active: true, reason: 'Mobile campaign' };
    const promotion = await request('POST', '/admin/promotions', 201, admin, body);
    const mobile = () => fees.calculate({ billerCode: 'TOPUPNET', amount: new Decimal('200'), at });
    try {
      expect((await mobile()).fee.toFixed(2)).toBe('0.00');
      await request('POST', '/admin/promotions', 409, admin, body);
      await request('PUT', '/admin/promotions/' + promotion.id, 200, admin, { ...body, active: false });
      expect((await mobile()).fee.toFixed(2)).toBe('3.00');
      expect((await db.query("SELECT action FROM audit_log WHERE entity_id=$1 ORDER BY id", [promotion.id])).rows)
        .toEqual([{ action: 'promotion.create' }, { action: 'promotion.update' }]);
    } finally { await db.query('DELETE FROM fee_promotions WHERE id=$1', [promotion.id]); }
  });

  it.each([
    ['/admin/settings/commission_rate', { value: '-0.1', reason: 'bad' }],
    ['/admin/settings/commission_rate', { value: '1.01', reason: 'bad' }],
    ['/admin/settings/daily_limit_basic', { value: '-1', reason: 'bad' }],
    ['/admin/settings/commission_rate', { value: 0.25, reason: 'bad' }],
    ['/admin/settings/commission_rate', { value: '0.25', reason: ' ' }],
  ])('rejects invalid configuration at %s', async (route, body) => {
    await request('PUT', route, 400, admin, body);
  });

  it('rejects unsorted tiers, invalid promotion dates and unknown resources', async () => {
    const rules = await request('GET', '/admin/fee-rules', 200);
    const id = rules.find((rule: { billerCode: string }) => rule.billerCode === 'NETCO').id;
    await request('PUT', '/admin/fee-rules/' + id, 400, admin, { strategy: 'TIERED', active: true, reason: 'bad',
      params: { tiers: [{ max: '200', fee: '2' }, { max: '100', fee: '4' }] } });
    await request('PUT', '/admin/fee-rules/' + id, 400, admin, { strategy: 'PERCENTAGE', active: true, reason: 'bad',
      params: { rate: '1.01', min: '1' } });
    await request('POST', '/admin/promotions', 400, admin, { billerCode: 'NETCO',
      startsAt: '2020-01-02T00:00:00Z', endsAt: '2020-01-01T00:00:00Z', active: true, reason: 'bad' });
    await request('PUT', '/admin/settings/unknown', 404, admin, { value: '1', reason: 'unknown' });
    await request('PUT', '/admin/fee-rules/' + randomUUID(), 404, admin,
      { strategy: 'FIXED', params: { amount: '1' }, active: true, reason: 'unknown' });
  });

  it('guards every admin endpoint and audits reads', async () => {
    for (const [method, route, body] of [
      ['GET', '/admin/settings', undefined], ['GET', '/admin/fee-rules', undefined],
      ['PUT', '/admin/settings/commission_rate', { value: '0.4', reason: 'test' }],
      ['PUT', '/admin/fee-rules/' + randomUUID(), {}],
      ['POST', '/admin/promotions', {}], ['PUT', '/admin/promotions/' + randomUUID(), {}],
    ] as const) {
      await request(method, route, 401, '', body);
      await request(method, route, 403, support, body);
      await request(method, route, 403, agent, body);
    }
    await request('GET', '/admin/settings', 200);
    await request('GET', '/admin/fee-rules', 200);
    const actions = (await db.query('SELECT action FROM audit_log WHERE actor=$1', [admin])).rows.map(row => row.action);
    expect(actions).toEqual(expect.arrayContaining(['settings.list', 'fee-rules.list']));
  });

  it('rolls back settings and commission capture when auditing fails', async () => {
    const port = app.get<AuditPort>(AUDIT_PORT);
    const spy = jest.spyOn(port, 'record').mockRejectedValueOnce(new Error('audit offline'));
    try {
      await request('PUT', '/admin/settings/commission_rate', 500, admin, { value: '0.1', reason: 'rollback' });
      expect((await fees.commissionFor(new Decimal('2.50'), agentWallet)).toFixed(2)).toBe('1.00');
      expect((await db.query("SELECT value FROM app_settings WHERE key='agent_commission_percent'")).rows)
        .toEqual([{ value: '40' }]);
    } finally { spy.mockRestore(); }
    await wallets.credit(agentWallet, new Decimal('10'), 'Fixture', randomUUID());
    const ref = randomUUID();
    await wallets.hold(agentWallet, new Decimal('5'), ref);
    const failure = jest.spyOn(port, 'record').mockRejectedValueOnce(new Error('audit offline'));
    try { await expect(wallets.capture(agentWallet, ref, new Decimal('2.50'), agentWallet)).rejects.toThrow('audit offline'); }
    finally { failure.mockRestore(); }
    expect((await db.query('SELECT id FROM commissions WHERE payment_ref=$1', [ref])).rowCount).toBe(0);
    expect((await db.query("SELECT id FROM ledger_entries WHERE payment_ref=$1 AND entry_type IN ('CAPTURE','COMMISSION','FEE_INCOME')", [ref])).rowCount).toBe(0);
    const results = await Promise.all([0, 1].map(() => wallets.capture(agentWallet, ref, new Decimal('2.50'), agentWallet)));
    expect(results[0]).toEqual(results[1]);
    expect((await db.query('SELECT commission_amount FROM commissions WHERE payment_ref=$1', [ref])).rows)
      .toEqual([{ commission_amount: '1.00' }]);
    expect((await db.query("SELECT amount FROM ledger_entries WHERE payment_ref=$1 AND entry_type='COMMISSION'", [ref])).rows)
      .toEqual([{ amount: '1.00' }]);
  });

  it('calculates capture commission from the current rate, preserves replay and skips zero movements', async () => {
    const account = randomUUID(), wallet = randomUUID();
    await db.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
      VALUES ($1,'customer','Commission fixture',$2,'basic','active')`, [account, account]);
    await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [wallet, account]);
    await wallets.credit(wallet, new Decimal('30'), 'Fixture', randomUUID());
    try {
      for (const [rate, expected] of [['0', '0.00'], ['0.25', '0.63'], ['1', '2.50']]) {
        await request('PUT', '/admin/settings/commission_rate', 200, admin, { value: rate, reason: 'Commission test' });
        const ref = randomUUID();
        await wallets.hold(wallet, new Decimal('5'), ref);
        if (rate === '0.25') {
          await expect(wallets.capture(wallet, ref, new Decimal('2.50'), agentWallet, new Decimal('1')))
            .rejects.toThrow(/current rate/);
        }
        const captured = await wallets.capture(wallet, ref, new Decimal('2.50'), agentWallet);
        expect(captured.commissionAmount?.toFixed(2)).toBe(expected);
        const entries = (await db.query("SELECT amount FROM ledger_entries WHERE payment_ref=$1 AND entry_type='COMMISSION'", [ref])).rows;
        expect(entries).toEqual(rate === '0' ? [] : [{ amount: expected }]);
        await request('PUT', '/admin/settings/commission_rate', 200, admin, { value: '0.4', reason: 'Change after capture' });
        expect(await wallets.capture(wallet, ref, new Decimal('2.50'), agentWallet)).toEqual(captured);
      }
      const ref = randomUUID();
      await wallets.hold(wallet, new Decimal('5'), ref);
      expect((await wallets.capture(wallet, ref, new Decimal('2.50'))).commissionAmount?.toFixed(2)).toBe('0.00');
      expect((await db.query('SELECT id FROM commissions WHERE payment_ref=$1', [ref])).rowCount).toBe(0);
    } finally {
      await request('PUT', '/admin/settings/commission_rate', 200, admin, { value: '0.40', reason: 'Restore fixture' });
    }
  });
});
