import { Logger, NotFoundException, Provider } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  BillerInquiryRequest,
  BillerInquiryResult,
  BillerInquiryStatus,
  BillerPaymentOutcome,
  BillerPaymentRequest,
  BillerPaymentResult,
  BillerStatusRequest,
} from '../../../../biller-integration/models/biller.models';
import { BillerGatewayPort, BILLER_GATEWAY } from '../../../../biller-integration/ports/biller-gateway.port';
import { TimeoutBillerGateway } from '../../../../biller-integration/adapters/timeout-biller-gateway';
import { CatalogQueryPort, CatalogService, CATALOG_QUERY_PORT, WalletAccessPort, WALLET_ACCESS_PORT } from '../../domain/ports/payment-api-dependencies.port';
import {
  AccountBlockPort,
  ACCOUNT_BLOCK_PORT,
  FraudPolicy,
  FraudPolicyPort,
  FRAUD_POLICY_PORT,
} from '../../../fraud-checks/domain/ports/fraud-dependencies.port';
import { DomainEventPublisher, DOMAIN_EVENT_PUBLISHER } from '../../domain/ports/domain-event-publisher.port';
import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
  AGENT_CONFIRMATION_POLICY,
  CUSTOMER_DIRECTORY_PORT,
  AgentConfirmationNotificationPort,
  AgentConfirmationPolicy,
  CustomerDirectoryPort,
} from '../../domain/ports/agent-payment-confirmation.port';
import {
  UNKNOWN_PAYMENT_RETRY_POLICY,
  UnknownPaymentRetryPolicy,
} from '../../domain/ports/unknown-payment-retry.port';

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing ${key} for fake payment integrations`);
  return value;
}

function positiveInteger(env: NodeJS.ProcessEnv, key: string): number {
  const value = Number(required(env, key));
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${key} must be a positive integer`);
  return value;
}

