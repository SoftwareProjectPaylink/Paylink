import Decimal from 'decimal.js';
import { Pool } from 'pg';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { GuardedWallet } from './guarded-wallet';
import { WalletReads } from './wallet-reads';

it('passes locked account status to the writer to distinguish replay from new work', async () => {
  const client = {
    query: async () => ({ rows: [{ id: 'w', status: 'blocked' }] }),
    release: jest.fn(),
  };
  const pool = { connect: async () => client } as unknown as Pool;
  const hold = jest.fn().mockResolvedValue({ success: true });
  const writer = jest.fn().mockReturnValue({ hold });
  const wallet = new GuardedWallet(new TransactionService(pool), new WalletReads(pool), writer);
  const amount = new Decimal('5.01');
  await wallet.hold('w', amount, 'p');
  expect(writer).toHaveBeenCalledWith(client, true);
  expect(hold).toHaveBeenCalledWith('w', amount, 'p');
});

it('uses a supplied transaction when holding wallet funds', async () => {
  const transaction: Queryable = {
    query: jest.fn().mockResolvedValue({ rows: [{ id: 'w', status: 'active' }], rowCount: 1 }),
  };
  const pool = { connect: jest.fn() } as unknown as Pool;
  const hold = jest.fn().mockResolvedValue({ success: true });
  const writer = jest.fn().mockReturnValue({ hold });
  const wallet = new GuardedWallet(new TransactionService(pool), new WalletReads(pool), writer);
  const amount = new Decimal('5.01');

  await wallet.hold('w', amount, 'p', transaction);

  expect(pool.connect).not.toHaveBeenCalled();
  expect(writer).toHaveBeenCalledWith(transaction, false);
  expect(hold).toHaveBeenCalledWith('w', amount, 'p');
});
