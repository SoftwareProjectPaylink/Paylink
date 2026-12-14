import Decimal from 'decimal.js';
import { Pool } from 'pg';
import { TransactionService } from '../../../common/db/transaction.service';
import { WalletBlockedError } from '../domain/ports';
import { GuardedWallet } from './guarded-wallet';
import { WalletReads } from './wallet-reads';

it('checks the account before every wallet mutation, including refunds by reference', async () => {
  const client = {
    query: async () => ({ rows: [{ id: 'w', status: 'blocked' }] }),
    release: jest.fn(),
  };
  const pool = { connect: async () => client } as unknown as Pool;
  const writer = jest.fn();
  const wallet = new GuardedWallet(new TransactionService(pool), new WalletReads(pool), writer);
  const amount = new Decimal('5.01');
  await expect(wallet.hold('w', amount, 'p')).rejects.toThrow(WalletBlockedError);
  await expect(wallet.release('w', 'p')).rejects.toThrow(WalletBlockedError);
  await expect(wallet.capture('w', 'p', amount)).rejects.toThrow(WalletBlockedError);
  await expect(wallet.credit('w', amount, 'test', 'p')).rejects.toThrow(WalletBlockedError);
  await expect(wallet.refund('p')).rejects.toThrow(WalletBlockedError);
  expect(writer).not.toHaveBeenCalled();
});
