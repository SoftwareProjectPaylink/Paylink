import Decimal from 'decimal.js';

export const CUSTOMER_DIRECTORY_PORT = Symbol('CUSTOMER_DIRECTORY_PORT');
export const AGENT_CONFIRMATION_NOTIFICATION_PORT = Symbol('AGENT_CONFIRMATION_NOTIFICATION_PORT');
export const AGENT_PAYMENT_CONFIRMATION_STORE_PORT = Symbol('AGENT_PAYMENT_CONFIRMATION_STORE_PORT');
export const AGENT_CONFIRMATION_POLICY = Symbol('AGENT_CONFIRMATION_POLICY');

export interface CustomerDirectoryPort {
  findCustomerAccount(accountId: string): Promise<{ accountId: string } | undefined>;
}

export interface AgentConfirmationNotificationPort {
  sendAgentPaymentCode(customerAccountId: string, code: string, expiresAt: Date): Promise<void>;
}

export interface AgentConfirmationPolicy {
  codeDigits: number;
  expirySeconds: number;
  maxFailedAttempts: number;
}

export interface AgentPaymentConfirmation {
  id: string;
  agentAccountId: string;
  customerAccountId: string;
  billerCode: string;
  serviceId?: string;
  customerReference: string;
  amount: Decimal;
  idempotencyKey: string;
  codeSalt: string;
  codeHash: string;
  failedAttempts: number;
  expiresAt: Date;
  usedAt?: Date;
}

export interface AgentPaymentConfirmationStorePort {
  create(confirmation: AgentPaymentConfirmation): Promise<void>;
  find(id: string, agentAccountId: string): Promise<AgentPaymentConfirmation | undefined>;
  incrementFailedAttempts(
    id: string,
    agentAccountId: string,
    expectedAttempts: number,
    maxAttempts: number,
  ): Promise<boolean>;
  markUsed(
    id: string,
    agentAccountId: string,
    expectedAttempts: number,
    maxAttempts: number,
  ): Promise<boolean>;
  expire(id: string): Promise<void>;
}
