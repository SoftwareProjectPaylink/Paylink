import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { ACCOUNT_STATUS_PORT, AccountStatusPort } from '../../accounts-wallet/domain/ports/account-status.port';
import {
  InsufficientFundsError,
  WALLET_OPERATIONS_PORT,
  WalletBlockedError,
  WalletOperationsPort,
} from '../../accounts-wallet/domain/ports';
import { BillerGatewayPort, BILLER_GATEWAY } from '../../../biller-integration/ports/biller-gateway.port';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { FeeCalculatorPort, FEE_CALCULATOR_PORT } from '../../fees-commissions/domain/ports/fee-calculator.port';
import { FraudCheckPort, FRAUD_CHECK_PORT } from '../../fraud-checks/domain/ports/fraud-check.port';
import { DomainEventPublisher, DOMAIN_EVENT_PUBLISHER } from '../domain/ports/domain-event-publisher.port';
import { PaymentStorePort, PAYMENT_STORE_PORT } from '../domain/ports/payment-store.port';
import {
  UNKNOWN_PAYMENT_RETRY_POLICY,
  UnknownPaymentRetryPolicy,
} from '../domain/ports/unknown-payment-retry.port';
import { PaymentDomainEvent, PaymentRecord } from '../domain/payment.types';
import { PaymentEvent, PaymentState, transitionPayment } from '../domain/payment-state';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';

export interface PayBillCommand {
  accountId: string;
  walletId: string;
  agentWalletId?: string;
  idempotencyKey: string;
  billerCode: string;
  customerReference: string;
  amount: Decimal;
}

@Injectable()
export class PaymentProcessing {
  private readonly inFlight = new Map<string, {
    command: PayBillCommand;
    promise: Promise<PaymentRecord>;
  }>();

  constructor(
    @Inject(PAYMENT_STORE_PORT) private readonly payments: PaymentStorePort,
    @Inject(ACCOUNT_STATUS_PORT) private readonly accounts: AccountStatusPort,
    @Inject(WALLET_OPERATIONS_PORT) private readonly wallets: WalletOperationsPort,
    @Inject(FEE_CALCULATOR_PORT) private readonly fees: FeeCalculatorPort,
    @Inject(FRAUD_CHECK_PORT) private readonly fraud: FraudCheckPort,
    @Inject(BILLER_GATEWAY) private readonly billers: BillerGatewayPort,
    @Inject(DOMAIN_EVENT_PUBLISHER) private readonly events: DomainEventPublisher,
    @Inject(TransactionService)
    private readonly transactions: Pick<TransactionService, 'withTransaction'>,
    @Inject(UNKNOWN_PAYMENT_RETRY_POLICY)
    private readonly retryPolicy: UnknownPaymentRetryPolicy,
  ) {}

  async pay(command: PayBillCommand): Promise<PaymentRecord> {
    this.validate(command);
    const key = JSON.stringify([command.accountId, command.idempotencyKey]);
    const current = this.inFlight.get(key);
    if (current) {
      this.assertSameCommand(current.command, command);
      return current.promise;
    }

    const promise = this.process(command);
    this.inFlight.set(key, { command, promise });
    try {
      return await promise;
    } finally {
      if (this.inFlight.get(key)?.promise === promise) this.inFlight.delete(key);
    }
  }

  private process(command: PayBillCommand): Promise<PaymentRecord> {
    return this.payments.withIdempotencyLock(
      command.accountId,
      command.idempotencyKey,
      () => this.processLocked(command),
    );
  }

  private async processLocked(command: PayBillCommand): Promise<PaymentRecord> {
    const previous = await this.findExisting(command);
    if (previous) {
      return previous;
    }

    const status = await this.accounts.getStatus(command.accountId);
    if (!status.exists) throw new ConflictException('Account does not exist');
    const at = new Date();
    const { fee } = await this.fees.calculate({
      billerCode: command.billerCode,
      amount: command.amount,
      at,
    });
    const total = command.amount.plus(fee);
    const created = await this.payments.createOrGet({
      ...command,
      reference: randomUUID(),
      fee,
      total,
    });
    if (!created.created) {
      this.assertSameRequest(created.payment, command);
      return created.payment;
    }

    const payment = created.payment;
    const decision = await this.fraud.check(command.accountId, total, at);
    if (!decision.passed) return this.reject(payment, decision.reason ?? 'Payment rejected');

    let held: PaymentRecord;
    try {
      held = await this.transactions.withTransaction(async transaction => {
        await this.wallets.hold(command.walletId, total, payment.reference, transaction);
        return this.move(payment, 'funds-held', undefined, transaction);
      });
    } catch (error) {
      if (error instanceof InsufficientFundsError) return this.reject(payment, 'Insufficient wallet funds');
      if (error instanceof WalletBlockedError) return this.reject(payment, 'Account is blocked');
      throw error;
    }

    const sent = await this.move(held, 'sent-to-biller');
    const result = await this.billers.submitPayment({
      amount: command.amount.toFixed(2),
      billerCode: command.billerCode,
      paymentReference: payment.reference,
      customerReference: command.customerReference,
    });
    return this.applyOutcome(sent.reference, result);
  }

