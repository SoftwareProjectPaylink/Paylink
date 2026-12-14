import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { AuditPort } from '../../../common/audit/audit.port';
import { Queryable } from '../../../common/db/queryable';
import { DuplicateReferenceError, FailedPaymentDecision, RefundDecision, InsufficientFundsError,
  WalletBlockedError, WalletOperationsPort } from '../domain/ports';
import { WalletReads } from './wallet-reads';

type Hold = {
  wallet_id: string; amount: string; status: 'ACTIVE' | 'RELEASED' | 'CAPTURED';
  created_at: Date; closed_at: Date; fee_amount: string | null;
  agent_wallet_id: string | null; commission_amount: string | null;
};
type TopUp = {
  id: string; wallet_id: string; amount: string; method: string; agent_id: string | null;
  created_at: Date;
};
export type FundingMethod = 'CARD' | 'AGENT_CASH';

function money(value: Decimal, allowZero = false) {
  if (!value.isFinite() || value.isNegative() || (!allowZero && value.isZero()) ||
      value.decimalPlaces() > 2 || value.gte('1000000000000')) {
    throw new BadRequestException('Invalid EGP amount');
  }
  return value.toFixed(2);
}

// Each instance uses the client already holding the payer wallet lock.
export class WalletWriter implements Omit<WalletOperationsPort, 'getBalance'> {
  constructor(private readonly db: Queryable, private readonly reads: WalletReads,
    private readonly audit: AuditPort, private readonly blocked = false) {}

  private assertNewMovement(wallet: string) {
    if (this.blocked) throw new WalletBlockedError(wallet);
  }

  private async one<T>(sql: string, params: unknown[]) {
    return (await this.db.query(sql, params)).rows[0] as T | undefined;
  }

  private async entry(wallet: string, ref: string, type: string, bucket: 'AVAILABLE' | 'HELD',
    amount: string, actor = 'payments', reason = type) {
    const row = await this.one<{ created_at: Date }>(`INSERT INTO ledger_entries
      (wallet_id,payment_ref,entry_type,bucket,amount,created_by,reason)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING created_at`, [wallet, ref, type, bucket, amount, actor, reason]);
    return row!.created_at;
  }

  private record(wallet: string, ref: string, action: string, reason: string, actor = 'payments') {
    return this.audit.record({ actor, action: 'wallet.' + action, entityType: 'wallet',
      entityId: wallet, reason, metadata: { paymentRef: ref } }, this.db);
  }

  private async loadHold(ref: string, wallet?: string) {
    const hold = await this.one<Hold>('SELECT * FROM holds WHERE payment_ref=$1', [ref]);
    if (!hold || (wallet && hold.wallet_id !== wallet)) throw new NotFoundException('Hold not found');
    return hold;
  }

  private async agent(id: string, owner?: string, requireActive = false) {
    const agent = await this.one<{ account_id: string; status: string }>(`SELECT w.account_id,a.status FROM wallets w
      JOIN accounts a ON a.id=w.account_id WHERE w.id=$1 AND a.type='agent'
      FOR UPDATE OF w,a`, [id]);
    if (!agent) throw new NotFoundException('Active agent wallet not found');
    if (owner && agent.account_id !== owner) throw new ForbiddenException();
    if (requireActive && agent.status !== 'active') throw new WalletBlockedError(id);
  }

  async topUp(wallet: string, amount: Decimal, ref: string, method: FundingMethod, actor: string, agentId?: string) {
    const value = money(amount);
    if (method === 'AGENT_CASH') {
      if (!agentId) throw new BadRequestException('Agent wallet required');
      await this.agent(agentId, actor);
    } else if (agentId) throw new BadRequestException('Unexpected agent wallet for card');
    const inserted = await this.one<TopUp>(`INSERT INTO topups
      (id,wallet_id,amount,method,agent_id,payment_ref,status) VALUES ($1,$2,$3,$4,$5,$6,'completed')
      ON CONFLICT (payment_ref) DO NOTHING RETURNING *`, [randomUUID(), wallet, value, method, agentId, ref]);
    const row = inserted ?? (await this.one<TopUp>('SELECT * FROM topups WHERE payment_ref=$1', [ref]))!;
    if (row.wallet_id !== wallet || row.amount !== value || row.method !== method || row.agent_id !== (agentId ?? null)) {
      throw new DuplicateReferenceError(ref, 'topup');
    }
    if (inserted) {
      this.assertNewMovement(wallet);
      if (agentId) await this.agent(agentId, actor, true);
      await this.entry(wallet, ref, 'TOPUP', 'AVAILABLE', value, actor, method);
      await this.record(wallet, ref, 'topup', method, actor);
    }
    return { id: row.id, walletId: wallet, paymentRef: ref, method, amount: value, createdAt: row.created_at };
  }

