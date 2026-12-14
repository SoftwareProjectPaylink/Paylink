import Decimal from 'decimal.js';
import {
  WalletOperationsPort,
  WalletBalance,
  HoldResult,
  ReleaseResult,
  CaptureResult,
  CreditResult,
  RefundResult,
  InsufficientFundsError,
  DuplicateReferenceError,
  WalletBlockedError,
} from '../../domain/ports/wallet-operations.port';

interface InternalWalletState {
  available: Decimal;
  held: Decimal;
  isBlocked: boolean;
}

interface OperationRecord {
  operation: string;
  paymentRef: string;
  walletId: string;
  amount: Decimal;
  result: HoldResult | ReleaseResult | CaptureResult | CreditResult | RefundResult;
}

export class FakeWalletOperationsAdapter implements WalletOperationsPort {
  private readonly wallets = new Map<string, InternalWalletState>();
  private readonly operations = new Map<string, OperationRecord>();

  public setBalance(
    walletId: string,
    availableBalance: Decimal,
    heldBalance: Decimal = new Decimal('0.00'),
  ): void {
    const existing = this.wallets.get(walletId);
    this.wallets.set(walletId, {
      available: availableBalance,
      held: heldBalance,
      isBlocked: existing ? existing.isBlocked : false,
    });
  }

  public setWalletBlocked(walletId: string, isBlocked: boolean): void {
    const state = this.getOrCreateWallet(walletId);
    state.isBlocked = isBlocked;
  }

  public async getBalance(walletId: string): Promise<WalletBalance> {
    const state = this.getOrCreateWallet(walletId);
    return {
      availableBalance: state.available,
      heldBalance: state.held,
    };
  }

  public async hold(walletId: string, amount: Decimal, paymentRef: string): Promise<HoldResult> {
    const state = this.getOrCreateWallet(walletId);
    if (state.isBlocked) {
      throw new WalletBlockedError(walletId);
    }

    const opKey = `hold:${paymentRef}`;
    const existingOp = this.operations.get(opKey);
    if (existingOp) {
      if (!existingOp.amount.equals(amount) || existingOp.walletId !== walletId) {
        throw new DuplicateReferenceError(paymentRef, 'hold');
      }
      return existingOp.result as HoldResult;
    }

    if (state.available.lessThan(amount)) {
      throw new InsufficientFundsError(walletId, amount, state.available);
    }

    state.available = state.available.minus(amount);
    state.held = state.held.plus(amount);

    const result: HoldResult = {
      success: true,
      paymentRef,
      walletId,
      amount,
      heldAt: new Date(),
    };

    this.operations.set(opKey, {
      operation: 'hold',
      paymentRef,
      walletId,
      amount,
      result,
    });

    return result;
  }

  public async release(walletId: string, paymentRef: string): Promise<ReleaseResult> {
    const opKey = `release:${paymentRef}`;
    const existingOp = this.operations.get(opKey);
    if (existingOp) {
      return existingOp.result as ReleaseResult;
    }

    const holdOp = this.operations.get(`hold:${paymentRef}`);
    const amountToRelease = holdOp ? holdOp.amount : new Decimal('0.00');

    const state = this.getOrCreateWallet(walletId);
    if (state.held.greaterThanOrEqualTo(amountToRelease)) {
      state.held = state.held.minus(amountToRelease);
      state.available = state.available.plus(amountToRelease);
    }

    const result: ReleaseResult = {
      success: true,
      paymentRef,
      walletId,
      releasedAt: new Date(),
    };

    this.operations.set(opKey, {
      operation: 'release',
      paymentRef,
      walletId,
      amount: amountToRelease,
      result,
    });

    return result;
  }

  public async capture(
    walletId: string,
    paymentRef: string,
    feeAmount: Decimal,
    agentWalletId?: string,
    commissionAmount?: Decimal,
  ): Promise<CaptureResult> {
    const opKey = `capture:${paymentRef}`;
    const existingOp = this.operations.get(opKey);
    if (existingOp) {
      return existingOp.result as CaptureResult;
    }

    const holdOp = this.operations.get(`hold:${paymentRef}`);
    const amountHeld = holdOp ? holdOp.amount : feeAmount;

    const state = this.getOrCreateWallet(walletId);
    state.held = state.held.minus(amountHeld);

    if (agentWalletId && commissionAmount && commissionAmount.greaterThan(new Decimal('0.00'))) {
      const agentState = this.getOrCreateWallet(agentWalletId);
      agentState.available = agentState.available.plus(commissionAmount);
    }

    const result: CaptureResult = {
      success: true,
      paymentRef,
      walletId,
      capturedAmount: amountHeld,
      feeAmount,
      agentWalletId,
      commissionAmount,
      capturedAt: new Date(),
    };

    this.operations.set(opKey, {
      operation: 'capture',
      paymentRef,
      walletId,
      amount: amountHeld,
      result,
    });

    return result;
  }

  public async credit(
    walletId: string,
    amount: Decimal,
    reason: string,
    ref: string,
  ): Promise<CreditResult> {
    const opKey = `credit:${ref}`;
    const existingOp = this.operations.get(opKey);
    if (existingOp) {
      if (!existingOp.amount.equals(amount) || existingOp.walletId !== walletId) {
        throw new DuplicateReferenceError(ref, 'credit');
      }
      return existingOp.result as CreditResult;
    }

    const state = this.getOrCreateWallet(walletId);
    state.available = state.available.plus(amount);

    const result: CreditResult = {
      success: true,
      walletId,
      amount,
      reason,
      ref,
      creditedAt: new Date(),
    };

    this.operations.set(opKey, {
      operation: 'credit',
      paymentRef: ref,
      walletId,
      amount,
      result,
    });

    return result;
  }

  public async refund(paymentRef: string): Promise<RefundResult> {
    const opKey = `refund:${paymentRef}`;
    const existingOp = this.operations.get(opKey);
    if (existingOp) {
      return existingOp.result as RefundResult;
    }

    const captureOp = this.operations.get(`capture:${paymentRef}`);
    const holdOp = this.operations.get(`hold:${paymentRef}`);
    const walletId = captureOp ? captureOp.walletId : holdOp ? holdOp.walletId : 'unknown';
    const amountToRefund = captureOp ? captureOp.amount : holdOp ? holdOp.amount : new Decimal('0.00');

    if (walletId !== 'unknown') {
      const state = this.getOrCreateWallet(walletId);
      state.available = state.available.plus(amountToRefund);
    }

    const result: RefundResult = {
      success: true,
      paymentRef,
      refundedAmount: amountToRefund,
      refundedAt: new Date(),
    };

    this.operations.set(opKey, {
      operation: 'refund',
      paymentRef,
      walletId,
      amount: amountToRefund,
      result,
    });

    return result;
  }

  private getOrCreateWallet(walletId: string): InternalWalletState {
    let state = this.wallets.get(walletId);
    if (!state) {
      state = {
        available: new Decimal('0.00'),
        held: new Decimal('0.00'),
        isBlocked: false,
      };
      this.wallets.set(walletId, state);
    }
    return state;
  }
}
