import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BillerPaymentOutcome } from '../../../biller-integration/models/biller.models';
import { BILLER_GATEWAY, BillerGatewayPort } from '../../../biller-integration/ports/biller-gateway.port';
import { RequeryPaymentStatusCommand } from '../../../biller-integration/commands';
import {
  UNKNOWN_PAYMENT_RETRY_POLICY,
  UNKNOWN_PAYMENT_RETRY_QUEUE,
  UnknownPaymentRetryClaim,
  UnknownPaymentRetryPolicy,
  UnknownPaymentRetryQueuePort,
} from '../domain/ports/unknown-payment-retry.port';
import { PaymentProcessing } from './payment-processing';

@Injectable()
export class UnknownPaymentRetryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UnknownPaymentRetryWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(UNKNOWN_PAYMENT_RETRY_QUEUE)
    private readonly queue: UnknownPaymentRetryQueuePort,
    @Inject(PaymentProcessing)
    private readonly processing: Pick<PaymentProcessing, 'applyOutcome'> & Partial<Pick<PaymentProcessing, 'recoverInterrupted'>>,
    @Inject(BILLER_GATEWAY)
    private readonly billers: Pick<BillerGatewayPort, 'checkStatus'>,
    @Inject(UNKNOWN_PAYMENT_RETRY_POLICY)
    private readonly policy: UnknownPaymentRetryPolicy,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => { void this.tick(); }, this.policy.pollIntervalMs);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(at = new Date()) {
    if (this.queue.listInterrupted && this.processing.recoverInterrupted) {
      for (const payment of await this.queue.listInterrupted(this.policy.batchSize)) {
        try { await this.processing.recoverInterrupted(payment); }
        catch (error) { this.logger.error('Interrupted payment recovery failed', error); }
      }
    }
    const leaseUntil = new Date(at.getTime() + this.policy.leaseSeconds * 1000);
    const claims = await this.queue.claimDue(at, leaseUntil, this.policy.batchSize);
    await Promise.allSettled(claims.map(async claim => {
      let result;
      try {
        // Command pattern (M3): the question "what happened to this payment?"
        // is an object; the worker only decides WHEN to run it.
        const command = new RequeryPaymentStatusCommand(
          this.billers,
          claim.payment.billerCode,
          claim.payment.reference,
        );
        result = await command.execute();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error ? error.stack : undefined;
        this.logger.error(
          `Status check failed for ${claim.payment.reference}; keeping payment Unknown: ${detail}`,
          stack,
        );
        await this.recordUnresolved(claim);
        return;
      }

      if (result.outcome === BillerPaymentOutcome.COMPLETED ||
          result.outcome === BillerPaymentOutcome.FAILED) {
        await this.processing.applyOutcome(claim.payment.reference, result);
      } else {
        await this.recordUnresolved(claim);
      }
    })).then(results => {
      for (const result of results) if (result.status === 'rejected') this.logger.error(result.reason);
    });
  }

  private async recordUnresolved(
    claim: UnknownPaymentRetryClaim,
  ) {
    const nextAttemptIndex = claim.retryCount + 1;
    const nextDelayMinutes = this.policy.retryAfterMinutes[nextAttemptIndex];
    const nextRetryAt = nextDelayMinutes === undefined
      ? null
      : new Date(claim.unknownSince.getTime() + nextDelayMinutes * 60_000);
    const recorded = await this.queue.recordUnresolved(
      claim.payment.reference,
      claim.retryCount,
      claim.leaseUntil,
      nextRetryAt,
    );
    if (!recorded) {
      this.logger.warn(`Unknown payment retry claim expired or changed for ${claim.payment.reference}`);
    }
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runOnce();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(`Unknown payment retry batch failed: ${detail}`, stack);
    } finally {
      this.running = false;
    }
  }
}
