import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { CustomerDirectoryPort } from '../../domain/ports/agent-payment-confirmation.port';

@Injectable()
export class PostgresCustomerDirectoryAdapter implements CustomerDirectoryPort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async findCustomerAccount(accountId: string): Promise<{ accountId: string } | undefined> {
    const { rows } = await this.pool.query<{ id: string }>(`
      SELECT id FROM accounts WHERE id=$1 AND type='customer' AND status='active'`,
    [accountId]);
    return rows[0] ? { accountId: rows[0].id } : undefined;
  }
}
