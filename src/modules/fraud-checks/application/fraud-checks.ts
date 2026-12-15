import { Inject, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  ACCOUNT_STATUS_PORT,
  AccountStatusPort,
} from '../../accounts-wallet/domain/ports/account-status.port';
import {
  ACCOUNT_BLOCK_PORT,
  AccountBlockPort,
  FRAUD_POLICY_PORT,
  FraudPolicyPort,
  PAYMENT_HISTORY_PORT,
  PaymentHistoryPort,
} from '../domain/ports/fraud-dependencies.port';
import { FraudCheckPort, FraudCheckResult } from '../domain/ports/fraud-check.port';
import {
  AccountBlockedRule,
  DailyLimitRule,
  FraudCheckRule,
  FraudRuleContext,
  VelocityRule,
} from './fraud-check-rules';

@Injectable()
export class FraudChecks implements FraudCheckPort {
  private readonly rules: FraudCheckRule[];

  constructor(
    @Inject(ACCOUNT_STATUS_PORT)
    private readonly accounts: AccountStatusPort,
    @Inject(PAYMENT_HISTORY_PORT)
    history: PaymentHistoryPort,
    @Inject(ACCOUNT_BLOCK_PORT)
    accountBlocks: AccountBlockPort,
    @Inject(FRAUD_POLICY_PORT)
    policies: FraudPolicyPort,
  ) {
    this.rules = [
      new AccountBlockedRule(accountBlocks),
      new DailyLimitRule(history),
      new VelocityRule(history, accountBlocks, policies),
    ];
  }

  async check(accountId: string, totalAmount: Decimal, at: Date): Promise<FraudCheckResult> {
    if (!totalAmount.isFinite() || !totalAmount.isPositive() || !Number.isFinite(at.getTime())) {
      throw new Error('Invalid fraud check input');
    }

    const status = await this.accounts.getStatus(accountId);
    if (!status.exists) return { passed: false, reason: 'Account does not exist' };
    const context: FraudRuleContext = { accountId, totalAmount, at, accountStatus: status };
    return this.runRule(0, context);
  }

  private runRule(index: number, context: FraudRuleContext): Promise<FraudCheckResult> {
    const rule = this.rules[index];
    if (!rule) return Promise.resolve({ passed: true });
    return rule.check(context, () => this.runRule(index + 1, context));
  }
}
