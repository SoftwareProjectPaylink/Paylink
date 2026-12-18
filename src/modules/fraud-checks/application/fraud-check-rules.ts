import Decimal from 'decimal.js';
import { AccountStatus } from '../../accounts-wallet/domain/ports/account-status.port';
import {
  AccountBlockPort,
  FraudPolicyPort,
  PaymentHistoryPort,
} from '../domain/ports/fraud-dependencies.port';
import { FraudCheckResult } from '../domain/ports/fraud-check.port';

export interface FraudRuleContext {
  accountId: string;
  totalAmount: Decimal;
  at: Date;
  accountStatus: AccountStatus;
}

export interface FraudCheckRule {
  check(context: FraudRuleContext, next: () => Promise<FraudCheckResult>): Promise<FraudCheckResult>;
}

export class AccountBlockedRule implements FraudCheckRule {
  constructor(private readonly accountBlocks: AccountBlockPort) {}

  async check(context: FraudRuleContext, next: () => Promise<FraudCheckResult>) {
    if (context.accountStatus.blocked || await this.accountBlocks.isBlocked(context.accountId, context.at)) {
      return { passed: false, reason: 'Account is blocked' };
    }
    return next();
  }
}

export class DailyLimitRule implements FraudCheckRule {
  constructor(private readonly history: PaymentHistoryPort) {}

  async check(context: FraudRuleContext, next: () => Promise<FraudCheckResult>) {
    const dailyTotal = await this.history.dailyTotal(context.accountId, context.at);
    if (!dailyTotal.isFinite() || dailyTotal.isNegative()) {
      throw new Error('Invalid fraud payment history');
    }
    if (dailyTotal.plus(context.totalAmount).gt(context.accountStatus.dailyLimit)) {
      return { passed: false, reason: 'Daily payment limit exceeded' };
    }
    return next();
  }
}

export class VelocityRule implements FraudCheckRule {
  constructor(
    private readonly history: PaymentHistoryPort,
    private readonly accountBlocks: AccountBlockPort,
    private readonly policies: FraudPolicyPort,
  ) {}

  async check(context: FraudRuleContext, next: () => Promise<FraudCheckResult>) {
    const policy = await this.policies.getPolicy();
    if (!Number.isInteger(policy.maxPaymentsInWindow) || policy.maxPaymentsInWindow < 1 ||
        !Number.isInteger(policy.windowSeconds) || policy.windowSeconds < 1 ||
        !Number.isInteger(policy.blockDurationMinutes) || policy.blockDurationMinutes < 1) {
      throw new Error('Invalid fraud policy');
    }

    const recentAttempts = await this.history.recentAttemptCount(
      context.accountId,
      context.at,
      policy.windowSeconds,
    );
    if (!Number.isInteger(recentAttempts) || recentAttempts < 0) {
      throw new Error('Invalid payment attempt count');
    }
    if (recentAttempts >= policy.maxPaymentsInWindow) {
      const reason = 'Payment velocity limit exceeded';
      const blockedUntil = new Date(context.at.getTime() + policy.blockDurationMinutes * 60_000);
      await this.accountBlocks.block(context.accountId, reason, blockedUntil);
      return { passed: false, reason };
    }
    return next();
  }
}
