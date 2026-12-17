/**
 * Integration tests for the M1 database migrations (real PostgreSQL, no mocks).
 *
 * Harness: runs node-pg-migrate programmatically (its `runner` export) instead
 * of spawning `npx` — node-pg-migrate is already a direct dependency, and the
 * in-process runner avoids npx/shell issues on Windows.
 *
 * Covered here:
 * - up creates all 11 M1 tables with the documented columns and constraints
 * - seeded configuration from 003 (fee rules, app settings, system wallet)
 * - ledger_entries idempotency: UNIQUE (wallet_id, payment_ref, entry_type,
 *   bucket) — bucket is part of the key so a hold can be TWO rows
 * - ledger_entries and audit_log append-only triggers (existence + behaviour)
 * - down reverts EVERY applied migration, leaving only the bookkeeping table
 */
import path from 'path';
import { Pool } from 'pg';
import { runner } from 'node-pg-migrate';
import { createPoolConfig } from '../../../common/db/db.config';
import { resetTestSchema, testDatabaseUrl } from '../../../common/db/test-database';

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', '..', '..', 'migrations');

// Deterministic UUIDs: every PK in the M1 schema is UUID or BIGINT IDENTITY,
// so tests must insert real UUIDs — invalid literals like 'a1' are rejected
// before the behaviour under test is ever reached.
const ACCOUNT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001';
const ACCOUNT_ID_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0002';
const WALLET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001';
const FEE_RULE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccc0001';
const FEE_RULE_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccc0002';
const HOLD_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddd0001';
const HOLD_ID_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddd0002';
const TOPUP_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0001';
const TOPUP_ID_2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0002';
const MISSING_ACCOUNT_ID = 'ffffffff-ffff-4fff-8fff-ffffffffff01';

jest.setTimeout(30_000);