  async credit(walletId: string, amount: Decimal, reason: string, ref: string) {
    if (!reason.trim()) throw new BadRequestException('Credit reason required');
    const value = money(amount);
    const prior = await this.one<{ amount: string; reason: string; created_at: Date }>(`SELECT amount,reason,created_at
      FROM ledger_entries WHERE wallet_id=$1 AND payment_ref=$2 AND entry_type='ADJUSTMENT' AND bucket='AVAILABLE'`,
    [walletId, ref]);
    if (prior && (prior.amount !== value || prior.reason !== reason)) throw new DuplicateReferenceError(ref, 'credit');
    if (!prior) this.assertNewMovement(walletId);
    const creditedAt = prior?.created_at ?? await this.entry(walletId, ref, 'ADJUSTMENT','AVAILABLE', value, 'payments', reason);
    if (!prior) await this.record(walletId, ref, 'credit', reason);
    return { success: true, walletId, amount, reason, ref, creditedAt };
  }

  async hold(walletId: string, amount: Decimal, paymentRef: string) {
    const value = money(amount);
    const inserted = await this.one<Hold>(`INSERT INTO holds(id,wallet_id,payment_ref,amount,status)
      VALUES ($1,$2,$3,$4,'ACTIVE') ON CONFLICT (payment_ref) DO NOTHING RETURNING *`,
    [randomUUID(), walletId, paymentRef, value]);
    const row = inserted ?? await this.loadHold(paymentRef);
    if (row.wallet_id !== walletId || row.amount !== value) throw new DuplicateReferenceError(paymentRef, 'hold');
    if (inserted) {
      this.assertNewMovement(walletId);
      const { availableBalance } = await this.reads.balance(walletId, this.db);
      if (availableBalance.lt(amount)) throw new InsufficientFundsError(walletId, amount, availableBalance);
      await this.entry(walletId, paymentRef, 'HOLD','AVAILABLE', value);
      await this.entry(walletId, paymentRef, 'HOLD','HELD', value);
      await this.record(walletId, paymentRef, 'hold', 'Reserve payment funds');
    }
    return { success: true, walletId, amount, paymentRef, heldAt: row.created_at };
  }

  private async releaseHold(row: Hold, ref: string) {
    if (row.status === 'RELEASED') return row.closed_at;
    if (row.status !== 'ACTIVE') throw new ConflictException('Only active holds can be released');
    await this.entry(row.wallet_id, ref, 'HOLD_RELEASE','HELD', row.amount);
    const at = await this.entry(row.wallet_id, ref, 'HOLD_RELEASE','AVAILABLE', row.amount);
    await this.db.query("UPDATE holds SET status='RELEASED',closed_at=$2 WHERE payment_ref=$1", [ref, at]);
    return at;
  }

  private confirmFailure(decision?: FailedPaymentDecision) {
    if (decision?.paymentState !== 'Failed' || !decision.reason?.trim()) {
      throw new ConflictException('Confirmed payment failure is required');
    }
  }

  async release(walletId: string, paymentRef: string, decision?: FailedPaymentDecision) {
    this.confirmFailure(decision);
    const row = await this.loadHold(paymentRef, walletId);
    const releasedAt = await this.releaseHold(row, paymentRef);
    if (row.status === 'ACTIVE') await this.record(walletId, paymentRef, 'release', 'Release reserved funds');
    return { success: true, walletId, paymentRef, releasedAt };
  }

