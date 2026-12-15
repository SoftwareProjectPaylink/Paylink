import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { AppModule } from '../../app.module';
import { PG_POOL } from '../db/db.tokens';
import { resetTestSchema, testDatabaseUrl } from '../db/test-database';
import { Accounts } from '../../modules/accounts-wallet/application/accounts';
import { GuardedWallet } from '../../modules/accounts-wallet/infrastructure/guarded-wallet';
import { WALLET_OPERATIONS_PORT, WalletOperationsPort } from '../../modules/accounts-wallet/domain/ports';
import { AdminConfiguration } from '../../modules/fees-commissions/application/admin-configuration';

jest.setTimeout(60000);
type Event = { action: string; actor: string; entityType: string; entityId: string; reason: string };
type Operation = { run: () => Promise<unknown>; events: Event[] };
const operationNames = [
  'registration', 'verify', 'block', 'unblock', 'card top-up', 'cash top-up', 'credit', 'hold',
  'release', 'capture', 'failed refund', 'captured refund', 'list settings', 'edit settings',
  'list fee rules', 'edit fee rule', 'create promotion', 'edit promotion',
];

describe('M1 audit completeness and atomicity (PostgreSQL)', () => {
  let app: INestApplication, db: Pool, accounts: Accounts, wallets: WalletOperationsPort;
  let writes: GuardedWallet, config: AdminConfiguration;
  const admin = randomUUID(), support = randomUUID(), agent = randomUUID(), agentWallet = randomUUID();
  const failed = { paymentState: 'Failed' as const, reason: 'Biller definitively refused payment' };
  const approved = { paymentState: 'Completed' as const, approvedBy: support, reason: 'Support approved full refund' };
  let phone = 60000000;
  const amount = (value: string) => new Decimal(value);
  const reportPath = path.resolve(__dirname, '../../../docs/sql/m1-ledger-without-audit.sql');
  const report = () => readFileSync(reportPath, 'utf8');

  beforeAll(async () => {
    const databaseUrl = testDatabaseUrl(process.env.DATABASE_URL);
    // This suite needs a whole-database invariant, independent of other suites'
    // intentionally unaudited SQL fixtures. The helper verifies paylink_test.
    const setup = new Pool({ connectionString: databaseUrl });
    try {
      const client = await setup.connect();
      try { await resetTestSchema(client); } finally { client.release(); }
      await runner({ databaseUrl, dir: path.resolve(__dirname, '../../../migrations'),
        direction: 'up', migrationsTable: 'pgmigrations', log: () => undefined });
    } finally { await setup.end(); }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(PG_POOL); accounts = app.get(Accounts); wallets = app.get(WALLET_OPERATIONS_PORT);
    writes = app.get(GuardedWallet); config = app.get(AdminConfiguration);
    for (const [id, role] of [[admin, 'admin'], [support, 'support'], [agent, 'agent']]) {
      await db.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
        VALUES ($1,$2,$2,$3,'verified','active')`, [id, role, id]);
    }
    await db.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [agentWallet, agent]);
    await db.query(`
      CREATE TABLE audit_test_failure(action text PRIMARY KEY);
      CREATE FUNCTION fail_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM audit_test_failure WHERE action=NEW.action) THEN
          RAISE EXCEPTION 'injected audit insert failure';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fail_test_audit_insert BEFORE INSERT ON audit_log
        FOR EACH ROW EXECUTE FUNCTION fail_test_audit();
    `);
  });
  afterAll(async () => {
    try {
      await db?.query(`DROP TRIGGER IF EXISTS fail_test_audit_insert ON audit_log;
        DROP FUNCTION IF EXISTS fail_test_audit(); DROP TABLE IF EXISTS audit_test_failure;`);
    } finally { await app?.close(); }
  });

  async function customer() {
    const account = await accounts.register('Audit fixture', '+2011' + phone++);
    await wallets.credit(account.walletId, amount('100'), 'Audit fixture funding', randomUUID());
    return account;
  }

  async function prepare(name: string): Promise<Operation> {
    const account = await customer(), wallet = account.walletId, ref = randomUUID();
    const event = (action: string, actor: string, entityType: string, entityId: string, reason: string): Event =>
      ({ action, actor, entityType, entityId, reason });
    const moneyEvent = (action: string, reason: string, actor = 'payments') =>
      event('wallet.' + action, actor, 'wallet', wallet, reason);
    const decision = { billerCode: 'PROMOBILLER', startsAt: '2020-01-01T00:00:00Z',
      endsAt: '2020-01-02T00:00:00Z', active: false, reason: 'Audit promotion change' };
    switch (name) {
      case 'registration': {
        const events: Event[] = [];
        return { events, run: async () => {
          const registered = await accounts.register('Audit registration', '+2011' + phone++);
          events.push(event('account.register', registered.id, 'account', registered.id, 'Customer registration'),
            event('wallet.create', registered.id, 'wallet', registered.walletId, 'Customer registration'));
          return registered;
        } };
      }
      case 'verify':
      case 'block':
      case 'unblock': {
        if (name === 'unblock') await accounts.change(account.id, 'block', support, 'Prepare blocked account');
        return { run: () => accounts.change(account.id, name, support, 'Audit account change'),
          events: [event('account.' + name, support, 'account', account.id, 'Audit account change')] };
      }
      case 'card top-up':
      case 'cash top-up': {
        const method = name === 'card top-up' ? 'CARD' : 'AGENT_CASH';
        const actor = method === 'CARD' ? account.id : agent;
        return { run: () => writes.topUp(wallet, amount('10'), ref, method, actor, method === 'CARD' ? undefined : agentWallet),
          events: [moneyEvent('topup', method, actor)] };
      }
      case 'credit': return { run: () => wallets.credit(wallet, amount('10'), 'Audited adjustment', ref),
        events: [moneyEvent('credit', 'Audited adjustment')] };
      case 'hold': return { run: () => wallets.hold(wallet, amount('10'), ref),
        events: [moneyEvent('hold', 'Reserve payment funds')] };
      case 'release':
      case 'capture':
      case 'failed refund':
      case 'captured refund': {
        await wallets.hold(wallet, amount('10'), ref);
        if (name === 'captured refund') await wallets.capture(wallet, ref, amount('2.50'), agentWallet);
        if (name === 'release') return { run: () => wallets.release(wallet, ref, failed),
          events: [moneyEvent('release', failed.reason)] };
        if (name === 'capture') return { run: () => wallets.capture(wallet, ref, amount('2.50'), agentWallet),
          events: [moneyEvent('capture', 'Settle reserved funds and distribute fees')] };
        return { run: () => wallets.refund(ref, name === 'failed refund' ? failed : approved),
          events: [moneyEvent('refund', name === 'failed refund' ? failed.reason : approved.reason,
            name === 'failed refund' ? 'payments' : support)] };
      }
      case 'list settings':
      case 'list fee rules': {
        const kind = name === 'list settings' ? 'settings' : 'fee-rules';
        return { run: () => config.list(kind, admin),
          events: [event(kind + '.list', admin, kind, kind, 'Admin configuration review')] };
      }
      case 'edit settings': return { run: () => config.setting('commission_rate', '0.40', admin, 'Audit rate change'),
        events: [event('settings.update', admin, 'setting', 'commission_rate', 'Audit rate change')] };
      case 'edit fee rule': {
        const { rows } = await db.query("SELECT id FROM fee_rules WHERE biller_code='PROMOBILLER'");
        const id = rows[0].id as string;
        return { run: () => config.feeRule(id, { strategy: 'FIXED', params: { amount: '0.00' }, active: true,
          reason: 'Audit fee rule change' }, admin),
        events: [event('fee-rule.update', admin, 'fee-rule', id, 'Audit fee rule change')] };
      }
      case 'create promotion':
      case 'edit promotion': {
        await db.query("DELETE FROM fee_promotions WHERE biller_code='PROMOBILLER'");
        const current = name === 'edit promotion' ? await config.promotion(undefined, decision, admin) : undefined;
        const events: Event[] = [];
        return { events, run: async () => {
          const result = await config.promotion(current?.id, { ...decision, active: true }, admin);
          events.push(event(current ? 'promotion.update' : 'promotion.create', admin, 'promotion', result.id, decision.reason));
          return result;
        } };
      }
      default: throw new Error('Missing audit case: ' + name);
    }
  }

  async function auditCursor() {
    return (await db.query('SELECT COALESCE(max(id),0)::text AS id FROM audit_log')).rows[0].id as string;
  }

  it.each(operationNames)('%s emits exactly one complete audit per documented event', async name => {
    const operation = await prepare(name);
    const cursor = await auditCursor();
    const before = Date.now();
    await operation.run();
    const after = Date.now();
    const { rows } = await db.query('SELECT * FROM audit_log WHERE id>$1 ORDER BY id', [cursor]);
    expect(rows).toHaveLength(operation.events.length);
    for (const [index, expected] of operation.events.entries()) {
      expect(rows[index]).toMatchObject({ actor: expected.actor, action: expected.action,
        entity_type: expected.entityType, entity_id: expected.entityId, reason: expected.reason });
      expect(rows[index].occurred_at).toBeInstanceOf(Date);
      expect(rows[index].occurred_at.getTime()).toBeGreaterThanOrEqual(before);
      expect(rows[index].occurred_at.getTime()).toBeLessThanOrEqual(after);
      if (expected.action.startsWith('wallet.') && expected.action !== 'wallet.create') {
        const ids = rows[index].metadata.ledgerEntryIds as string[];
        expect(ids.length).toBeGreaterThan(0);
        const entries = await db.query('SELECT id::text AS id FROM ledger_entries WHERE id=ANY($1::bigint[])', [ids]);
        expect(entries.rowCount).toBe(ids.length);
        if (name === 'capture' || name === 'captured refund') expect(ids).toHaveLength(3);
      }
    }
  });

  const rollbackNames = [...operationNames, 'wallet creation'];
  it.each(rollbackNames)('%s rolls back when PostgreSQL rejects the audit insert', async name => {
    const operation = await prepare(name === 'wallet creation' ? 'registration' : name);
    const actions: Record<string, string> = {
      registration: 'account.register', 'wallet creation': 'wallet.create', verify: 'account.verify', block: 'account.block',
      unblock: 'account.unblock', 'card top-up': 'wallet.topup', 'cash top-up': 'wallet.topup', credit: 'wallet.credit',
      hold: 'wallet.hold', release: 'wallet.release', capture: 'wallet.capture',
      'failed refund': 'wallet.refund', 'captured refund': 'wallet.refund',
      'list settings': 'settings.list', 'edit settings': 'settings.update', 'list fee rules': 'fee-rules.list',
      'edit fee rule': 'fee-rule.update', 'create promotion': 'promotion.create', 'edit promotion': 'promotion.update',
    };
    const snapshot = async () => {
      const state: string[] = [];
      for (const table of ['accounts', 'wallets', 'ledger_entries', 'holds', 'topups', 'commissions',
        'account_blocks', 'app_settings', 'fee_rules', 'fee_promotions', 'audit_log']) {
        // Table names are a fixed test-only list. JSON stays text to preserve exact money.
        const { rows } = await db.query(`SELECT COALESCE(jsonb_agg(row ORDER BY row::text),'[]')::text AS state
          FROM (SELECT to_jsonb(t) AS row FROM ${table} t) contents`);
        state.push(rows[0].state);
      }
      return state;
    };
    const before = await snapshot();
    await db.query('INSERT INTO audit_test_failure VALUES ($1)', [actions[name]]);
    try { await expect(operation.run()).rejects.toThrow('injected audit insert failure'); }
    finally { await db.query('DELETE FROM audit_test_failure'); }
    expect(await snapshot()).toEqual(before);
  });

  it.each([7, 20261215, 4294967295])('covers every ledger entry after a random sequence with seed %i', async seed => {
    let state = seed >>> 0;
    // Use high bits so adjacent choices do not follow the LCG's low-bit cycle.
    const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 16; };
    const account = await customer(), wallet = account.walletId;
    for (let index = 0; index < 40; index++) {
      const ref = randomUUID();
      const holdAmount = new Decimal((next() % 900 + 100).toString()).div('100');
      await writes.topUp(wallet, holdAmount, randomUUID(), 'CARD', account.id);
      const held = await wallets.hold(wallet, holdAmount, ref);
      expect(await wallets.hold(wallet, holdAmount, ref)).toEqual(held);
      switch (next() % 4) {
        case 0: await wallets.release(wallet, ref, failed); break;
        case 1: await wallets.refund(ref, failed); break;
        default: {
          await wallets.capture(wallet, ref, amount('0.50'), next() % 2 ? agentWallet : undefined);
          if (next() % 2) {
            const refunded = await wallets.refund(ref, approved);
            expect(await wallets.refund(ref, approved)).toEqual(refunded);
          }
        }
      }
      expect((await db.query(report())).rows).toEqual([]);
    }
    expect((await db.query(`SELECT l.id FROM ledger_entries l LEFT JOIN audit_log a
      ON a.metadata->'ledgerEntryIds' ? l.id::text GROUP BY l.id HAVING count(a.id)<>1`)).rows).toEqual([]);
  });

  it('reports an unaudited entry even when its paymentRef already has another audited operation', async () => {
    const account = await customer(), ref = randomUUID();
    await wallets.hold(account.walletId, amount('1'), ref);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(`INSERT INTO ledger_entries(wallet_id,bucket,entry_type,amount,payment_ref,created_by,reason)
        VALUES ($1,'AVAILABLE','ADJUSTMENT','1.00',$2,'test','Unaudited negative control') RETURNING id::text`, [account.walletId, ref]);
      const missing = await client.query(report());
      expect(missing.rows.map(row => row.id)).toEqual([inserted.rows[0].id]);
    } finally { await client.query('ROLLBACK'); client.release(); }
    expect((await db.query(report())).rows).toEqual([]);
  });

  it('recognizes historical capture audits across payer, system and agent wallets', async () => {
    const account = await customer(), ref = randomUUID();
    await wallets.hold(account.walletId, amount('10'), ref);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const system = (await client.query(`SELECT w.id FROM wallets w JOIN accounts a ON a.id=w.account_id
        WHERE a.type='system'`)).rows[0].id as string;
      await client.query(`INSERT INTO ledger_entries(wallet_id,payment_ref,entry_type,bucket,amount,created_by,reason)
        VALUES ($1,$4,'CAPTURE','HELD','10','payments','Historical capture'),
               ($2,$4,'FEE_INCOME','AVAILABLE','2.50','payments','Historical gross fee'),
               ($3,$4,'COMMISSION','AVAILABLE','1.00','payments','Historical commission')`,
      [account.walletId, system, agentWallet, ref]);
      await client.query(`INSERT INTO audit_log(actor,action,entity_type,entity_id,reason,metadata)
        VALUES ('payments','wallet.capture','wallet',$1,'Historical capture',jsonb_build_object('paymentRef',$2::text))`,
      [account.walletId, ref]);
      expect((await client.query(report())).rows).toEqual([]);
    } finally { await client.query('ROLLBACK'); client.release(); }
    expect((await db.query(report())).rows).toEqual([]);
  });
});
