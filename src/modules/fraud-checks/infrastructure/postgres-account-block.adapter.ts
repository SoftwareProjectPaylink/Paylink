import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { AccountBlockPort } from '../domain/ports/fraud-dependencies.port';

@Injectable()
export class PostgresAccountBlockAdapter implements AccountBlockPort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async isBlocked(accountId: string, at: Date): Promise<boolean> {
    const { rows } = await this.pool.query<{ blocked: boolean }>(`
      SELECT (a.status='blocked' OR EXISTS (
        SELECT 1 FROM account_blocks b
        WHERE b.account_id=a.id AND b.unblocked_at IS NULL
          AND (b.blocked_until IS NULL OR b.blocked_until>$1)
      )) AS blocked
      FROM accounts a WHERE a.id=$2`, [at, accountId]);
    return rows[0]?.blocked === true;
  }

  async block(accountId: string, reason: string, blockedUntil: Date): Promise<void> {
    await this.pool.query(`
      INSERT INTO account_blocks(account_id,blocked_by,reason,blocked_until)
      VALUES ($1,'fraud-engine',$2,$3)`, [accountId, reason, blockedUntil]);
  }
}
