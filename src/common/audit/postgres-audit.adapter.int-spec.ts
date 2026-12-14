import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { testDatabaseUrl } from '../db/test-database';
import { createPoolConfig } from '../db/db.config';
import { withTransaction } from '../db/transaction';
import { AuditEntry } from './audit.port';
import { PostgresAuditAdapter } from './postgres-audit.adapter';

describe('PostgresAuditAdapter (integration)', () => {
  let pool: Pool;
  let adapter: PostgresAuditAdapter;

  const entryFor = (entityId: string): AuditEntry => ({
    actor: 'user:42',
    action: 'WALLET_TOPUP',
    entityType: 'wallet',
    entityId,
    reason: 'cash top-up at agent terminal',
    metadata: { amount: '100.00' },
  });

  const rowsFor = async (entityId: string) =>
    (
      await pool.query('SELECT * FROM audit_log WHERE entity_id = $1 ORDER BY id', [
        entityId,
      ])
    ).rows;

  beforeAll(async () => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../migrations'),
      migrationsTable: 'pgmigrations',
      direction: 'up',
      log: () => undefined,
    });
    pool = new Pool(createPoolConfig());
    adapter = new PostgresAuditAdapter(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('writes every field, including jsonb metadata and occurredAt', async () => {
    const id = randomUUID();
    const occurredAt = new Date('2026-01-01T10:00:00.000Z');

    await adapter.record({ ...entryFor(id), occurredAt });

    const rows = await rowsFor(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: 'user:42',
      action: 'WALLET_TOPUP',
      entity_type: 'wallet',
      entity_id: id,
      reason: 'cash top-up at agent terminal',
      metadata: { amount: '100.00' },
    });
    expect(rows[0].occurred_at.getTime()).toBe(occurredAt.getTime());
  });

  it('defaults metadata to {} and occurredAt to now', async () => {
    const id = randomUUID();
    const before = Date.now() - 1000;

    await adapter.record({ ...entryFor(id), metadata: undefined });

    const [row] = await rowsFor(id);
    expect(row.metadata).toEqual({});
    expect(row.occurred_at.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('stores hostile text literally (parameterised queries)', async () => {
    const id = randomUUID();

    await adapter.record({
      ...entryFor(id),
      reason: "x'); DROP TABLE audit_log; --",
    });

    const [row] = await rowsFor(id);
    expect(row.reason).toBe("x'); DROP TABLE audit_log; --");
  });

  it('writes inside the caller\'s transaction and keeps the row on commit', async () => {
    const id = randomUUID();

    await withTransaction(pool, async (client) => {
      await adapter.record(entryFor(id), client);
    });

    expect(await rowsFor(id)).toHaveLength(1);
  });

  it('leaves no row when the caller\'s transaction rolls back', async () => {
    const id = randomUUID();

    await expect(
      withTransaction(pool, async (client) => {
        await adapter.record(entryFor(id), client);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await rowsFor(id)).toHaveLength(0);
  });

  it('rejects a blank reason and writes nothing', async () => {
    const id = randomUUID();

    await expect(
      adapter.record({ ...entryFor(id), reason: '' }),
    ).rejects.toThrow('reason');

    expect(await rowsFor(id)).toHaveLength(0);
  });

  it('is append-only: UPDATE and DELETE are refused', async () => {
    const id = randomUUID();
    await adapter.record(entryFor(id));

    await expect(
      pool.query('UPDATE audit_log SET reason = $1 WHERE entity_id = $2', ['x', id]),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool.query('DELETE FROM audit_log WHERE entity_id = $1', [id]),
    ).rejects.toThrow(/append-only/);
  });
});
