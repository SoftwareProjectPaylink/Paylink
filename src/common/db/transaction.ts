import { Queryable } from './queryable';

export interface ClientLike extends Queryable {
  release(err?: Error | boolean): void;
}

export interface PoolLike {
  connect(): Promise<ClientLike>;
}

/**
 * BEGIN, run fn with the client, COMMIT. ROLLBACK on any error and rethrow
 * the original error. The client is always released; if ROLLBACK itself
 * fails the broken connection is destroyed instead of returned to the pool.
 */
export async function withTransaction<T>(
  pool: PoolLike,
  fn: (client: Queryable) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transactionAttempt(pool, fn);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (attempt >= 2 || (code !== '40P01' && code !== '40001')) throw error;
    }
  }
}

// Retry callbacks must contain transactional database work only.
async function transactionAttempt<T>(pool: PoolLike, fn: (client: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | undefined;
  try {
    await client.query('BEGIN');
    try {
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        releaseError = rollbackErr as Error;
      }
      throw err;
    }
  } finally {
    client.release(releaseError);
  }
}
