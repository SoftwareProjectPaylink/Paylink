import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { WalletAccessPort } from '../../domain/ports/payment-api-dependencies.port';

@Injectable()
export class PostgresWalletAccessAdapter implements WalletAccessPort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async getCustomerWalletId(accountId: string): Promise<string> {
    const { rows } = await this.pool.query<{ walletId: string }>(`
      SELECT w.id::text AS "walletId"
      FROM accounts a JOIN wallets w ON w.account_id=a.id
      WHERE a.id=$1 AND a.type='customer' AND a.status='active'`, [accountId]);
    if (!rows[0]) throw new NotFoundException('Active customer wallet not found');
    return rows[0].walletId;
  }

  async getAgentWalletId(accountId: string): Promise<string> {
    const { rows } = await this.pool.query<{ walletId: string }>(`
      SELECT w.id::text AS "walletId"
      FROM accounts a JOIN wallets w ON w.account_id=a.id
      WHERE a.id=$1 AND a.type='agent' AND a.status='active'`, [accountId]);
    if (!rows[0]) throw new NotFoundException('Active agent wallet not found');
    return rows[0].walletId;
  }
}
