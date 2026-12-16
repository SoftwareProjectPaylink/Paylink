import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { Pool } from 'pg';
import { testDatabaseUrl } from '../../../../common/db/test-database';
import { PostgresNotificationRepository } from './postgres-notification.repository';

jest.setTimeout(30000);

describe('PostgresNotificationRepository', () => {
  let db: Pool;
  let customerId: string;

  beforeAll(async () => {
    await runner({
      databaseUrl: testDatabaseUrl(process.env.DATABASE_URL),
      dir: path.resolve(__dirname, '../../../../../migrations'),
      direction: 'up',
      migrationsTable: 'pgmigrations',
      log: () => undefined,
    });
    db = new Pool({ connectionString: testDatabaseUrl(process.env.DATABASE_URL) });
    const result = await db.query(
      `INSERT INTO accounts(id,type,full_name,phone,verification_level,status)
       VALUES (gen_random_uuid(),'customer','Notification Test','+201000000000','basic','active')
       RETURNING id`,
    );
    customerId = result.rows[0].id as string;
  });

  afterAll(async () => {
    await db?.end();
  });

  it('persists a notification and marks it SENT', async () => {
    const repository = new PostgresNotificationRepository(db);
    const record = await repository.create({
      id: '30000000-0000-4000-8000-000000000001',
      userId: customerId,
      channel: 'SMS',
      status: 'PENDING',
      retryCount: 0,
      message: 'تمت عملية الدفع بنجاح.',
    });

    await repository.markSent(record.id);
    const result = await db.query(
      `SELECT channel,status,retry_count,sent_at,message
       FROM notifications WHERE id = $1`,
      [record.id],
    );
    expect(result.rows[0]).toMatchObject({
      channel: 'SMS',
      status: 'SENT',
      retry_count: 0,
      message: 'تمت عملية الدفع بنجاح.',
    });
    expect(result.rows[0].sent_at).not.toBeNull();
  });

  it('marks a notification UNDELIVERED after three failures', async () => {
    const repository = new PostgresNotificationRepository(db);
    const record = await repository.create({
      id: '30000000-0000-4000-8000-000000000002',
      userId: customerId,
      channel: 'SMS',
      status: 'PENDING',
      retryCount: 0,
      message: 'تعذر إرسال الرسالة.',
    });
    await repository.markFailed(record.id, 3);
    const result = await db.query(
      `SELECT status,retry_count FROM notifications WHERE id = $1`,
      [record.id],
    );
    expect(result.rows[0]).toEqual({ status: 'UNDELIVERED', retry_count: 3 });
  });
});
