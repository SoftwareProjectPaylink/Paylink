import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../common/db/db.tokens';
import { TopupnetCallbackStorePort } from './topupnet-callback-store.port';

@Injectable()
export class PostgresTopupnetCallbackStore implements TopupnetCallbackStorePort {
  constructor(@Optional() @Inject(PG_POOL) private readonly pool?: Pool) {}

  async reserve(reference: string, status: 'success' | 'failed'): Promise<boolean> {
    if (!this.pool) return true;
    const result = await this.pool.query(
      `INSERT INTO topupnet_callback_results(payment_reference,status,result_payload)
       VALUES ($1,'PROCESSING',$2::jsonb)
       ON CONFLICT (payment_reference) DO NOTHING`,
      [reference, JSON.stringify({ callbackStatus: status })],
    );
    if (result.rowCount === 1) return true;
    const existing = await this.pool.query<{ status: string }>(
      'SELECT status FROM topupnet_callback_results WHERE payment_reference=$1',
      [reference],
    );
    return existing.rowCount === 0;
  }

  async complete(reference: string, status: 'success' | 'failed', resultPayload: object): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(
      `UPDATE topupnet_callback_results
       SET status=$2,result_payload=$3::jsonb,processed_at=clock_timestamp()
       WHERE payment_reference=$1`,
      [reference, status, JSON.stringify(resultPayload)],
    );
  }

  async fail(reference: string): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(
      'DELETE FROM topupnet_callback_results WHERE payment_reference=$1 AND processed_at IS NULL',
      [reference],
    );
  }
}
