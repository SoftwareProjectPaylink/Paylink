import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { assertWalletActive, State } from '../domain/account';
import { WalletOperationsPort } from '../domain/ports';
import { WalletReads } from './wallet-reads';
import { WalletWriter } from './wallet-writer';

// The wallet writer must use this transaction for its ledger and audit inserts.
export const WALLET_WRITER = Symbol('WALLET_WRITER');
type Writer = Omit<WalletOperationsPort, 'getBalance'> & Pick<WalletWriter, 'topUp'>;
type WriterFactory = (db: Queryable) => Writer;

@Injectable()
export class GuardedWallet implements WalletOperationsPort {
  constructor(
    private readonly tx: TransactionService,
    private readonly reads: WalletReads,
    @Inject(WALLET_WRITER) private readonly writer: WriterFactory,
  ) {}

  getBalance(id: string) {
    return this.locked({ wallet: id }, false, db => this.reads.balance(id, db));
  }

  listHolds(id: string) {
    return this.locked({ wallet: id }, false, async db => (await db.query(`
      SELECT id,payment_ref AS "paymentRef",amount,status,created_at AS "createdAt",closed_at AS "closedAt"
      FROM holds WHERE wallet_id=$1 ORDER BY created_at DESC,id`, [id])).rows);
  }

  private locked<T>(target: { wallet: string } | { ref: string }, checkActive: boolean, execute: (db: Queryable) => Promise<T>) {
    return this.tx.withTransaction(async db => {
      const byWallet = 'wallet' in target;
      const { rows } = await db.query(`
        SELECT w.id, a.status FROM wallets w JOIN accounts a ON a.id=w.account_id
        WHERE ${byWallet ? 'w.id=$1' : 'w.id=(SELECT wallet_id FROM holds WHERE payment_ref=$1)'}
        FOR UPDATE OF a, w`, [byWallet ? target.wallet : target.ref]);
      if (!rows.length) throw new NotFoundException('Wallet not found');
      const wallet = rows[0] as Pick<State, 'status'> & { id: string };
      if (checkActive) assertWalletActive(wallet.id, wallet.status);
      return execute(db);
    });
  }

  private run<T>(target: { wallet: string } | { ref: string }, ref: string, execute: (writer: Writer) => Promise<T>) {
    if (!ref.trim()) throw new BadRequestException('Payment reference required');
    return this.locked(target, true, db => execute(this.writer(db)));
  }

  topUp(...args: Parameters<Writer['topUp']>) {
    return this.run({ wallet: args[0] }, args[2], writer => writer.topUp(...args));
  }

  hold(...args: Parameters<Writer['hold']>) {
    return this.run({ wallet: args[0] }, args[2], writer => writer.hold(...args));
  }
  credit(...args: Parameters<Writer['credit']>) {
    return this.run({ wallet: args[0] }, args[3], writer => writer.credit(...args));
  }
  capture(...args: Parameters<Writer['capture']>) {
    return this.run({ wallet: args[0] }, args[1], writer => writer.capture(...args));
  }
  release(...args: Parameters<Writer['release']>) {
    return this.run({ wallet: args[0] }, args[1], writer => writer.release(...args));
  }
  refund(ref: string) {
    return this.run({ ref }, ref, writer => writer.refund(ref));
  }
}
