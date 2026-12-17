import Decimal from 'decimal.js';
import { PaymentDomainEvent } from '../../../payment-processing/domain/payment.types';

const eventTypes = ['PaymentCompleted', 'PaymentFailed', 'PaymentRejected', 'PaymentPending', 'PaymentRefunded'];
const states = ['Initiated', 'FundsHeld', 'Rejected', 'SentToBiller', 'Completed', 'Failed', 'Unknown', 'Refunded'];

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid event object');
  return value as Record<string, unknown>;
}

function string(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid event string');
  return value;
}

function date(value: unknown): Date {
  const result = new Date(string(value));
  if (!Number.isFinite(result.getTime())) throw new Error('Invalid event date');
  return result;
}

function money(value: unknown): Decimal {
  const result = new Decimal(string(value));
  if (!result.isFinite() || result.isNegative() || result.decimalPlaces() > 2) throw new Error('Invalid event amount');
  return result;
}

export function deserializePaymentEvent(value: unknown): PaymentDomainEvent {
  const event = object(value);
  const payment = object(event.payment);
  if (!eventTypes.includes(string(event.type)) || !states.includes(string(payment.state))) {
    throw new Error('Unknown payment event or state');
  }
  const details = event.details === undefined ? undefined : object(event.details);
  const optional = (value: unknown) => value === undefined ? undefined : string(value);
  return {
    type: event.type as PaymentDomainEvent['type'],
    occurredAt: date(event.occurredAt),
    details: details && {
      requestedBy: optional(details.requestedBy), approvedBy: optional(details.approvedBy), reason: optional(details.reason),
    },
    payment: {
      state: payment.state as PaymentDomainEvent['payment']['state'],
      reference: string(payment.reference), accountId: string(payment.accountId),
      walletId: string(payment.walletId), agentWalletId: optional(payment.agentWalletId),
      idempotencyKey: string(payment.idempotencyKey), billerCode: string(payment.billerCode),
      customerReference: string(payment.customerReference), reason: optional(payment.reason),
      amount: money(payment.amount), fee: money(payment.fee), total: money(payment.total), createdAt: date(payment.createdAt),
    },
  };
}