function nonNegativeInteger(env: NodeJS.ProcessEnv, key: string): number {
  const value = Number(required(env, key));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${key} must be a non-negative integer`);
  return value;
}

function positiveIntegerList(env: NodeJS.ProcessEnv, key: string, expectedCount: number): number[] {
  const values = required(env, key).split(',').map(value => Number(value.trim()));
  if (values.length !== expectedCount || values.some(value => !Number.isSafeInteger(value) || value < 1) ||
      values.some((value, index) => index > 0 && value <= values[index - 1])) {
    throw new Error(`${key} must contain ${expectedCount} increasing positive integers`);
  }
  return values;
}

export class FakeCatalogAdapter implements CatalogQueryPort {
  private readonly services = new Map<string, CatalogService>();

  constructor(minAmount: Decimal, maxAmount: Decimal) {
    this.services.set('ELECTROCO', { active: true, requiresInquiry: true, minAmount, maxAmount });
    this.services.set('AQUACO', { active: true, requiresInquiry: true, minAmount, maxAmount });
    this.services.set('TOPUPNET', { active: true, requiresInquiry: false, minAmount, maxAmount });
  }

  async getService(billerCode: string) {
    return this.services.get(billerCode.toUpperCase());
  }
}

export class FakeWalletAccessAdapter implements WalletAccessPort {
  private readonly wallets: Map<string, { customerWalletId?: string; agentWalletId?: string }>;

  constructor(serializedMap: string) {
    let values: Record<string, { customerWalletId?: string; agentWalletId?: string }>;
    try {
      values = serializedMap ? JSON.parse(serializedMap) as Record<string, { customerWalletId?: string; agentWalletId?: string }> : {};
    } catch (error) {
      throw new Error('PAYLINK_FAKE_WALLET_MAP must be valid JSON', { cause: error });
    }
    this.wallets = new Map(Object.entries(values));
  }

  async getCustomerWalletId(accountId: string) {
    const walletId = this.wallets.get(accountId)?.customerWalletId;
    if (!walletId) throw new NotFoundException('No fake customer wallet mapping configured');
    return walletId;
  }

  async getAgentWalletId(accountId: string) {
    const walletId = this.wallets.get(accountId)?.agentWalletId;
    if (!walletId) throw new NotFoundException('No fake agent wallet mapping configured');
    return walletId;
  }
}

export class FakeCustomerDirectoryAdapter implements CustomerDirectoryPort {
  constructor(private readonly serializedMap: string) {}

  async findCustomerAccount(accountId: string) {
    let values: Record<string, { customerWalletId?: string }>;
    try {
      values = this.serializedMap
        ? JSON.parse(this.serializedMap) as Record<string, { customerWalletId?: string }>
        : {};
    } catch (error) {
      throw new Error('PAYLINK_FAKE_WALLET_MAP must be valid JSON', { cause: error });
    }
    return values[accountId]?.customerWalletId ? { accountId } : undefined;
  }
}

export class FakeAgentConfirmationNotificationAdapter implements AgentConfirmationNotificationPort {
  async sendAgentPaymentCode(): Promise<void> {}
}

export class FakeAccountBlockAdapter implements AccountBlockPort {
  private readonly blockedUntil = new Map<string, Date>();

  async isBlocked(accountId: string, at: Date) {
    const until = this.blockedUntil.get(accountId);
    if (!until) return false;
    if (until <= at) {
      this.blockedUntil.delete(accountId);
      return false;
    }
    return true;
  }

  async block(accountId: string, _reason: string, blockedUntil: Date) {
    this.blockedUntil.set(accountId, blockedUntil);
  }
}

export class FakeFraudPolicyAdapter implements FraudPolicyPort {
  constructor(private readonly policy: FraudPolicy) {}

  async getPolicy() {
    return this.policy;
  }
}

export class FakeDomainEventPublisher implements DomainEventPublisher {
  readonly events: unknown[] = [];
  private readonly logger = new Logger(FakeDomainEventPublisher.name);

  async publish(event: Parameters<DomainEventPublisher['publish']>[0]) {
    this.events.push(event);
    this.logger.log(`Fake event published: ${event.type} (${event.payment.reference})`);
  }
}

export class FakeBillerGatewayAdapter implements BillerGatewayPort {
  constructor(private readonly amountDue: string, private readonly outcome: BillerPaymentOutcome,
    private readonly refusalReason: string, private readonly delayMs = 0) {}

  async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
    await this.wait(request.signal);
    return { status: BillerInquiryStatus.FOUND, amountDue: this.amountDue };
  }

  async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
    await this.wait(request.signal);
    if (this.outcome === BillerPaymentOutcome.FAILED) {
      return { outcome: this.outcome, reasonCode: 'FAKE_REFUSAL', reasonMessage: this.refusalReason };
    }
    return { outcome: this.outcome };
  }

  async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
    await this.wait(request.signal);
    return { outcome: this.outcome };
  }

  private wait(signal?: AbortSignal): Promise<void> {
    if (this.delayMs === 0 || signal?.aborted) return Promise.resolve();
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, this.delayMs);
      signal?.addEventListener('abort', finish, { once: true });
    });
  }
}

export function fakePaymentIntegrationProviders(env: NodeJS.ProcessEnv = process.env): Provider[] {
  const minAmount = new Decimal(required(env, 'PAYLINK_SINGLE_PAYMENT_MIN'));
  const maxAmount = new Decimal(required(env, 'PAYLINK_SINGLE_PAYMENT_MAX'));
  if (!minAmount.isFinite() || !maxAmount.isFinite() || minAmount.isNegative() || maxAmount.lt(minAmount)) {
    throw new Error('Fake payment amount limits are invalid');
  }
  const outcome = required(env, 'PAYLINK_FAKE_BILLER_OUTCOME') as BillerPaymentOutcome;
  if (!Object.values(BillerPaymentOutcome).includes(outcome)) {
    throw new Error('PAYLINK_FAKE_BILLER_OUTCOME is invalid');
  }
  const timeoutSeconds = positiveInteger(env, 'PAYLINK_BILLER_TIMEOUT_SECONDS');
  const billerDelayMs = nonNegativeInteger(env, 'PAYLINK_FAKE_BILLER_DELAY_MS');
  const confirmationPolicy: AgentConfirmationPolicy = {
    codeDigits: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_CODE_DIGITS'),
    expirySeconds: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_EXPIRY_SECONDS'),
    maxFailedAttempts: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_MAX_ATTEMPTS'),
  };
  const retryPolicy: UnknownPaymentRetryPolicy = {
    retryAfterMinutes: positiveIntegerList(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES', 3),
    pollIntervalMs: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_POLL_SECONDS') * 1000,
    leaseSeconds: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_LEASE_SECONDS'),
    batchSize: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_BATCH_SIZE'),
  };
  const billerGateway = new TimeoutBillerGateway(
    new FakeBillerGatewayAdapter(
      required(env, 'PAYLINK_FAKE_BILL_AMOUNT'),
      outcome,
      required(env, 'PAYLINK_FAKE_BILLER_REFUSAL_REASON'),
      billerDelayMs,
    ),
    timeoutSeconds,
  );

  return [
    { provide: CATALOG_QUERY_PORT, useValue: new FakeCatalogAdapter(minAmount, maxAmount) },
    { provide: WALLET_ACCESS_PORT, useValue: new FakeWalletAccessAdapter(env.PAYLINK_FAKE_WALLET_MAP ?? '') },
    { provide: ACCOUNT_BLOCK_PORT, useClass: FakeAccountBlockAdapter },
    {
      provide: FRAUD_POLICY_PORT,
      useValue: new FakeFraudPolicyAdapter({
        maxPaymentsInWindow: positiveInteger(env, 'PAYLINK_VELOCITY_MAX_PAYMENTS'),
        windowSeconds: positiveInteger(env, 'PAYLINK_VELOCITY_WINDOW_SECONDS'),
        blockDurationMinutes: positiveInteger(env, 'PAYLINK_VELOCITY_BLOCK_MINUTES'),
      }),
    },
    { provide: DOMAIN_EVENT_PUBLISHER, useClass: FakeDomainEventPublisher },
    { provide: CUSTOMER_DIRECTORY_PORT, useValue: new FakeCustomerDirectoryAdapter(env.PAYLINK_FAKE_WALLET_MAP ?? '') },
    { provide: AGENT_CONFIRMATION_NOTIFICATION_PORT, useClass: FakeAgentConfirmationNotificationAdapter },
    { provide: AGENT_CONFIRMATION_POLICY, useValue: confirmationPolicy },
    { provide: UNKNOWN_PAYMENT_RETRY_POLICY, useValue: retryPolicy },
    { provide: BILLER_GATEWAY, useValue: billerGateway },
  ];
}
