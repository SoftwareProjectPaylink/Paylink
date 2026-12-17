import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../../../common/db/test-database';
import { PostgresReconciliationRepository } from './adapters/postgres-reconciliation.repository';

jest.setTimeout(30000);

describe('Postgres reconciliation repository', () => {
  let db: Pool;
  let fileId: string;

  beforeAll(async () => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../migrations'),
      direction: 'up',
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });
    db = new Pool({ connectionString: testDatabaseUrl(process.env.DATABASE_URL) });
    await db.query(
      `INSERT INTO billers(id,code,name,integration_style,is_active)
       VALUES ('40000000-0000-4000-8000-000000000001','RECON_CO','Recon Co','REST',true)
       ON CONFLICT (code) DO NOTHING`,
    );
    fileId = '50000000-0000-4000-8000-000000000001';
    await db.query(
      `INSERT INTO settlement_files(id,biller_id,file_name,settlement_date,status)
       SELECT $1,id,$2,$3,'RECEIVED'
       FROM billers WHERE code='RECON_CO'
       ON CONFLICT (file_name) DO NOTHING`,
      [fileId, 'recon-2026-12-16.csv', '2026-12-16'],
    );
  });

  afterAll(async () => {
    await db?.end();
  });

  it('stores a MISMATCH reconciliation record', async () => {
    const repository = new PostgresReconciliationRepository(db);
    await repository.saveRecord({
      id: '60000000-0000-4000-8000-000000000001',
      settlementFileId: fileId,
      billerReference: 'EC-FAILED',
      amount: '352.50',
      billerStatus: 'PAID',
      result: 'MISMATCH',
      notes: 'PayLink payment is in Failed state',
      createdAt: new Date(),
    });
    const result = await db.query(
      'SELECT payment_reference,result,notes FROM reconciliation_records WHERE id=$1',
      ['60000000-0000-4000-8000-000000000001'],
    );
    expect(result.rows[0]).toEqual({
      payment_reference: null,
      result: 'MISMATCH',
      notes: 'PayLink payment is in Failed state',
    });
  });
});
