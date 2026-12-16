import { Global, Logger, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { createPoolConfig } from './db.config';
import { PG_POOL } from './db.tokens';
import { PoolShutdown } from './pool-shutdown';
import { TransactionService } from './transaction.service';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () => {
        const pool = new Pool(createPoolConfig());
        pool.on('error', (error) => {
          Logger.error('Unexpected PostgreSQL pool error', error.stack, DbModule.name);
        });
        return pool;
      },
    },
    TransactionService,
    PoolShutdown,
  ],
  exports: [PG_POOL, TransactionService],
})
export class DbModule {}