  async findExisting(command: PayBillCommand): Promise<PaymentRecord | undefined> {
    this.validate(command);
    const previous = await this.payments.findByIdempotencyKey(command.accountId, command.idempotencyKey);
    if (previous) this.assertSameRequest(previous, command);
    return previous;
  }

  async applyOutcome(reference: string, result: {
    outcome: BillerPaymentOutcome;
    reasonCode?: string;
    reasonMessage?: string;
  }): Promise<PaymentRecord> {
    let payment = await this.payments.findByReference(reference);
    if (!payment) throw new ConflictException('Payment not found');
    if (payment.state === 'Failed' && result.outcome === BillerPaymentOutcome.FAILED) {
      const failedPayment = payment;
      const reason = failedPayment.reason || result.reasonMessage || result.reasonCode || 'Biller refused payment';
      payment = await this.transactions.withTransaction(async transaction => {
        await this.wallets.release(
          failedPayment.walletId,
          failedPayment.reference,
          { paymentState: 'Failed', reason },
          transaction,
        );
        return this.move(failedPayment, 'hold-released', reason, transaction);
      });
      await this.publish('PaymentFailed', payment);
      return payment;
    }
    if (payment.state !== 'SentToBiller' && payment.state !== 'Unknown') return payment;

    if (result.outcome === BillerPaymentOutcome.COMPLETED) {
      const pendingPayment = payment;
      payment = await this.transactions.withTransaction(async transaction => {
        await this.wallets.capture(
          pendingPayment.walletId,
          pendingPayment.reference,
          pendingPayment.fee,
          pendingPayment.agentWalletId,
          undefined,
          transaction,
        );
        return this.move(
          pendingPayment,
          pendingPayment.state === 'Unknown' ? 'late-confirmed' : 'confirmed',
          undefined,
          transaction,
        );
      });
      await this.publish('PaymentCompleted', payment);
      return payment;
    }

    if (result.outcome === BillerPaymentOutcome.FAILED) {
      const pendingPayment = payment;
      const reason = result.reasonMessage || result.reasonCode || 'Biller refused payment';
      payment = await this.transactions.withTransaction(async transaction => {
        const failed = await this.move(
          pendingPayment,
          pendingPayment.state === 'Unknown' ? 'late-refused' : 'refused',
          reason,
          transaction,
        );
        await this.wallets.release(
          pendingPayment.walletId,
          pendingPayment.reference,
          { paymentState: 'Failed', reason },
          transaction,
        );
        return this.move(failed, 'hold-released', reason, transaction);
      });
      await this.publish('PaymentFailed', payment);
      return payment;
    }

    if (payment.state === 'SentToBiller') {
      const unknownSince = new Date();
      const nextRetryAt = new Date(
        unknownSince.getTime() + this.retryPolicy.retryAfterMinutes[0] * 60_000,
      );
      payment = await this.move(payment, 'timed-out', undefined, undefined, {
        unknownSince,
        nextRetryAt,
      });
    }
    await this.publish('PaymentPending', payment);
    return payment;
  }

  private async reject(payment: PaymentRecord, reason: string): Promise<PaymentRecord> {
    const rejected = await this.move(payment, 'rejected', reason);
    await this.publish('PaymentRejected', rejected);
    return rejected;
  }

  private move(
    payment: PaymentRecord,
    event: PaymentEvent,
    reason?: string,
    transaction?: Queryable,
    retrySchedule?: { unknownSince: Date; nextRetryAt: Date },
  ): Promise<PaymentRecord> {
    const expectedState: PaymentState = transitionPayment(payment.state, event);
    return this.payments.transition(
      payment.reference,
      payment.state,
      event,
      reason,
      transaction,
      retrySchedule,
    )
      .then(updated => {
        if (updated.state !== expectedState) throw new Error('Payment repository returned an invalid state');
        return updated;
      });
  }

  private publish(type: PaymentDomainEvent['type'], payment: PaymentRecord) {
    return this.events.publish({ type, payment, occurredAt: new Date() });
  }

  private validate(command: PayBillCommand) {
    if (!command.accountId.trim() || !command.walletId.trim() || !command.idempotencyKey.trim() ||
        !command.billerCode.trim() || !command.customerReference.trim() ||
        !command.amount.isFinite() || !command.amount.isPositive() || command.amount.decimalPlaces() > 2) {
      throw new ConflictException('Invalid payment request');
    }
  }

  private assertSameRequest(payment: PaymentRecord, command: PayBillCommand) {
    if (payment.walletId !== command.walletId || payment.agentWalletId !== command.agentWalletId ||
        payment.billerCode !== command.billerCode || payment.customerReference !== command.customerReference ||
        !payment.amount.eq(command.amount)) {
      throw new ConflictException('Idempotency key was already used for a different payment');
    }
  }

  private assertSameCommand(existing: PayBillCommand, command: PayBillCommand) {
    if (existing.walletId !== command.walletId || existing.agentWalletId !== command.agentWalletId ||
        existing.billerCode !== command.billerCode ||
        existing.customerReference !== command.customerReference ||
        !existing.amount.eq(command.amount)) {
      throw new ConflictException('Idempotency key was already used for a different payment');
    }
  }
}