  private async resolveCommission(feeAmount: Decimal, agentWalletId?: string, commissionAmount?: Decimal) {
    if (agentWalletId) {
      await this.agent(agentWalletId);
      if (commissionAmount === undefined) {
        const rate = await this.one<{ value: string }>("SELECT value FROM app_settings WHERE key='commission_rate'", []);
        if (!rate) throw new Error('Missing commission_rate');
        commissionAmount = feeAmount.times(rate.value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }
    }
    if (commissionAmount !== undefined) {
      money(commissionAmount, true);
      if (commissionAmount.gt(feeAmount) || (!agentWalletId && !commissionAmount.isZero())) {
        throw new BadRequestException('Invalid commission for this hold');
      }
    }
    return commissionAmount;
  }

  private async distributeFee(paymentRef: string, fee: Decimal, agentWalletId?: string, commission?: Decimal) {
    if (fee.gt(0)) {
      const system = await this.one<{ id: string }>(`SELECT w.id FROM wallets w JOIN accounts a ON a.id=w.account_id
        WHERE a.type='system' FOR UPDATE OF w`, []);
      if (!system) throw new Error('Missing system wallet');
      const netFee = fee.minus(commission ?? 0);
      if (netFee.gt(0)) await this.entry(system.id, paymentRef, 'FEE_INCOME', 'AVAILABLE', netFee.toFixed(2));
    }
    if (agentWalletId && commission && commission.gt(0)) {
      await this.entry(agentWalletId, paymentRef, 'COMMISSION', 'AVAILABLE', commission.toFixed(2));
      await this.db.query(`INSERT INTO commissions(payment_ref,agent_wallet_id,fee_amount,commission_amount)
        VALUES ($1,$2,$3,$4)`, [paymentRef, agentWalletId, fee.toFixed(2), commission.toFixed(2)]);
    }
  }

  async capture(walletId: string, paymentRef: string, feeAmount: Decimal, agentWalletId?: string, commissionAmount?: Decimal) {
    const fee = money(feeAmount, true);
    const row = await this.loadHold(paymentRef, walletId);
    const capturedAmount = new Decimal(row.amount);
    if (row.status === 'RELEASED') throw new ConflictException('Hold already released');
    if (row.status === 'CAPTURED') {
      if (row.fee_amount !== fee || row.agent_wallet_id !== (agentWalletId ?? null) ||
          (commissionAmount !== undefined && row.commission_amount !== money(commissionAmount, true))) {
        throw new DuplicateReferenceError(paymentRef, 'capture');
      }
      return { success: true, walletId, paymentRef, capturedAmount, feeAmount, agentWalletId,
        commissionAmount: row.commission_amount === null ? undefined : new Decimal(row.commission_amount),
        capturedAt: row.closed_at };
    }
    if (feeAmount.gt(capturedAmount)) throw new BadRequestException('Fee exceeds held amount');
    commissionAmount = await this.resolveCommission(feeAmount, agentWalletId, commissionAmount);
    const capturedAt = await this.entry(walletId, paymentRef, 'CAPTURE', 'HELD', row.amount);
    await this.distributeFee(paymentRef, feeAmount, agentWalletId, commissionAmount);
    await this.db.query(`UPDATE holds SET status='CAPTURED',closed_at=$2,fee_amount=$3,
      agent_wallet_id=$4,commission_amount=$5 WHERE payment_ref=$1`,
    [paymentRef, capturedAt, fee, agentWalletId, commissionAmount?.toFixed(2)]);
    await this.record(walletId, paymentRef, 'capture', 'Settle reserved funds and distribute fees');
    return { success: true, walletId, paymentRef, capturedAmount, feeAmount, agentWalletId, commissionAmount, capturedAt };
  }

  private async reverseEarnings(paymentRef: string) {
    // Read the original postings so legacy captures with gross fee credits reverse exactly.
    const { rows } = await this.db.query(`SELECT wallet_id,entry_type,amount FROM ledger_entries
      WHERE payment_ref=$1 AND entry_type IN ('FEE_INCOME','COMMISSION') ORDER BY wallet_id`, [paymentRef]);
    for (const entry of rows as { wallet_id: string; entry_type: string; amount: string }[]) {
      await this.db.query('SELECT id FROM wallets WHERE id=$1 FOR UPDATE', [entry.wallet_id]);
      const { availableBalance } = await this.reads.balance(entry.wallet_id, this.db);
      const amount = new Decimal(entry.amount);
      if (availableBalance.lt(amount)) throw new InsufficientFundsError(entry.wallet_id, amount, availableBalance);
      const reversal = entry.entry_type === 'FEE_INCOME' ? 'FEE_REVERSAL' : 'COMMISSION_REVERSAL';
      await this.entry(entry.wallet_id, paymentRef, reversal, 'AVAILABLE', entry.amount);
    }
  }

  async refund(paymentRef: string, decision?: RefundDecision) {
    const row = await this.loadHold(paymentRef);
    if (row.status === 'CAPTURED') {
      if (decision?.paymentState !== 'Completed' || !decision.reason?.trim()) {
        throw new ConflictException('Support approval of a completed refund is required');
      }
      const approver = await this.one(`SELECT id FROM accounts
        WHERE id=$1 AND type='support' AND status='active' FOR SHARE`, [decision.approvedBy]);
      if (!approver) throw new ForbiddenException('Active support approver required');
    } else {
      this.confirmFailure(decision as FailedPaymentDecision | undefined);
    }
    let refundedAt: Date;
    if (row.status === 'CAPTURED') {
      const prior = await this.one<{ created_at: Date }>(`SELECT created_at FROM ledger_entries
        WHERE wallet_id=$1 AND payment_ref=$2 AND entry_type='REFUND' AND bucket='AVAILABLE'`, [row.wallet_id, paymentRef]);
      if (!prior) await this.reverseEarnings(paymentRef);
      refundedAt = prior?.created_at ?? await this.entry(row.wallet_id, paymentRef, 'REFUND','AVAILABLE', row.amount);
      if (!prior) await this.record(row.wallet_id, paymentRef, 'refund', decision!.reason,
        (decision as { approvedBy: string }).approvedBy);
    } else {
      refundedAt = await this.releaseHold(row, paymentRef);
      if (row.status === 'ACTIVE') await this.record(row.wallet_id, paymentRef, 'refund', decision!.reason);
    }
    return { success: true, paymentRef, refundedAmount: new Decimal(row.amount), refundedAt };
  }
}
