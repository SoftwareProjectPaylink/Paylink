import { createPoolConfig } from './db.config';

describe('createPoolConfig', () => {
  it('reads the connection string from DATABASE_URL with a default pool size', () => {
    expect(createPoolConfig({ DATABASE_URL: 'postgres://u:p@h:5432/d' })).toEqual({
      connectionString: 'postgres://u:p@h:5432/d',
      max: 10,
    });
  });

  it('honours DB_POOL_MAX', () => {
    const config = createPoolConfig({
      DATABASE_URL: 'postgres://u:p@h:5432/d',
      DB_POOL_MAX: '25',
    });
    expect(config.max).toBe(25);
  });

  it('throws when DATABASE_URL is missing or empty (no hard-coded fallback)', () => {
    expect(() => createPoolConfig({})).toThrow('DATABASE_URL');
    expect(() => createPoolConfig({ DATABASE_URL: '' })).toThrow('DATABASE_URL');
  });

  it('throws on an invalid pool size', () => {
    expect(() =>
      createPoolConfig({ DATABASE_URL: 'postgres://x', DB_POOL_MAX: '0' }),
    ).toThrow('DB_POOL_MAX');
  });
});