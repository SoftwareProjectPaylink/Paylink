import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { createPoolConfig } from './db.config';
import { PG_POOL } from './db.tokens';
import { PoolShutdown } from './pool-shutdown';
import { TransactionService } from './transaction.service';

@Global()
@Module({
  providers: [
    { provide: PG_POOL, useFactory: () => new Pool(createPoolConfig()) },
    TransactionService,
    PoolShutdown,
  ],
  exports: [PG_POOL, TransactionService],
})
export class DbModule {}