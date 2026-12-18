import { ConflictException, ForbiddenException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { Actor } from '../../../common/auth/actor.guard';
import { AgentPaymentConfirmations } from '../application/agent-payment-confirmations';
import { PaymentInquiry } from '../application/payment-inquiry';
import { PaymentProcessing } from '../application/payment-processing';
import { PaymentQueryPort } from '../domain/ports/payment-query.port';
import { WalletAccessPort } from '../domain/ports/payment-api-dependencies.port';
import { RefundRequests } from '../application/refund-requests';
import { PaymentsController } from './payments.controller';

describe('PaymentsController agent confirmation flow', () => {
  const agent: Actor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa1003', type: 'agent' };
  const body = {
    billerCode: 'AQUACO',
    customerReference: 'WATER-1',
    amount: '50.00',
    idempotencyKey: 'agent-payment-1',
    customerAccountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb1001',
    confirmationId: 'cccccccc-cccc-4ccc-8ccc-cccccccc1001',
    confirmationCode: '123456',
  };
  let processing: jest.Mocked<Pick<PaymentProcessing, 'findExisting' | 'pay'>>;
  let inquiry: jest.Mocked<Pick<PaymentInquiry, 'inquire'>>;
  let confirmations: jest.Mocked<Pick<AgentPaymentConfirmations, 'issue' | 'consume'>>;
  let controller: PaymentsController;

  beforeEach(() => {
    processing = {
      findExisting: jest.fn().mockResolvedValue(undefined),
      pay: jest.fn().mockResolvedValue({
        reference: 'payment-1',
        accountId: body.customerAccountId,
        walletId: 'wallet-customer',
        agentWalletId: 'wallet-agent',
        idempotencyKey: body.idempotencyKey,
        billerCode: body.billerCode,
        customerReference: body.customerReference,
        state: 'Completed',
        amount: new Decimal('50.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('52.50'),
        createdAt: new Date('2026-12-15T10:00:00Z'),
      }),
    };
    inquiry = {
      inquire: jest.fn().mockResolvedValue({
        amount: new Decimal('50.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('52.50'),
        ruleApplied: 'FIXED',
      }),
    };
    confirmations = {
      issue: jest.fn().mockResolvedValue({
        confirmationId: body.confirmationId,
        expiresAt: new Date('2026-12-15T10:05:00Z'),
      }),
      consume: jest.fn().mockResolvedValue({ customerAccountId: body.customerAccountId }),
    };
    const refunds: Pick<RefundRequests, 'request' | 'approve'> = {
      request: jest.fn(),
      approve: jest.fn(),
    };
    const query: PaymentQueryPort = {
      findByReference: jest.fn(),
      findHistory: jest.fn(),
      findLedgerEntries: jest.fn().mockResolvedValue([]),
      listUnknownPayments: jest.fn().mockResolvedValue([]),
    };
    const wallets: WalletAccessPort = {
      getCustomerWalletId: jest.fn().mockResolvedValue('wallet-customer'),
      getAgentWalletId: jest.fn().mockResolvedValue('wallet-agent'),
    };
    controller = new PaymentsController(
      processing,
      inquiry,
      refunds,
      confirmations,
      query,
      wallets,
    );
  });

  it('issues a confirmation without creating a payment', async () => {
    await expect(controller.requestAgentConfirmation({
      customerAccountId: body.customerAccountId,
      billerCode: body.billerCode,
      customerReference: body.customerReference,
      amount: body.amount,
      idempotencyKey: body.idempotencyKey,
    }, agent)).resolves.toEqual({
      confirmationId: body.confirmationId,
      expiresAt: new Date('2026-12-15T10:05:00Z'),
    });

    expect(confirmations.issue).toHaveBeenCalledWith(expect.objectContaining({
      agentAccountId: agent.id,
      customerAccountId: body.customerAccountId,
    }));
    expect(processing.pay).not.toHaveBeenCalled();
  });

  it('does not create a payment if confirmation verification fails', async () => {
    confirmations.consume.mockRejectedValueOnce(new ForbiddenException('Invalid code'));

    await expect(controller.pay(body, agent)).rejects.toThrow('Invalid code');

    expect(confirmations.consume).toHaveBeenCalled();
    expect(processing.pay).not.toHaveBeenCalled();
  });

  it('requires an agent confirmation before payment', async () => {
    const withoutCode = { ...body, confirmationId: undefined, confirmationCode: undefined };

    await expect(controller.pay(withoutCode, agent)).rejects.toThrow(ConflictException);
    expect(processing.pay).not.toHaveBeenCalled();
  });

  it('returns an existing idempotent result without consuming the code again', async () => {
    processing.findExisting.mockResolvedValueOnce({
      reference: 'payment-1',
      accountId: body.customerAccountId,
      walletId: 'wallet-customer',
      agentWalletId: 'wallet-agent',
      idempotencyKey: body.idempotencyKey,
      billerCode: body.billerCode,
      customerReference: body.customerReference,
      state: 'Completed',
      amount: new Decimal('50.00'),
      fee: new Decimal('2.50'),
      total: new Decimal('52.50'),
      createdAt: new Date('2026-12-15T10:00:00Z'),
    });

    await controller.pay(body, agent);

    expect(confirmations.consume).not.toHaveBeenCalled();
    expect(processing.pay).not.toHaveBeenCalled();
  });

  it('does not accept an agent confirmation code from a customer', async () => {
    const customer: Actor = { id: body.customerAccountId, type: 'customer' };

    await expect(controller.pay(body, customer)).rejects.toThrow(ForbiddenException);
    expect(processing.pay).not.toHaveBeenCalled();
  });
});
