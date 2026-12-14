import { withTransaction } from './transaction';

function setup(failOn?: string) {
  const query = jest.fn(async (sql: string) => {
    if (failOn && sql === failOn) {
      throw new Error(`${sql} failed`);
    }
    return { rows: [], rowCount: 0 };
  });
  const release = jest.fn();
  const client = { query, release };
  const pool = { connect: jest.fn(async () => client) };
  return { query, release, client, pool };
}

const sqlOf = (query: jest.Mock) => query.mock.calls.map(([sql]) => sql);

describe('withTransaction', () => {
  it('retries a deadlock after rollback using a fresh transaction', async () => {
    const { pool, query } = setup();
    const fn = jest.fn().mockRejectedValueOnce(Object.assign(new Error('deadlock'), { code: '40P01' }))
      .mockResolvedValue(42);
    await expect(withTransaction(pool, fn)).resolves.toBe(42);
    expect(sqlOf(query)).toEqual(['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT']);
    expect(pool.connect).toHaveBeenCalledTimes(2);
  });

  it('bounds serialization retries', async () => {
    const { pool } = setup();
    const error = Object.assign(new Error('serialization'), { code: '40001' });
    const fn = jest.fn().mockRejectedValue(error);
    await expect(withTransaction(pool, fn)).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it('commits and returns the result of fn', async () => {
    const { pool, client, query, release } = setup();

    const result = await withTransaction(pool, async (c) => {
      expect(c).toBe(client);
      await c.query('INSERT 1');
      return 42;
    });

    expect(result).toBe(42);
    expect(sqlOf(query)).toEqual(['BEGIN', 'INSERT 1', 'COMMIT']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('rolls back, rethrows the original error and releases the client', async () => {
    const { pool, query, release } = setup();
    const boom = new Error('boom');

    await expect(
      withTransaction(pool, async (c) => {
        await c.query('INSERT 1');
        throw boom;
      }),
    ).rejects.toBe(boom);

    expect(sqlOf(query)).toEqual(['BEGIN', 'INSERT 1', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('still throws the original error and discards the client when ROLLBACK fails', async () => {
    const { pool, release } = setup('ROLLBACK');
    const boom = new Error('boom');

    await expect(
      withTransaction(pool, async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);

    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'ROLLBACK failed' }),
    );
  });

  it('releases the client and skips fn when BEGIN fails', async () => {
    const { pool, release } = setup('BEGIN');
    const fn = jest.fn();

    await expect(withTransaction(pool, fn)).rejects.toThrow('BEGIN failed');

    expect(fn).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and releases when COMMIT fails', async () => {
    const { pool, query, release } = setup('COMMIT');

    await expect(withTransaction(pool, async () => 1)).rejects.toThrow(
      'COMMIT failed',
    );

    expect(sqlOf(query)).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('propagates a connect failure', async () => {
    const pool = {
      connect: jest.fn().mockRejectedValue(new Error('no connection')),
    };

    await expect(withTransaction(pool, async () => 1)).rejects.toThrow(
      'no connection',
    );
  });
});