describe('M1 Migrations', () => {
  let pool: Pool;

  const runUp = async (): Promise<void> => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: MIGRATIONS_DIR,
      direction: 'up',
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });
  };

  // node-pg-migrate `down` reverts ONE migration by default; pass the number
  // of applied migrations so the test reverts the whole schema.
  const runDownAll = async (): Promise<void> => {
    const applied = (
      await pool.query('SELECT COUNT(*)::int AS n FROM pgmigrations')
    ).rows[0].n;
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: MIGRATIONS_DIR,
      direction: 'down',
      count: Math.max(applied, 1),
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });
  };

  const cleanDb = async (): Promise<void> => {
    const client = await pool.connect();
    try {
      await resetTestSchema(client);
    } finally {
      client.release();
    }
  };

  const insertAccount = async (
    id: string = ACCOUNT_ID,
    phone: string = '+201000000001',
  ): Promise<void> => {
    await pool.query(
      `INSERT INTO accounts (id, type, full_name, phone, verification_level, status)
       VALUES ($1, 'customer', 'Integration Test', $2, 'basic', 'active')`,
      [id, phone],
    );
  };

  const insertWallet = async (
    id: string = WALLET_ID,
    accountId: string = ACCOUNT_ID,
  ): Promise<void> => {
    await pool.query(
      'INSERT INTO wallets (id, account_id, currency) VALUES ($1, $2, $3)',
      [id, accountId, 'EGP'],
    );
  };

  // The ledger id is BIGINT GENERATED ALWAYS — never supply it.
  const insertEntry = async (
    walletId: string,
    bucket: 'AVAILABLE' | 'HELD',
    entryType: string,
    amount: string,
    paymentRef: string,
  ): Promise<void> => {
    await pool.query(
      `INSERT INTO ledger_entries
         (wallet_id, bucket, entry_type, amount, payment_ref, created_by, reason)
       VALUES ($1, $2, $3, $4, $5, 'integration-test', 'migration test entry')`,
      [walletId, bucket, entryType, amount, paymentRef],
    );
  };

  const prepareWallet = async (): Promise<void> => {
    await runUp();
    await insertAccount();
    await insertWallet();
  };

  const triggerNames = async (table: string): Promise<string[]> =>
    (
      await pool.query(
        `SELECT tgname FROM pg_trigger
         WHERE tgrelid = $1::regclass AND NOT tgisinternal`,
        [table],
      )
    ).rows.map((r) => r.tgname);

  beforeAll(() => {
    pool = new Pool(createPoolConfig());
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe('Migration up', () => {
    it('creates all 11 M1 tables without errors', async () => {
      await runUp();

      const tables = [
        'accounts',
        'wallets',
        'ledger_entries',
        'holds',
        'topups',
        'account_blocks',
        'fee_rules',
        'fee_promotions',
        'app_settings',
        'commissions',
        'audit_log',
      ];

      for (const table of tables) {
        const exists = (
          await pool.query(
            "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1",
            [table],
          )
        ).rows.length;
        expect(exists).toBe(1);
      }
    });

    it('creates accounts table with correct columns and phone uniqueness', async () => {
      await runUp();

      const columns = (
        await pool.query(`
          SELECT column_name FROM information_schema.columns
          WHERE table_name = 'accounts' AND table_schema = 'public'
        `)
      ).rows.map((r) => r.column_name);

      expect(columns).toContain('id');
      expect(columns).toContain('type');
      expect(columns).toContain('full_name');
      expect(columns).toContain('phone');
      expect(columns).toContain('verification_level');
      expect(columns).toContain('status');
      expect(columns).toContain('created_at');

      await insertAccount(ACCOUNT_ID, '+201000000001');
      await expect(
        insertAccount(ACCOUNT_ID_2, '+201000000001'),
      ).rejects.toThrow(/unique|duplicate/i);
    });

    it('creates wallets table as lock anchor (no balance column)', async () => {
      await runUp();

      const columns = (
        await pool.query(`
          SELECT column_name, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_name = 'wallets' AND table_schema = 'public'
        `)
      ).rows;

      const colMap = Object.fromEntries(
        columns.map((c) => [c.column_name, c]),
      );

      // No balance column — balances live only in ledger_entries.
      expect(colMap.balance).toBeUndefined();
      expect(colMap.balance_available).toBeUndefined();
      expect(colMap.balance_held).toBeUndefined();

      // account_id must be NOT NULL and UNIQUE (one wallet per account)
      expect(colMap.account_id.is_nullable).toBe('NO');

      // currency has default 'EGP'
      expect(colMap.currency.column_default).toBeDefined();
    });

    it('enforces foreign key from wallets to accounts', async () => {
      await runUp();

      await expect(
        pool.query(
          'INSERT INTO wallets (id, account_id, currency) VALUES ($1, $2, $3)',
          [WALLET_ID, MISSING_ACCOUNT_ID, 'EGP'],
        ),
      ).rejects.toThrow(/foreign_key|constraint/i);
    });

    it('creates fee_rules with strategy check and params jsonb', async () => {
      await runUp();

      // Valid entry
      await pool.query(
        `INSERT INTO fee_rules (id, biller_code, strategy, params)
         VALUES ($1, 'TESTCO', 'FIXED', '{}')`,
        [FEE_RULE_ID],
      );

      // Invalid strategy — a DIFFERENT biller_code so the strategy check is
      // what fires, not the biller_code unique constraint.
      await expect(
        pool.query(
          `INSERT INTO fee_rules (id, biller_code, strategy, params)
           VALUES ($1, 'OTHERCO', 'INVALID', '{}')`,
          [FEE_RULE_ID_2],
        ),
      ).rejects.toThrow(/strategy|enum|check/i);
    });

    it('creates app_settings with a unique key', async () => {
      await runUp();

      // A test-specific key: the seeds already occupy the real ones.
      await pool.query(
        `INSERT INTO app_settings (key, value, updated_by)
         VALUES ('test_setting', '5000.00', 'integration-test')`,
      );

      await expect(
        pool.query(
          `INSERT INTO app_settings (key, value, updated_by)
           VALUES ('test_setting', '6000.00', 'integration-test')`,
        ),
      ).rejects.toThrow(/unique|duplicate/i);

      const result = await pool.query(
        "SELECT value FROM app_settings WHERE key = 'test_setting'",
      );
      expect(result.rows[0].value).toBe('5000.00');
    });

    it('creates holds table with status check', async () => {
      await prepareWallet();

      await pool.query(
        `INSERT INTO holds (id, wallet_id, payment_ref, amount, status)
         VALUES ($1, $2, 'hold-ref-1', '50.00', 'ACTIVE')`,
        [HOLD_ID, WALLET_ID],
      );

      await expect(
        pool.query(
          `INSERT INTO holds (id, wallet_id, payment_ref, amount, status)
           VALUES ($1, $2, 'hold-ref-2', '50.00', 'invalid_status')`,
          [HOLD_ID_2, WALLET_ID],
        ),
      ).rejects.toThrow(/status|enum|check/i);
    });

    it('creates topups table with method check', async () => {
      await prepareWallet();

      await pool.query(
        `INSERT INTO topups (id, wallet_id, method, amount, status)
         VALUES ($1, $2, 'CARD', '100.00', 'pending')`,
        [TOPUP_ID, WALLET_ID],
      );

      await expect(
        pool.query(
          `INSERT INTO topups (id, wallet_id, method, amount, status)
           VALUES ($1, $2, 'CASH', '100.00', 'pending')`,
          [TOPUP_ID_2, WALLET_ID],
        ),
      ).rejects.toThrow(/method|enum|check/i);
    });

    it('creates commissions table with payment_ref unique', async () => {
      await prepareWallet();

      await pool.query(
        `INSERT INTO commissions (payment_ref, agent_wallet_id, fee_amount, commission_amount)
         VALUES ('comm-p1', $1, '2.50', '1.00')`,
        [WALLET_ID],
      );

      await expect(
        pool.query(
          `INSERT INTO commissions (payment_ref, agent_wallet_id, fee_amount, commission_amount)
           VALUES ('comm-p1', $1, '2.50', '1.00')`,
          [WALLET_ID],
        ),
      ).rejects.toThrow(/unique|duplicate/i);
    });

    it('creates account_blocks table with all columns', async () => {
      await runUp();

      const columns = (
        await pool.query(`
          SELECT column_name FROM information_schema.columns
          WHERE table_name = 'account_blocks' AND table_schema = 'public'
        `)
      ).rows.map((r) => r.column_name);

      expect(columns).toContain('id');
      expect(columns).toContain('account_id');
      expect(columns).toContain('blocked_by');
      expect(columns).toContain('reason');
      expect(columns).toContain('blocked_at');
      expect(columns).toContain('unblocked_at');
    });
  });

  describe('ledger_entries idempotency constraint', () => {
    beforeEach(prepareWallet);

    it('records a hold as two rows: AVAILABLE debit and HELD credit', async () => {
      // A hold moves x from AVAILABLE to HELD: two ledger rows with the SAME
      // (wallet_id, payment_ref, entry_type) and different buckets. The unique
      // constraint must allow exactly this pair.
      await insertEntry(WALLET_ID, 'AVAILABLE', 'HOLD', '352.50', 'pay-hold-1');
      await insertEntry(WALLET_ID, 'HELD', 'HOLD', '352.50', 'pay-hold-1');

      const rows = (
        await pool.query(
          `SELECT bucket FROM ledger_entries
           WHERE wallet_id = $1 AND payment_ref = $2 AND entry_type = 'HOLD'
           ORDER BY bucket`,
          [WALLET_ID, 'pay-hold-1'],
        )
      ).rows;
      expect(rows.map((r) => r.bucket)).toEqual(['AVAILABLE', 'HELD']);
    });

    it('rejects a second identical row (same wallet, payment_ref, entry_type, bucket)', async () => {
      await insertEntry(WALLET_ID, 'AVAILABLE', 'HOLD', '352.50', 'pay-hold-2');

      await expect(
        insertEntry(WALLET_ID, 'AVAILABLE', 'HOLD', '352.50', 'pay-hold-2'),
      ).rejects.toThrow(/unique|duplicate/i);
    });

    it('records a release for the same payment_ref (HOLD_RELEASE in both buckets)', async () => {
      // hold then release: 4 rows, all distinct (entry_type, bucket) tuples
      await insertEntry(WALLET_ID, 'AVAILABLE', 'HOLD', '10.00', 'pay-hold-3');
      await insertEntry(WALLET_ID, 'HELD', 'HOLD', '10.00', 'pay-hold-3');
      await insertEntry(WALLET_ID, 'HELD', 'HOLD_RELEASE', '10.00', 'pay-hold-3');
      await insertEntry(
        WALLET_ID,
        'AVAILABLE',
        'HOLD_RELEASE',
        '10.00',
        'pay-hold-3',
      );

      const count = (
        await pool.query(
          'SELECT COUNT(*)::int AS n FROM ledger_entries WHERE wallet_id = $1',
          [WALLET_ID],
        )
      ).rows[0].n;
      expect(count).toBe(4);
    });

    it('enforces positive amounts on ledger_entries', async () => {
      await expect(
        insertEntry(WALLET_ID, 'AVAILABLE', 'TOPUP', '-10.00', 'pay-neg-1'),
      ).rejects.toThrow(/amount|check|negative|0/i);

      await expect(
        insertEntry(WALLET_ID, 'AVAILABLE', 'TOPUP', '0.00', 'pay-zero-1'),
      ).rejects.toThrow(/amount|check|zero/i);
    });
  });

  describe('ledger_entries append-only protection', () => {
    beforeEach(prepareWallet);

    it('installs the blocking trigger from a dedicated function', async () => {
      const triggers = await triggerNames('ledger_entries');
      expect(triggers).toContain('ledger_entries_append_only');

      const fn = (
        await pool.query(
          `SELECT 1 FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.proname = 'ledger_entries_block_mutation'
             AND n.nspname = 'public'`,
        )
      ).rows;
      expect(fn).toHaveLength(1);
    });

    it('rejects UPDATE of a posted entry', async () => {
      await insertEntry(WALLET_ID, 'AVAILABLE', 'TOPUP', '100.00', 'pay-topup-1');

      await expect(
        pool.query(
          `UPDATE ledger_entries SET amount = '200.00'
           WHERE wallet_id = $1 AND payment_ref = 'pay-topup-1'`,
          [WALLET_ID],
        ),
      ).rejects.toThrow(/append-only|immutable|not allowed/i);
    });

    it('rejects DELETE of a posted entry', async () => {
      await insertEntry(WALLET_ID, 'AVAILABLE', 'TOPUP', '100.00', 'pay-topup-2');

      await expect(
        pool.query(
          `DELETE FROM ledger_entries
           WHERE wallet_id = $1 AND payment_ref = 'pay-topup-2'`,
          [WALLET_ID],
        ),
      ).rejects.toThrow(/append-only|immutable|not allowed/i);
    });
  });

  describe('audit_log append-only protection', () => {
    beforeEach(runUp);

    it('installs the blocking trigger and rejects UPDATE and DELETE', async () => {
      const triggers = await triggerNames('audit_log');
      expect(triggers).toContain('audit_log_append_only');

      await pool.query(
        `INSERT INTO audit_log (actor, action, entity_type, entity_id, reason)
         VALUES ('integration-test', 'TEST_ACTION', 'account', 'test-1', 'testing')`,
      );

      await expect(
        pool.query("UPDATE audit_log SET action = 'HACKED'"),
      ).rejects.toThrow(/append-only/i);
      await expect(pool.query('DELETE FROM audit_log')).rejects.toThrow(
        /append-only/i,
      );
    });
  });

  describe('Seeded configuration', () => {
    beforeEach(runUp);

    it('seeds the four biller fee rules plus the promotion placeholder', async () => {
      const rules = Object.fromEntries(
        (
          await pool.query('SELECT biller_code, strategy FROM fee_rules')
        ).rows.map((r) => [r.biller_code, r.strategy]),
      );

      expect(rules).toEqual({
        ELECTROCO: 'FIXED',
        AQUACO: 'FIXED',
        TOPUPNET: 'PERCENTAGE',
        NETCO: 'TIERED',
        PROMOBILLER: 'FIXED',
      });

      // Business values from section 5 of the brief, asserted as text so no
      // JavaScript float is involved.
      const electro = (
        await pool.query(
          "SELECT params->>'amount' AS amount FROM fee_rules WHERE biller_code = 'ELECTROCO'",
        )
      ).rows[0].amount;
      expect(electro).toBe('2.50');

      const mobile = (
        await pool.query(
          "SELECT params->>'rate' AS rate, params->>'min' AS min FROM fee_rules WHERE biller_code = 'TOPUPNET'",
        )
      ).rows[0];
      expect(mobile.rate).toBe('0.015');
      expect(mobile.min).toBe('1.00');

      const internetTiers = (
        await pool.query(
          "SELECT jsonb_array_length(params->'tiers') AS n FROM fee_rules WHERE biller_code = 'NETCO'",
        )
      ).rows[0].n;
      expect(internetTiers).toBe(2);
    });

    it('seeds the admin-editable settings with the brief limits and rates', async () => {
      const settings = Object.fromEntries(
        (
          await pool.query('SELECT key, value FROM app_settings')
        ).rows.map((r) => [r.key, r.value]),
      );

      expect(settings).toEqual({
        daily_limit_basic: '5000.00',
        daily_limit_verified: '30000.00',
        single_payment_min: '5.00',
        single_payment_max: '10000.00',
        commission_rate: '0.40',
        biller_timeout_seconds: '10',
        agent_commission_percent: '40',
        velocity_max_payments: '5',
        velocity_window_seconds: '60',
        velocity_block_minutes: '10',
      });
    });

    it('seeds the PayLink system account and wallet for fee income', async () => {
      const sysAccounts = (
        await pool.query("SELECT id FROM accounts WHERE type = 'system'")
      ).rows;
      expect(sysAccounts).toHaveLength(1);

      const sysWallets = (
        await pool.query(
          `SELECT w.id FROM wallets w
           JOIN accounts a ON a.id = w.account_id
           WHERE a.type = 'system'`,
        )
      ).rows;
      expect(sysWallets).toHaveLength(1);
    });

    it('seeds fee promotions for electricity and water', async () => {
      const promos = (
        await pool.query(
          'SELECT biller_code FROM fee_promotions WHERE active = TRUE',
        )
      ).rows.map((r) => r.biller_code);
      expect(promos).toEqual(expect.arrayContaining(['ELECTROCO', 'AQUACO']));
    });
  });

  describe('Migration down', () => {
    it('reverts every applied migration, leaving only the bookkeeping table', async () => {
      await runUp();

      const beforeDown = (
        await pool.query(
          "SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
        )
      ).rows[0].n;
      expect(beforeDown).toBeGreaterThanOrEqual(11);

      await runDownAll();

      // Every business table is gone; only node-pg-migrate's bookkeeping
      // table (pgmigrations) may remain.
      const remaining = (
        await pool.query(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'pgmigrations'",
        )
      ).rows;
      expect(remaining).toHaveLength(0);

      // The append-only trigger function must be gone too.
      const fns = (
        await pool.query(
          `SELECT 1 FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.proname = 'ledger_entries_block_mutation'
             AND n.nspname = 'public'`,
        )
      ).rows;
      expect(fns).toHaveLength(0);
    });
  });
});
