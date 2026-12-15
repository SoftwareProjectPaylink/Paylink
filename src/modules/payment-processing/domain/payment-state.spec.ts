import { InvalidPaymentTransitionError, transitionPayment } from './payment-state';

describe('payment lifecycle', () => {
  it.each([
    ['Initiated', 'funds-held', 'FundsHeld'],
    ['Initiated', 'rejected', 'Rejected'],
    ['FundsHeld', 'sent-to-biller', 'SentToBiller'],
    ['SentToBiller', 'confirmed', 'Completed'],
    ['SentToBiller', 'refused', 'Failed'],
    ['SentToBiller', 'timed-out', 'Unknown'],
    ['Unknown', 'late-confirmed', 'Completed'],
    ['Unknown', 'late-refused', 'Failed'],
    ['Failed', 'hold-released', 'Refunded'],
  ] as const)('%s + %s -> %s', (state, event, expected) => {
    expect(transitionPayment(state, event)).toBe(expected);
  });

  it.each([
    ['Completed', 'refused'],
    ['Rejected', 'funds-held'],
    ['Refunded', 'hold-released'],
    ['Unknown', 'hold-released'],
    ['Failed', 'confirmed'],
    ['SentToBiller', 'late-confirmed'],
  ] as const)('rejects %s + %s', (state, event) => {
    expect(() => transitionPayment(state, event)).toThrow(InvalidPaymentTransitionError);
  });
});
