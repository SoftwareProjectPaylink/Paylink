import type { PoolConfig } from 'pg';

export function createPoolConfig(
  env: NodeJS.ProcessEnv = process.env,
): PoolConfig {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }

  const max = Number(env.DB_POOL_MAX ?? 10);
  if (!Number.isInteger(max) || max < 1) {
    throw new Error('DB_POOL_MAX must be a positive integer');
  }

  return { connectionString, max };
}