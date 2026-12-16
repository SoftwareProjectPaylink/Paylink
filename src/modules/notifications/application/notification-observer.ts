import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AGENT_CONFIRMATION_NOTIFICATION_PORT,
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

@Injectable()
export class NotificationObserver implements AgentConfirmationNotificationPort {
  constructor(
    @Inject(NOTIFICATION_REPOSITORY_PORT) private readonly repository: NotificationRepository,
    @Inject(SMS_PROVIDER_PORT) private readonly sms: SmsProviderPort,
    @Inject(EMAIL_PROVIDER_PORT) private readonly email: EmailPort,
    @Inject(PUSH_PROVIDER_PORT) private readonly push: PushPort,
  ) {}

  async handle(event: PaymentDomainEvent): Promise<void> {
    try {
      if (event.type === 'PaymentCompleted') {
        await this.notifyPair(event, 'Completed');
      } else if (event.type === 'PaymentFailed') {
        await this.notifyPair(event, 'Failed');
      } else if (event.type === 'PaymentRejected') {
        await this.notifyPush(event, 'Rejected');
      } else if (event.type === 'PaymentPending') {
        await this.notifyPush(event, 'Pending');
      } else if (event.type === 'PaymentRefunded') {
        await this.notifyPush(event, 'Refunded');
      }
    } catch {
      // Notification failures must never fail payment processing.
    }
  }

  async sendAgentPaymentCode(
    customerAccountId: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    const message = agentConfirmationTemplate(code, expiresAt);
    await this.deliver('SMS', customerAccountId, message, undefined);
  }

  private async notifyPair(
    event: PaymentDomainEvent,
    state: 'Completed' | 'Failed',
  ): Promise<void> {
    const message = paymentTemplate(state, event.payment.reference);
    await this.deliver('SMS', event.payment.accountId, message, event.payment.reference);
    await this.deliver('PUSH', event.payment.accountId, message, event.payment.reference);
  }

  private async notifyPush(
    event: PaymentDomainEvent,
    state: 'Rejected' | 'Pending' | 'Refunded',
  ): Promise<void> {
    const message = paymentTemplate(state, event.payment.reference);
    await this.deliver('PUSH', event.payment.accountId, message, event.payment.reference);
  }

  private async deliver(
    channel: NotificationChannel,
    recipient: string,
    message: string,
    paymentReference: string | undefined,
  ): Promise<void> {
    const record = await this.repository.create({
      id: randomUUID(),
      paymentReference,
      userId: recipient,
      channel,
      status: 'PENDING',
      retryCount: 0,
      message,
    });

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        if (channel === 'SMS') await this.sms.sendSms(recipient, message);
        else if (channel === 'PUSH') await this.push.sendPush(recipient, message);
        else await this.email.sendEmail(recipient, message);
        await this.repository.markSent(record.id);
        return;
      } catch {
        await this.repository.markFailed(record.id, attempt);
      }
    }
  }
}
