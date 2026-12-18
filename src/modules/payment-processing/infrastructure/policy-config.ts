import { AgentConfirmationPolicy } from '../domain/ports/agent-payment-confirmation.port';
import { UnknownPaymentRetryPolicy } from '../domain/ports/unknown-payment-retry.port';

// Business rules from the brief (section 2.6) live here as defaults and are overridable by
// environment variables, so docker-compose settings are really used and nothing is hardcoded
// in app.module.ts.

function positiveInteger(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${key} must be a positive integer`);
  return value;
}

function increasingList(env: NodeJS.ProcessEnv, key: string, fallback: number[]): number[] {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const values = raw.split(',').map(value => Number(value.trim()));
  if (values.length !== fallback.length || values.some(v => !Number.isSafeInteger(v) || v < 1)
      || values.some((v, i) => i > 0 && v <= values[i - 1])) {
    throw new Error(`${key} must contain ${fallback.length} increasing positive integers`);
  }
  return values;
}

export function unknownPaymentRetryPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): UnknownPaymentRetryPolicy {
  return {
    retryAfterMinutes: increasingList(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_MINUTES', [1, 5, 15]),
    pollIntervalMs: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_POLL_SECONDS', 5) * 1000,
    leaseSeconds: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_LEASE_SECONDS', 30),
    batchSize: positiveInteger(env, 'PAYLINK_UNKNOWN_PAYMENT_RETRY_BATCH_SIZE', 10),
  };
}

export function agentConfirmationPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): AgentConfirmationPolicy {
  return {
    codeDigits: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_CODE_DIGITS', 6),
    expirySeconds: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_EXPIRY_SECONDS', 300),
    maxFailedAttempts: positiveInteger(env, 'PAYLINK_AGENT_CONFIRMATION_MAX_ATTEMPTS', 3),
  };
}
