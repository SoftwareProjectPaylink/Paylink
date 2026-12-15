import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import { State } from '../domain/account';
import { FailedPaymentDecision, RefundDecision, WalletOperationsPort } from '../domain/ports';
import { WalletReads } from './wallet-reads';
import { WalletWriter } from './wallet-writer';
import Decimal from 'decimal.js';

// The wallet writer must use this transaction for its ledger and audit inserts.
export const WALLET_WRITER = Symbol('WALLET_WRITER');
type Writer = Pick<WalletWriter, 'topUp' | 'hold' | 'release' | 'capture' | 'credit' | 'refund'>;
type WriterFactory = (db: Queryable, blocked: boolean) => Writer;

@Injectable()
export class GuardedWallet implements WalletOperationsPort {
  constructor(
    private readonly tx: TransactionService,
    private readonly reads: WalletReads,
    @Inject(WALLET_WRITER) private readonly writer: WriterFactory,
  ) {}

  getBalance(id: string) {
    return this.locked({ wallet: id }, db => this.reads.balance(id, db));
  }

  listHolds(id: string) {
    return this.locked({ wallet: id }, async db => (await db.query(`
      SELECT id,payment_ref AS "paymentRef",amount,status,created_at AS "createdAt",closed_at AS "closedAt"
      FROM holds WHERE wallet_id=$1 ORDER BY created_at DESC,id`, [id])).rows);
  }

  private locked<T>(
    target: { wallet: string } | { ref: string },
    execute: (db: Queryable, blocked: boolean) => Promise<T>,
    transaction?: Queryable,
  ) {
    const executeLocked = async (db: Queryable) => {
      const byWallet = 'wallet' in target;
      const { rows } = await db.query(`
        SELECT w.id, a.status FROM wallets w JOIN accounts a ON a.id=w.account_id
        WHERE ${byWallet ? 'w.id=$1' : 'w.id=(SELECT wallet_id FROM holds WHERE payment_ref=$1)'}
        FOR UPDATE OF a, w`, [byWallet ? target.wallet : target.ref]);
      if (!rows.length) throw new NotFoundException('Wallet not found');
      const wallet = rows[0] as Pick<State, 'status'> & { id: string };
      return execute(db, wallet.status === 'blocked');
    };
    return transaction ? executeLocked(transaction) : this.tx.withTransaction(executeLocked);
  }

  private run<T>(
    target: { wallet: string } | { ref: string },
    ref: string,
    execute: (writer: Writer) => Promise<T>,
    transaction?: Queryable,
  ) {
    if (!ref.trim()) throw new BadRequestException('Payment reference required');
    return this.locked(target, (db, blocked) => execute(this.writer(db, blocked)), transaction);
  }

  topUp(...args: Parameters<Writer['topUp']>) {
    return this.run({ wallet: args[0] }, args[2], writer => writer.topUp(...args));
  }

  hold(walletId: string, amount: Decimal, paymentRef: string, transaction?: Queryable) {
    return this.run({ wallet: walletId }, paymentRef,
      writer => writer.hold(walletId, amount, paymentRef), transaction);
  }
  credit(walletId: string, amount: Decimal, reason: string, ref: string, transaction?: Queryable) {
    return this.run({ wallet: walletId }, ref,
      writer => writer.credit(walletId, amount, reason, ref), transaction);
  }
  capture(
    walletId: string,
    paymentRef: string,
    feeAmount: Decimal,
    agentWalletId?: string,
    commissionAmount?: Decimal,
    transaction?: Queryable,
  ) {
    return this.run({ wallet: walletId }, paymentRef,
      writer => writer.capture(walletId, paymentRef, feeAmount, agentWalletId, commissionAmount), transaction);
  }
  release(
    walletId: string,
    paymentRef: string,
    decision?: FailedPaymentDecision,
    transaction?: Queryable,
  ) {
    return this.run({ wallet: walletId }, paymentRef,
      writer => writer.release(walletId, paymentRef, decision), transaction);
  }
  refund(paymentRef: string, decision?: RefundDecision, transaction?: Queryable) {
    return this.run({ ref: paymentRef }, paymentRef,
      writer => writer.refund(paymentRef, decision), transaction);
  }
}
