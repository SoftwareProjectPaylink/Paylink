export type PaymentState =
  | 'Initiated'
  | 'FundsHeld'
  | 'Rejected'
  | 'SentToBiller'
  | 'Completed'
  | 'Failed'
  | 'Unknown'
  | 'Refunded';

export type PaymentEvent =
  | 'funds-held'
  | 'rejected'
  | 'sent-to-biller'
  | 'confirmed'
  | 'refused'
  | 'timed-out'
  | 'late-confirmed'
  | 'late-refused'
  | 'hold-released';

const transitions: Record<PaymentState, Partial<Record<PaymentEvent, PaymentState>>> = {
  Initiated: { 'funds-held': 'FundsHeld', rejected: 'Rejected' },
  FundsHeld: { 'sent-to-biller': 'SentToBiller' },
  Rejected: {},
  SentToBiller: { confirmed: 'Completed', refused: 'Failed', 'timed-out': 'Unknown' },
  Completed: {},
  Failed: { 'hold-released': 'Refunded' },
  Unknown: { 'late-confirmed': 'Completed', 'late-refused': 'Failed' },
  Refunded: {},
};

export class InvalidPaymentTransitionError extends Error {
  constructor(state: PaymentState, event: PaymentEvent) {
    super(`Payment cannot transition from ${state} on ${event}`);
    this.name = 'InvalidPaymentTransitionError';
  }
}

export function transitionPayment(state: PaymentState, event: PaymentEvent): PaymentState {
  const next = transitions[state][event];
  if (!next) throw new InvalidPaymentTransitionError(state, event);
  return next;
}
