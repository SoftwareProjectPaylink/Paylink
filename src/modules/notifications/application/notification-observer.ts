import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  AgentConfirmationNotificationPort,
} from '../../payment-processing/domain/ports/agent-payment-confirmation.port';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import {
  EMAIL_PROVIDER_PORT,
  PUSH_PROVIDER_PORT,
  SMS_PROVIDER_PORT,
  EmailPort,
  PushPort,
  SmsProviderPort,
} from '../domain/ports/notification-provider.port';
import {
  NOTIFICATION_REPOSITORY_PORT,
  NotificationChannel,
  NotificationRepository,
} from '../domain/ports/notification-repository.port';
import { agentConfirmationTemplate, paymentTemplate } from './notification-templates';

export class NotificationDeliveryExhausted extends Error {}

@Injectable()
export class NotificationObserver implements AgentConfirmationNotificationPort {
  constructor(
    @Inject(NOTIFICATION_REPOSITORY_PORT) private readonly repository: NotificationRepository,
    @Inject(SMS_PROVIDER_PORT) private readonly sms: SmsProviderPort,
    @Inject(EMAIL_PROVIDER_PORT) private readonly email: EmailPort,
    @Inject(PUSH_PROVIDER_PORT) private readonly push: PushPort,
  ) {}

  async handle(event: PaymentDomainEvent): Promise<void> {
    const state = {
      PaymentCompleted: 'Completed', PaymentFailed: 'Failed', PaymentRejected: 'Rejected',
      PaymentPending: 'Pending', PaymentRefunded: 'Refunded',
    } as const;
    const payment = event.payment;
    const channels: NotificationChannel[] =
      event.type === 'PaymentRejected' ? ['SMS']
      : event.type === 'PaymentPending' ? ['PUSH']
      : ['SMS', 'PUSH'];
    const message = paymentTemplate(state[event.type], payment.reference, 'ar', {
      amount: (event.type === 'PaymentRefunded' ? payment.total : payment.amount).toFixed(2),
      biller: payment.billerCode,
      reason: payment.reason,
    });
    const outcomes = await Promise.allSettled(channels.map(channel => {
      const id = createHash('sha256').update(JSON.stringify([event.type, payment.reference, channel]))
        .digest('hex').slice(0, 32);
      return this.deliver(channel, payment.accountId, message, id, payment.reference);
    }));
    const failures = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
    const failure = failures.find(result => !(result.reason instanceof NotificationDeliveryExhausted)) ?? failures[0];
    if (failure) throw failure.reason;
  }

  async sendAgentPaymentCode(
    customerAccountId: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    const message = agentConfirmationTemplate(code, expiresAt);
    await this.deliver(
      'SMS',
      customerAccountId,
      message,
      randomUUID(),
      undefined,
      'Agent confirmation code notification (code redacted)',
    );
  }

  private async deliver(
    channel: NotificationChannel,
    recipient: string,
    message: string,
    id: string,
    paymentReference: string | undefined,
    storedMessage = message,
  ): Promise<void> {
    const record = await this.repository.create({
      id,
      paymentReference,
      userId: recipient,
      channel,
      status: 'PENDING',
      retryCount: 0,
      message: storedMessage,
    });

    if (record.status === 'SENT') return;
    for (let attempt = (record.retryCount ?? 0) + 1; attempt <= 4; attempt += 1) {
      try {
        if (channel === 'SMS') await this.sms.sendSms(recipient, message);
        else if (channel === 'PUSH') await this.push.sendPush(recipient, message);
        else await this.email.sendEmail(recipient, message);

      } catch {
        await this.repository.markFailed(record.id, attempt);
        continue;
      }
      await this.repository.markSent(record.id);
      return;
    }
    throw new NotificationDeliveryExhausted('Notification delivery attempts exhausted');
  }
}
