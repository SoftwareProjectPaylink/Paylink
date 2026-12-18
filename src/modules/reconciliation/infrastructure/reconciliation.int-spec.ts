import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { ReconciliationService } from '../application/reconciliation.service';
import { PostgresSettlementFileAdapter } from './adapters/postgres-settlement-file.adapter';
import { PostgresReconciliationRepository } from './adapters/postgres-reconciliation.repository';

jest.setTimeout(30000);

describe('Durable settlement reconciliation', () => {
  let db: Pool;
  const billerCode = 'RECON_' + randomUUID().slice(0, 8).toUpperCase();
  const date = '2026-12-16';
  const files: string[] = [];

  beforeAll(async () => {
    const databaseUrl = testDatabaseUrl(process.env.DATABASE_URL);
    await runner({ databaseUrl, dir: path.resolve(__dirname, '../../../../migrations'),
      direction: 'up', migrationsTable: 'pgmigrations', log: () => undefined });
    db = new Pool({ connectionString: databaseUrl });
    await db.query(`INSERT INTO billers(id,code,name,integration_style,is_active)
      VALUES ($1,$2,'Recon Co','REST',true)`, [randomUUID(), billerCode]);
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.query('DELETE FROM settlement_files WHERE file_name=ANY($1::text[])', [files]);
      await db.query('DELETE FROM billers WHERE code=$1', [billerCode]);
    } finally {
      await db.end();
    }
  });

  function service() {
    const query = { findByReference: jest.fn(), findHistory: jest.fn(), findLedgerEntries: jest.fn(), listUnknownPayments: jest.fn() };
    const commands = { applyBillerOutcome: jest.fn() };
    return { query, commands, instance: new ReconciliationService(new PostgresSettlementFileAdapter(db),
      new PostgresReconciliationRepository(db), query, commands) };
  }

  it('persists unmatched references, returns identical concurrent reports, and rejects a changed source', async () => {
    const fileName = randomUUID() + '.csv';
    files.push(fileName);
    const input = { billerCode, settlementDate: date, fileName, csvContent:
      'biller_reference,paylink_reference,amount,status\nEXTERNAL,UNRECOGNIZED,12.34,PAID' };
    const [first, duplicate] = await Promise.all([service().instance.run(input), service().instance.run(input)]);
    expect(first).toEqual(duplicate);
    const restarted = service();
    expect(await restarted.instance.run({ ...input, csvContent: undefined })).toEqual(first);
    expect(restarted.query.findByReference).not.toHaveBeenCalled();
    const report = await restarted.instance.report(fileName);
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({ billerReference: 'EXTERNAL', paylinkReference: 'UNRECOGNIZED',
      amount: '12.34', billerStatus: 'PAID', result: 'MISMATCH' });
    const persisted = await db.query('SELECT payment_reference FROM reconciliation_records WHERE id=$1', [report[0].id]);
    expect(persisted.rows[0].payment_reference).toBeNull();
    await expect(restarted.instance.run({ ...input, csvContent: input.csvContent.replace('12.34', '12.35') }))
      .rejects.toThrow('Conflicting settlement');
  });

  it('keeps a single authoritative close and preserves its original content', async () => {
    const adapter = new PostgresSettlementFileAdapter(db);
    const fileName = randomUUID() + '.csv';
    const record = { id: randomUUID(), fileName, billerCode, settlementDate: date, status: 'RECEIVED' as const, complete: true };
    files.push(fileName);
    await adapter.save(record, 'original');
    const other = randomUUID() + '.csv';
    files.push(other);
    await expect(adapter.save({ ...record, id: randomUUID(), fileName: other }, 'conflict'))
      .rejects.toThrow('Conflicting settlement');
    expect((await new PostgresSettlementFileAdapter(db).find(fileName))?.csvContent).toBe('original');
  });
});

