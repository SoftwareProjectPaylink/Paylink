import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { NotificationRecord, NotificationRepository } from '../../domain/ports/notification-repository.port';

@Injectable()
export class PostgresNotificationRepository implements NotificationRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async create(record: Omit<NotificationRecord, 'createdAt'>): Promise<NotificationRecord> {
    const id = record.id || randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO notifications
       (id, payment_reference, user_id, channel, status, retry_count, sent_at, message)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id
       RETURNING id, payment_reference, user_id, channel, status, retry_count, sent_at, message, created_at`,
      [id, record.paymentReference ?? null, record.userId, record.channel, record.status,
       record.retryCount, record.sentAt ?? null, record.message],
    );
    return this.map(rows[0] as Record<string, unknown>);
  }

  async markSent(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE notifications SET status = 'SENT', sent_at = clock_timestamp() WHERE id = $1`,
      [id],
    );
  }

  async markFailed(id: string, retryCount: number): Promise<void> {
    await this.pool.query(
      `UPDATE notifications
       SET status = $2, retry_count = $3
       WHERE id = $1`,
      [id, retryCount >= 4 ? 'UNDELIVERED' : 'FAILED', retryCount],
    );
  }

  private map(row: Record<string, unknown>): NotificationRecord {
    return {
      id: row.id as string,
      paymentReference: (row.payment_reference as string | null) ?? undefined,
      userId: row.user_id as string,
      channel: row.channel as NotificationRecord['channel'],
      status: row.status as NotificationRecord['status'],
      retryCount: row.retry_count as number,
      sentAt: (row.sent_at as Date | null) ?? undefined,
      message: row.message as string,
      createdAt: row.created_at as Date,
    };
  }
}
