import { Inject, Injectable } from '@nestjs/common';
import { PaymentQueryPort } from '../domain/ports/payment-query.port';
import { PaymentStorePort, PAYMENT_STORE_PORT } from '../domain/ports/payment-store.port';

@Injectable()
export class PaymentQuery implements PaymentQueryPort {
  constructor(@Inject(PAYMENT_STORE_PORT) private readonly store: PaymentStorePort) {}

  findByReference(reference: string) {
    return this.store.findByReference(reference);
  }

  findHistory(reference: string) {
    return this.store.findTransitionsByReference(reference);
  }

  findLedgerEntries(reference: string) {
    return this.store.findLedgerEntries(reference);
  }

  listUnknownPayments(scope?: { billerCode: string; date: string }) {
    return this.store.listUnknownPayments(scope);
  }
}
