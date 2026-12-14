import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { WalletBalance } from '../domain/ports';
import { Queryable } from '../../../common/db/queryable';

// P3 stores positive magnitudes. Both legs of a hold share the same entry type.
const signed = `CASE
  WHEN (bucket='AVAILABLE' AND entry_type='HOLD')
    OR entry_type IN ('FEE_REVERSAL','COMMISSION_REVERSAL')
    OR (bucket='HELD' AND entry_type IN ('CAPTURE','HOLD_RELEASE'))
  THEN -amount ELSE amount END`;

@Injectable()
export class WalletReads {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async checkOwner(id: string, actor: string) {
    const { rows } = await this.pool.query('SELECT account_id FROM wallets WHERE id=$1', [id]);
    if (!rows.length) throw new NotFoundException('Wallet not found');
    if (rows[0].account_id !== actor) throw new ForbiddenException();
  }

  async balance(id: string, db: Queryable = this.pool): Promise<WalletBalance> {
    const { rows } = await db.query(`
      SELECT COALESCE(SUM(${signed}) FILTER (WHERE bucket='AVAILABLE'),0) AS available,
             COALESCE(SUM(${signed}) FILTER (WHERE bucket='HELD'),0) AS held
      FROM wallets w LEFT JOIN ledger_entries l ON l.wallet_id=w.id
      WHERE w.id=$1 GROUP BY w.id`, [id]);
    if (!rows.length) throw new NotFoundException('Wallet not found');
    const row = rows[0] as { available: string; held: string };
    return { availableBalance: new Decimal(row.available), heldBalance: new Decimal(row.held) };
  }

  async history(id: string, page: number, limit: number) {
    const { rows } = await this.pool.query(`
      SELECT (SELECT count(*)::int FROM ledger_entries WHERE wallet_id=$1) AS total,
             COALESCE(json_agg(entries ORDER BY entries."createdAt" DESC, entries.id::bigint DESC), '[]') AS items
      FROM (
        SELECT id::text AS id, bucket, entry_type AS "entryType", (${signed})::text AS amount,
               payment_ref AS "paymentRef", reason, created_at AS "createdAt"
        FROM ledger_entries l WHERE wallet_id=$1
        ORDER BY created_at DESC, l.id DESC LIMIT $2 OFFSET $3
      ) entries`, [id, limit, (page - 1) * limit]);
    return { page, limit, ...rows[0] };
  }
}
