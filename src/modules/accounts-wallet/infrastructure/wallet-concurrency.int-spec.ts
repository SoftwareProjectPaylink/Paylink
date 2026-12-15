import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Decimal from 'decimal.js';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { PostgresAuditAdapter } from '../../../common/audit/postgres-audit.adapter';
import { Queryable } from '../../../common/db/queryable';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { TransactionService } from '../../../common/db/transaction.service';
import { HoldResult, InsufficientFundsError } from '../domain/ports';
import { GuardedWallet } from './guarded-wallet';
import { WalletReads } from './wallet-reads';
import { WalletWriter } from './wallet-writer';
import { FeeCalculator } from '../../fees-commissions/application/fee-calculator';
import { FeeStrategyFactory } from '../../fees-commissions/domain/fee-strategy.factory';

jest.setTimeout(60000);

// A timeout makes a failed participant release peers instead of hanging Jest.
function barrier(participants: number) {
  let arrived = 0;
  let open!: () => void;
  let fail!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { open = resolve; fail = reject; });
  const timer = setTimeout(() => fail(new Error('Concurrency barrier timed out')), 20000);
  return async () => {
    if (++arrived === participants) {
      clearTimeout(timer);
      open();
    }
    await ready;
  };
}

// Uses the production transaction helper and real pool connections.
// The barrier runs before the production wallet lock.
class ConcurrentTransactions extends TransactionService {
  readonly backends = new Set<number>();
  readonly isolation = new Set<string>();
  constructor(pool: Pool, private readonly start: () => Promise<void>) { super(pool); }

  override withTransaction<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
    return super.withTransaction(async db => {
      const { rows } = await db.query(`SELECT pg_backend_pid() AS pid,
        current_setting('transaction_isolation') AS isolation`);
      const row = rows[0] as { pid: number; isolation: string };
      this.backends.add(row.pid);
      this.isolation.add(row.isolation);
      await this.start();
      return work(db);
    });
  }
}

// Test-only read-then-write baseline. Every balance read finishes before
// any caller is allowed to insert the hold's ledger pair.
class RacingReads extends WalletReads {
  constructor(pool: Pool, private readonly readTogether: () => Promise<void>) { super(pool); }
  override async balance(id: string, db?: Queryable) {
    const result = await super.balance(id, db);
    await this.readTogether();
    return result;
  }
}

type Outcome = { result: HoldResult } | { error: unknown };
const cases = [{ n: 2, k: 1 }, { n: 20, k: 7 }, { n: 100, k: 37 }];

