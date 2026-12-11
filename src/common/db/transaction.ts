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