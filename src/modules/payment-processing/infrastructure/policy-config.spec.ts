import { agentConfirmationPolicyFromEnv, unknownPaymentRetryPolicyFromEnv } from './policy-config';

describe('policy configuration from environment', () => {
  it('uses the business-rule defaults when nothing is set', () => {
    expect(unknownPaymentRetryPolicyFromEnv({})).toEqual({
      retryAfterMinutes: [1, 5, 15], pollIntervalMs: 5000, leaseSeconds: 30, batchSize: 10,
    });
    expect(agentConfirmationPolicyFromEnv({})).toEqual({ codeDigits: 6, expirySeconds: 300, maxFailedAttempts: 3 });
  });

  it('reads the values that docker-compose passes in', () => {
    const policy = unknownPaymentRetryPolicyFromEnv({
      PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES: '2,10,30',
      PAYLINK_UNKNOWN_PAYMENT_RETRY_POLL_SECONDS: '7',
      PAYLINK_UNKNOWN_PAYMENT_RETRY_LEASE_SECONDS: '45',
      PAYLINK_UNKNOWN_PAYMENT_RETRY_BATCH_SIZE: '20',
    });
    expect(policy).toEqual({ retryAfterMinutes: [2, 10, 30], pollIntervalMs: 7000, leaseSeconds: 45, batchSize: 20 });
    expect(agentConfirmationPolicyFromEnv({
      PAYLINK_AGENT_CONFIRMATION_CODE_DIGITS: '4',
      PAYLINK_AGENT_CONFIRMATION_EXPIRY_SECONDS: '60',
      PAYLINK_AGENT_CONFIRMATION_MAX_ATTEMPTS: '5',
    })).toEqual({ codeDigits: 4, expirySeconds: 60, maxFailedAttempts: 5 });
  });

  it('rejects invalid values instead of silently using them', () => {
    expect(() => unknownPaymentRetryPolicyFromEnv({ PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES: '5,1,15' })).toThrow();
    expect(() => unknownPaymentRetryPolicyFromEnv({ PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES: '1,5' })).toThrow();
    expect(() => agentConfirmationPolicyFromEnv({ PAYLINK_AGENT_CONFIRMATION_CODE_DIGITS: '0' })).toThrow();
  });
});
