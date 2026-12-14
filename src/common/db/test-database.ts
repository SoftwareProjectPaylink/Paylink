import type { Queryable } from './queryable';

const local = 'postgresql://paylink_runner:local_test_only@127.0.0.1:55432/paylink_test';
const refusal = 'Integration tests require a local paylink_test database';

export function testDatabaseUrl(value = local): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(refusal);
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/paylink_test' || url.search || url.hash) {
    throw new Error(refusal);
  }
  return url.href;
}

// The caller must pass a single checked-out connection, never a pool.
export async function resetTestSchema(client: Queryable) {
  const { rows } = await client.query('SELECT current_database() AS name');
  if ((rows[0] as { name?: string } | undefined)?.name !== 'paylink_test') {
    throw new Error(refusal);
  }
  // One PostgreSQL query string keeps the reset atomic.
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
}
