import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from './db.tokens';
import { Queryable } from './queryable';
import { withTransaction } from './transaction';

@Injectable()
export class TransactionService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  withTransaction<T>(fn: (client: Queryable) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, fn);
  }
}