import Decimal from 'decimal.js';
import {
  AccountStatusPort,
  AccountStatus,
} from '../../domain/ports/account-status.port';

export class FakeAccountStatusAdapter implements AccountStatusPort {
  private readonly statuses = new Map<string, AccountStatus>();

  public setAccountStatus(accountId: string, status: AccountStatus): void {
    this.statuses.set(accountId, status);
  }

  public async getStatus(accountId: string): Promise<AccountStatus> {
    const existing = this.statuses.get(accountId);
    if (existing) {
      return existing;
    }

    return {
      exists: false,
      blocked: false,
      verificationLevel: 'basic',
      dailyLimit: new Decimal('5000.00'),
    };
  }
}
