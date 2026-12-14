import Decimal from 'decimal.js';

export const ACCOUNT_STATUS_PORT = Symbol('ACCOUNT_STATUS_PORT');

export type VerificationLevel = 'basic' | 'verified';

export interface AccountStatus {
  exists: boolean;
  blocked: boolean;
  verificationLevel: VerificationLevel;
  dailyLimit: Decimal;
}

export interface AccountStatusPort {
  getStatus(accountId: string): Promise<AccountStatus>;
}
