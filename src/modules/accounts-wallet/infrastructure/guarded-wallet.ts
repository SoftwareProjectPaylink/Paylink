import { Inject, Injectable, NotFoundException, NotImplementedException, Optional } from '@nestjs/common';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { assertWalletActive, State } from '../domain/account';
import { WalletOperationsPort } from '../domain/ports';
import { WalletReads } from './wallet-reads';

// The wallet writer must use this transaction for its ledger and audit inserts.
export const WALLET_WRITER = Symbol('WALLET_WRITER');
type Writer = Omit<WalletOperationsPort, 'getBalance'>;
type WriterFactory = (db: Queryable) => Writer;

@Injectable()
export class GuardedWallet implements WalletOperationsPort {
  constructor(
    private readonly tx: TransactionService,
    private readonly reads: WalletReads,
    @Optional() @Inject(WALLET_WRITER) private readonly writer?: WriterFactory,
  ) {}

  getBalance(id: string) { return this.reads.balance(id); }

  private run<T>(target: { wallet: string } | { ref: string }, execute: (writer: Writer) => Promise<T>) {
    return this.tx.withTransaction(async db => {
      const byWallet = 'wallet' in target;
      const { rows } = await db.query(`
        SELECT w.id, a.status FROM wallets w JOIN accounts a ON a.id=w.account_id
        WHERE ${byWallet ? 'w.id=$1' : 'w.id=(SELECT wallet_id FROM holds WHERE payment_ref=$1)'}
        FOR UPDATE OF a, w`, [byWallet ? target.wallet : target.ref]);
      if (!rows.length) throw new NotFoundException('Wallet not found');
      const wallet = rows[0] as Pick<State, 'status'> & { id: string };
      assertWalletActive(wallet.id, wallet.status);
      if (!this.writer) throw new NotImplementedException('Wallet writer is not configured');
      return execute(this.writer(db));
    });
  }

  hold(...args: Parameters<Writer['hold']>) {
    return this.run({ wallet: args[0] }, writer => writer.hold(...args));
  }
  credit(...args: Parameters<Writer['credit']>) {
    return this.run({ wallet: args[0] }, writer => writer.credit(...args));
  }
  capture(...args: Parameters<Writer['capture']>) {
    return this.run({ wallet: args[0] }, writer => writer.capture(...args));
  }
  release(...args: Parameters<Writer['release']>) {
    return this.run({ wallet: args[0] }, writer => writer.release(...args));
  }
  refund(ref: string) {
    return this.run({ ref }, writer => writer.refund(ref));
  }
}