describe('Hard case 4: real concurrent wallet holds', () => {
  let pool: Pool;
  let reads: WalletReads;
  let audit: PostgresAuditAdapter;
  let fees: FeeCalculator;
  const amount = new Decimal('10.01');

  function locked(tx: TransactionService) {
    return new GuardedWallet(tx, reads, (db, blocked) => new WalletWriter(db, reads, audit, fees, blocked));
  }

  async function fixture(k: number) {
    const account = randomUUID(), wallet = randomUUID();
    await pool.query(`INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
      VALUES ($1,'customer','Concurrency fixture',$2,'basic','active')`, [account, account]);
    await pool.query('INSERT INTO wallets(id,account_id) VALUES ($1,$2)', [wallet, account]);
    await locked(new TransactionService(pool)).credit(wallet, amount.times(k), 'Concurrency fixture', randomUUID());
    return wallet;
  }

  beforeAll(async () => {
    const connectionString = testDatabaseUrl(process.env.DATABASE_URL);
    await runner({ databaseUrl: connectionString, dir: path.resolve(__dirname, '../../../../migrations'),
      direction: 'up', migrationsTable: 'pgmigrations', log: () => undefined });
    pool = new Pool({ connectionString, max: 100, connectionTimeoutMillis: 10000,
      statement_timeout: 30000 });
    reads = new WalletReads(pool);
    audit = new PostgresAuditAdapter(pool);
    fees = new FeeCalculator(pool, new FeeStrategyFactory());
  });
  afterAll(async () => { await pool?.end(); });

  async function verify(wallet: string, successfulHolds: number, k: number) {
    const balance = await reads.balance(wallet);
    const available = amount.times(k - successfulHolds);
    const held = amount.times(successfulHolds);
    expect(balance).toEqual({ availableBalance: available, heldBalance: held });
    const { rows } = await pool.query(`SELECT
      COALESCE(SUM(amount) FILTER (WHERE entry_type='ADJUSTMENT'),0)::text AS funding,
      COALESCE(SUM(amount) FILTER (WHERE entry_type='HOLD' AND bucket='AVAILABLE'),0)::text AS debits,
      COALESCE(SUM(amount) FILTER (WHERE entry_type='HOLD' AND bucket='HELD'),0)::text AS credits,
      COUNT(*) FILTER (WHERE entry_type='HOLD')::int AS legs
      FROM ledger_entries WHERE wallet_id=$1`, [wallet]);
    expect(new Decimal(rows[0].funding).minus(rows[0].debits)).toEqual(available);
    expect(new Decimal(rows[0].credits)).toEqual(held);
    expect(new Decimal(rows[0].debits)).toEqual(held);
    expect(available.plus(held)).toEqual(amount.times(k));
    expect(rows[0].legs).toBe(2 * successfulHolds);
    expect((await pool.query('SELECT id FROM holds WHERE wallet_id=$1', [wallet])).rowCount).toBe(successfulHolds);
    expect((await pool.query(`SELECT id FROM audit_log WHERE entity_id=$1 AND action='wallet.hold'`,
      [wallet])).rowCount).toBe(successfulHolds);
    expect((await pool.query(`SELECT payment_ref FROM ledger_entries WHERE wallet_id=$1
      GROUP BY wallet_id,payment_ref,entry_type,bucket HAVING count(*)>1`, [wallet])).rows).toEqual([]);
    expect((await pool.query(`SELECT payment_ref FROM ledger_entries WHERE wallet_id=$1 AND entry_type='HOLD'
      GROUP BY payment_ref HAVING count(*)<>2 OR count(DISTINCT bucket)<>2 OR min(amount)<>max(amount)`,
    [wallet])).rows).toEqual([]);
    return balance;
  }

  for (const mode of ['naive', 'locked'] as const) {
    it.each(cases)(mode + ' with N=$n and K=$k', async ({ n, k }) => {
      const wallet = await fixture(k);
      const tx = new ConcurrentTransactions(pool, barrier(n));
      const baseline = mode === 'naive' ? new RacingReads(pool, barrier(n)) : reads;
      const service = locked(tx);
      const refs = Array.from({ length: n }, () => randomUUID());
      const started = performance.now();
      const outcomes: Outcome[] = await Promise.all(refs.map(async ref => {
        try {
          const result = mode === 'locked' ? await service.hold(wallet, amount, ref) :
            await tx.withTransaction(db => new WalletWriter(db, baseline, audit, fees).hold(wallet, amount, ref));
          return { result };
        } catch (error) { return { error }; }
      }));
      const elapsed = Math.round(performance.now() - started);
      expect(tx.backends.size).toBe(n);
      expect([...tx.isolation]).toEqual(['read committed']);
      const succeeded = outcomes.filter(outcome => 'result' in outcome).length;
      const rejected = outcomes.filter(outcome => 'error' in outcome);
      // The negative control must demonstrate the race on every run.
      const expectedSuccesses = mode === 'locked' ? k : n;
      expect(succeeded).toBe(expectedSuccesses);
      expect(rejected).toHaveLength(n - expectedSuccesses);
      for (const outcome of rejected) {
        expect((outcome as { error: unknown }).error).toBeInstanceOf(InsufficientFundsError);
      }
      const balance = await verify(wallet, succeeded, k);
      expect(balance.availableBalance.gte(0)).toBe(mode === 'locked');
      // Check every committed AVAILABLE prefix, including the initial credit.
      const prefix = await pool.query(`SELECT min(balance)::text AS minimum FROM (
        SELECT SUM(CASE WHEN entry_type='HOLD' THEN -amount ELSE amount END)
          OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) AS balance
        FROM ledger_entries WHERE wallet_id=$1 AND bucket='AVAILABLE') history`, [wallet]);
      expect(new Decimal(prefix.rows[0].minimum).gte(0)).toBe(mode === 'locked');
      console.info(JSON.stringify({ mode, n, k, succeeded, rejected: rejected.length,
        available: balance.availableBalance.toFixed(2), held: balance.heldBalance.toFixed(2), elapsedMs: elapsed }));
    });
  }

  it('returns the same result for two concurrent calls with one paymentRef', async () => {
    const wallet = await fixture(1), ref = randomUUID();
    const tx = new ConcurrentTransactions(pool, barrier(2));
    const service = locked(tx);
    const results = await Promise.all([service.hold(wallet, amount, ref), service.hold(wallet, amount, ref)]);
    expect(tx.backends.size).toBe(2);
    expect(results[0]).toEqual(results[1]);
    await verify(wallet, 1, 1);
  });
});
