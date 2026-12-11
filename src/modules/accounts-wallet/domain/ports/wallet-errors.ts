import Decimal from 'decimal.js';

export class InsufficientFundsError extends Error {
  constructor(
    public readonly walletId: string,
    public readonly requiredAmount: Decimal,
    public readonly availableBalance: Decimal,
  ) {
    super(
      `Insufficient funds for wallet '${walletId}': required ${requiredAmount.toFixed(2)}, available ${availableBalance.toFixed(2)}`,
    );
    this.name = 'InsufficientFundsError';
    Object.setPrototypeOf(this, InsufficientFundsError.prototype);
  }
}

export class DuplicateReferenceError extends Error {
  constructor(
    public readonly paymentRef: string,
    public readonly operation: string,
    message?: string,
  ) {
    super(
      message ??
        `Duplicate reference '${paymentRef}' detected with conflicting parameters for operation '${operation}'`,
    );
    this.name = 'DuplicateReferenceError';
    Object.setPrototypeOf(this, DuplicateReferenceError.prototype);
  }
}

export class WalletBlockedError extends Error {
  constructor(public readonly walletId: string) {
    super(`Wallet '${walletId}' is blocked and cannot perform financial operations`);
    this.name = 'WalletBlockedError';
    Object.setPrototypeOf(this, WalletBlockedError.prototype);
  }
}
