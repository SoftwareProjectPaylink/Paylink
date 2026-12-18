import {
  Body, ConflictException, Controller, ForbiddenException, Get, Inject, Param, Post, UseGuards,
  UsePipes, ValidationPipe,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import Decimal from 'decimal.js';
import { Actor, ActorGuard, CurrentActor, Roles } from '../../../common/auth/actor.guard';
import { PaymentQueryPort, PAYMENT_QUERY_PORT } from '../domain/ports/payment-query.port';
import { WalletAccessPort, WALLET_ACCESS_PORT } from '../domain/ports/payment-api-dependencies.port';
import { PaymentProcessing } from '../application/payment-processing';
import { PaymentInquiry } from '../application/payment-inquiry';
import { RefundRequests } from '../application/refund-requests';
import { AgentPaymentConfirmations } from '../application/agent-payment-confirmations';
import {
  PayPaymentDto,
  PaymentInquiryDto,
  RefundReasonDto,
  StartAgentPaymentConfirmationDto,
} from './payments.dto';

@ApiTags('Payments')
@Controller('payments')
@UseGuards(ActorGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class PaymentsController {
  constructor(
    @Inject(PaymentProcessing)
    private readonly processing: Pick<PaymentProcessing, 'findExisting' | 'pay'>,
    @Inject(PaymentInquiry)
    private readonly inquiry: Pick<PaymentInquiry, 'inquire'>,
    @Inject(RefundRequests)
    private readonly refunds: Pick<RefundRequests, 'request' | 'approve'>,
    @Inject(AgentPaymentConfirmations)
    private readonly confirmations: Pick<AgentPaymentConfirmations, 'issue' | 'consume'>,
    @Inject(PAYMENT_QUERY_PORT) private readonly query: PaymentQueryPort,
    @Inject(WALLET_ACCESS_PORT) private readonly wallets: WalletAccessPort,
  ) {}

  @Post('inquiries')
  @Roles('customer', 'agent')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Inquire a bill and calculate the service fee and total' })
  async inquire(@Body() body: PaymentInquiryDto) {
    const quote = await this.inquiry.inquire(
      body.billerCode,
      body.customerReference,
      body.amount ? new Decimal(body.amount) : undefined, undefined, body.serviceId,
    );
    return {
      amount: quote.amount.toFixed(2),
      fee: quote.fee.toFixed(2),
      total: quote.total.toFixed(2),
      ruleApplied: quote.ruleApplied,
    };
  }

  @Post('confirmations')
  @Roles('agent')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Request a one-time customer confirmation code before an agent payment' })
  async requestAgentConfirmation(
    @Body() body: StartAgentPaymentConfirmationDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.confirmations.issue({
      agentAccountId: actor.id,
      customerAccountId: body.customerAccountId.toLowerCase(),
      serviceId: body.serviceId?.toLowerCase(),
      billerCode: body.billerCode,
      customerReference: body.customerReference,
      amount: new Decimal(body.amount),
      idempotencyKey: body.idempotencyKey,
    });
  }

  @Post()
  @Roles('customer', 'agent')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Pay an inquired bill or top up a service from a wallet' })
  async pay(@Body() body: PayPaymentDto, @CurrentActor() actor: Actor) {
    const accountId = actor.type === 'customer' ? actor.id : body.customerAccountId?.toLowerCase();
    if (!accountId) throw new ConflictException('Customer account is required for an agent payment');
    if (actor.type === 'agent' && (!body.confirmationId || !body.confirmationCode)) {
      throw new ConflictException('Agent confirmation code is required');
    }
    if (actor.type === 'customer' && (body.confirmationId || body.confirmationCode)) {
      throw new ForbiddenException();
    }
    if (actor.type === 'customer' && body.customerAccountId &&
        body.customerAccountId.toLowerCase() !== actor.id) {
      throw new ForbiddenException();
    }

    const amount = new Decimal(body.amount ?? '');
    const walletId = await this.wallets.getCustomerWalletId(accountId);
    const agentWalletId = actor.type === 'agent' ? await this.wallets.getAgentWalletId(actor.id) : undefined;
    const command = {
      accountId,
      walletId,
      agentWalletId,
      idempotencyKey: body.idempotencyKey,
      serviceId: body.serviceId?.toLowerCase(),
      billerCode: body.billerCode,
      customerReference: body.customerReference,
      amount,
    };
    const previous = await this.processing.findExisting(command);
    if (previous) return this.present(previous);

    const quote = await this.inquiry.inquire(body.billerCode, body.customerReference, amount, undefined, body.serviceId);
    if (!quote.amount.eq(amount)) throw new ConflictException('Bill amount changed; run a new inquiry');
    if (actor.type === 'agent') {
      await this.confirmations.consume({
        confirmationId: body.confirmationId!,
        code: body.confirmationCode!,
        agentAccountId: actor.id,
        customerAccountId: accountId,
        serviceId: body.serviceId?.toLowerCase(),
        billerCode: body.billerCode,
        customerReference: body.customerReference,
        amount,
        idempotencyKey: body.idempotencyKey,
      });
    }
    const payment = await this.processing.pay(command);
    return this.present(payment);
  }

  @Get(':reference/history')
  @Roles('customer', 'support', 'admin')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Read a payment and its full state-transition history' })
  async history(@Param('reference') reference: string, @CurrentActor() actor: Actor) {
    const payment = await this.query.findByReference(reference);
    if (!payment) throw new ConflictException('Payment not found');
    this.assertCanRead(payment.accountId, actor);
    return {
      payment: this.present(payment),
      history: await this.query.findHistory(reference),
      ledgerEntries: (await this.query.findLedgerEntries(reference)).map(entry => ({
        walletId: entry.walletId,
        bucket: entry.bucket,
        entryType: entry.entryType,
        amount: entry.amount.toFixed(2),
        createdAt: entry.createdAt,
        reason: entry.reason,
      })),
    };
  }

  @Get(':reference')
  @Roles('customer', 'support', 'admin')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Find a payment by reference' })
  async find(@Param('reference') reference: string, @CurrentActor() actor: Actor) {
    const payment = await this.query.findByReference(reference);
    if (!payment) throw new ConflictException('Payment not found');
    this.assertCanRead(payment.accountId, actor);
    return this.present(payment);
  }

  @Post(':reference/refunds')
  @Roles('customer')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Request support approval for a refund of a completed payment' })
  requestRefund(
    @Param('reference') reference: string,
    @CurrentActor() actor: Actor,
    @Body() body: RefundReasonDto,
  ) {
    return this.refunds.request(reference, actor.id, body.reason);
  }

  @Post(':reference/refunds/approve')
  @Roles('support')
  @ApiHeader({ name: 'x-actor-id', required: true })
  @ApiOperation({ summary: 'Approve a completed-payment refund request' })
  approveRefund(
    @Param('reference') reference: string,
    @CurrentActor() actor: Actor,
    @Body() body: RefundReasonDto,
  ) {
    return this.refunds.approve(reference, actor.id, body.reason);
  }

  private assertCanRead(accountId: string, actor: Actor) {
    if (actor.type === 'customer' && actor.id !== accountId) throw new ForbiddenException();
  }

  private present(payment: Awaited<ReturnType<PaymentProcessing['pay']>>) {
    return {
      reference: payment.reference,
      state: payment.state,
      amount: payment.amount.toFixed(2),
      fee: payment.fee.toFixed(2),
      total: payment.total.toFixed(2),
      reason: payment.reason,
      createdAt: payment.createdAt,
    };
  }
}
