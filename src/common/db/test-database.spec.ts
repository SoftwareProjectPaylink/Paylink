import { resetTestSchema, testDatabaseUrl } from './test-database';

describe('integration database isolation', () => {
  it('selects the dedicated local database independently of DATABASE_URL', () => {
    const url = new URL(testDatabaseUrl());
    expect(url.pathname).toBe('/paylink_test');
    expect(url.port).toBe('55432');
    expect(url.hostname).toBe('127.0.0.1');
  });

  it.each([
    'postgres://localhost:5432/paylink',
    'postgres://localhost:5432/postgres',
    'postgres://localhost:5432/paylink_test?database=paylink',
    'postgres://remote.example/paylink_test',
    '',
  ])('refuses unsafe test target %s', url => {
    expect(() => testDatabaseUrl(url)).toThrow(/paylink_test/);
  });

  it.each(['paylink', 'postgres', undefined])('never drops a schema on %s', async name => {
    const query = jest.fn().mockResolvedValue({ rows: [{ name }], rowCount: 1 });
    await expect(resetTestSchema({ query })).rejects.toThrow(/paylink_test/);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith('SELECT current_database() AS name');
  });

  it('checks the live connection before the reset', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ name: 'paylink_test' }], rowCount: 1 });
    await resetTestSchema({ query });
    expect(query.mock.calls[0][0]).toContain('current_database()');
    expect(query.mock.calls[1][0]).toContain('DROP SCHEMA');
  });
});
