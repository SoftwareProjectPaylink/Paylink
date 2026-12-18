import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { WALLET_OPERATIONS_PORT, WalletOperationsPort } from '../../accounts-wallet/domain/ports';
import { DomainEventPublisher, DOMAIN_EVENT_PUBLISHER } from '../domain/ports/domain-event-publisher.port';
import { PaymentStorePort, PAYMENT_STORE_PORT } from '../domain/ports/payment-store.port';
import {
  RefundRequestRecord,
  RefundRequestStorePort,
  REFUND_REQUEST_STORE_PORT,
} from '../domain/ports/refund-request-store.port';
import { TransactionService } from '../../../common/db/transaction.service';

@Injectable()
export class RefundRequests {
  constructor(
    @Inject(PAYMENT_STORE_PORT) private readonly payments: PaymentStorePort,
    @Inject(REFUND_REQUEST_STORE_PORT) private readonly requests: RefundRequestStorePort,
    @Inject(WALLET_OPERATIONS_PORT) private readonly wallets: WalletOperationsPort,
    @Inject(DOMAIN_EVENT_PUBLISHER) private readonly events: DomainEventPublisher,
    @Inject(TransactionService)
    private readonly transactions: Pick<TransactionService, 'withTransaction'>,
  ) {}

  async request(paymentReference: string, requestedBy: string, reason: string): Promise<RefundRequestRecord> {
    if (!reason.trim()) throw new ConflictException('Refund reason is required');
    const payment = await this.payments.findByReference(paymentReference);
    if (!payment || payment.state !== 'Completed') {
      throw new ConflictException('Only completed payments can be submitted for refund');
    }
    if (payment.accountId !== requestedBy) throw new ForbiddenException();
    reason = reason.trim();

    const existing = await this.requests.find(paymentReference);
    if (existing) {
      if (existing.requestedBy !== requestedBy || existing.reason !== reason) {
        throw new ConflictException('A refund request already exists for this payment');
      }
      return existing;
    }
    const created = await this.requests.create(paymentReference, requestedBy, reason);
    if (created.requestedBy !== requestedBy || created.reason !== reason) {
      throw new ConflictException('A refund request already exists for this payment');
    }
    return created;
  }

  async approve(paymentReference: string, approvedBy: string, reason: string): Promise<RefundRequestRecord> {
    if (!reason.trim()) throw new ConflictException('Approval reason is required');
    return this.transactions.withTransaction(async transaction => {
      const request = await this.requests.find(paymentReference, transaction);
      if (!request) throw new ConflictException('Refund request not found');
      if (request.status === 'APPROVED') return request;

      const payment = await this.payments.findByReference(paymentReference, transaction);
      if (!payment || payment.state !== 'Completed') {
        throw new ConflictException('Only completed payments can be refunded');
      }
      await this.wallets.refund(paymentReference, { paymentState: 'Completed', approvedBy, reason }, transaction);
      const approved = await this.requests.approve(paymentReference, approvedBy, reason, transaction);
      await this.events.publish({
        type: 'PaymentRefunded',
        payment,
        occurredAt: new Date(),
        details: { requestedBy: request.requestedBy, approvedBy, reason },
      }, transaction);
      return approved;
    });
  }
}
