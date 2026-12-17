import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import Decimal from 'decimal.js';
import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
  AGENT_CONFIRMATION_POLICY,
  AGENT_PAYMENT_CONFIRMATION_STORE_PORT,
  AgentConfirmationNotificationPort,
  AgentConfirmationPolicy,
  AgentPaymentConfirmation,
  AgentPaymentConfirmationStorePort,
  CUSTOMER_DIRECTORY_PORT,
  CustomerDirectoryPort,
} from '../domain/ports/agent-payment-confirmation.port';

export interface StartAgentPaymentConfirmation {
  agentAccountId: string;
  customerAccountId: string;
  billerCode: string;
  serviceId?: string;
  customerReference: string;
  amount: Decimal;
  idempotencyKey: string;
}

export interface ConsumeAgentPaymentConfirmation extends StartAgentPaymentConfirmation {
  confirmationId: string;
  code: string;
}

@Injectable()
export class AgentPaymentConfirmations {
  constructor(
    @Inject(AGENT_PAYMENT_CONFIRMATION_STORE_PORT)
    private readonly confirmations: AgentPaymentConfirmationStorePort,
    @Inject(CUSTOMER_DIRECTORY_PORT)
    private readonly customers: CustomerDirectoryPort,
    @Inject(AGENT_CONFIRMATION_NOTIFICATION_PORT)
    private readonly notifications: AgentConfirmationNotificationPort,
    @Inject(AGENT_CONFIRMATION_POLICY)
    private readonly policy: AgentConfirmationPolicy,
  ) {
    if (!Number.isInteger(policy.codeDigits) || policy.codeDigits < 4 || policy.codeDigits > 9 ||
        !Number.isInteger(policy.expirySeconds) || policy.expirySeconds < 1 ||
        !Number.isInteger(policy.maxFailedAttempts) || policy.maxFailedAttempts < 1) {
      throw new Error('Agent confirmation policy is invalid');
    }
  }

  async issue(request: StartAgentPaymentConfirmation, at = new Date()) {
    this.validateRequest(request);
    if (!Number.isFinite(at.getTime())) throw new ConflictException('Invalid confirmation time');

    const confirmationId = randomUUID();
    const expiresAt = new Date(at.getTime() + this.policy.expirySeconds * 1000);
    const customer = await this.customers.findCustomerAccount(request.customerAccountId);
    if (!customer || customer.accountId !== request.customerAccountId) {
      return { confirmationId, expiresAt };
    }

    const code = randomInt(0, 10 ** this.policy.codeDigits).toString().padStart(this.policy.codeDigits, '0');
    const codeSalt = randomBytes(16).toString('hex');
    const codeHash = scryptSync(code, codeSalt, 32).toString('hex');
    const confirmation: AgentPaymentConfirmation = {
      ...request,
      id: confirmationId,
      codeSalt,
      codeHash,
      failedAttempts: 0,
      expiresAt,
    };
    await this.confirmations.create(confirmation);

    try {
      await this.notifications.sendAgentPaymentCode(request.customerAccountId, code, expiresAt);
    } catch (error) {
      await this.confirmations.expire(confirmationId);
      throw new ServiceUnavailableException('Unable to deliver agent confirmation code', { cause: error });
    }

    return { confirmationId, expiresAt };
  }

  async consume(request: ConsumeAgentPaymentConfirmation, at = new Date()) {
    this.validateRequest(request);
    if (!Number.isFinite(at.getTime())) throw new ConflictException('Invalid confirmation time');
    const confirmation = await this.confirmations.find(request.confirmationId, request.agentAccountId);
    if (!confirmation || !this.matchesRequest(confirmation, request) ||
        confirmation.expiresAt.getTime() <= at.getTime() ||
        confirmation.failedAttempts >= this.policy.maxFailedAttempts) {
      throw new ForbiddenException('Invalid or expired agent confirmation code');
    }

    const matches = /^\d+$/.test(request.code) &&
      request.code.length === this.policy.codeDigits &&
      this.matchesCode(confirmation, request.code);
    if (confirmation.usedAt) {
      if (matches) return { customerAccountId: confirmation.customerAccountId };
      throw new ForbiddenException('Invalid or expired agent confirmation code');
    }
    if (!matches) {
      const recorded = await this.confirmations.incrementFailedAttempts(
        confirmation.id,
        request.agentAccountId,
        confirmation.failedAttempts,
        this.policy.maxFailedAttempts,
      );
      if (!recorded) throw new ConflictException('Confirmation code state changed; request a new code');
      throw new ForbiddenException('Invalid or expired agent confirmation code');
    }

    const consumed = await this.confirmations.markUsed(
      confirmation.id,
      request.agentAccountId,
      confirmation.failedAttempts,
      this.policy.maxFailedAttempts,
    );
    if (!consumed) {
      const current = await this.confirmations.find(request.confirmationId, request.agentAccountId);
      if (current?.usedAt && this.matchesRequest(current, request) && this.matchesCode(current, request.code)) {
        return { customerAccountId: current.customerAccountId };
      }
      throw new ConflictException('Confirmation code state changed; request a new code');
    }
    return { customerAccountId: confirmation.customerAccountId };
  }

  private validateRequest(request: StartAgentPaymentConfirmation) {
    if (!request.agentAccountId.trim() || !request.customerAccountId.trim() ||
        !request.billerCode.trim() || !request.customerReference.trim() ||
        !request.idempotencyKey.trim() || !request.amount.isFinite() ||
        !request.amount.gt(0) || request.amount.decimalPlaces() > 2) {
      throw new ConflictException('Invalid agent confirmation request');
    }
  }

  private matchesRequest(
    confirmation: AgentPaymentConfirmation,
    request: ConsumeAgentPaymentConfirmation,
  ) {
    return confirmation.customerAccountId === request.customerAccountId &&
      confirmation.serviceId === request.serviceId && confirmation.billerCode === request.billerCode &&
      confirmation.customerReference === request.customerReference &&
      confirmation.idempotencyKey === request.idempotencyKey &&
      confirmation.amount.eq(request.amount);
  }

  private matchesCode(confirmation: AgentPaymentConfirmation, code: string) {
    const expected = Buffer.from(confirmation.codeHash, 'hex');
    const actual = scryptSync(code, confirmation.codeSalt, 32);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
}
