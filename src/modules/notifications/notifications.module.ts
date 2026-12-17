import { PaymentEventOutbox } from './application/payment-event-outbox';
import { Module } from '@nestjs/common';
import { AGENT_CONFIRMATION_NOTIFICATION_PORT } from '../payment-processing/domain/ports/agent-payment-confirmation.port';
import { DOMAIN_EVENT_PUBLISHER } from '../payment-processing/domain/ports/domain-event-publisher.port';
import { DbModule } from '../../common/db/db.module';
import { NotificationObserver } from './application/notification-observer';
import { ObservingDomainEventPublisher } from './application/observing-domain-event-publisher';
import {
  EMAIL_PROVIDER_PORT,
  PUSH_PROVIDER_PORT,
  SMS_PROVIDER_PORT,
} from './domain/ports/notification-provider.port';
import {
  NOTIFICATION_REPOSITORY_PORT,
} from './domain/ports/notification-repository.port';
import { MockEmailProvider, MockPushProvider, MockSmsProvider } from './infrastructure/adapters/mock-notification-providers';
import { PostgresNotificationRepository } from './infrastructure/adapters/postgres-notification.repository';
import { BrokerDomainEventPublisher } from './application/broker-domain-event-publisher';
import { NotificationBrokerConsumer } from './application/notification-broker-consumer';
import { RabbitMqBrokerClient } from './infrastructure/adapters/rabbitmq-broker-client';
import { WebhookEmailProvider, WebhookPushProvider, WebhookSmsProvider } from './infrastructure/adapters/webhook-notification-providers';

@Module({
  imports: [DbModule],
  providers: [
    NotificationObserver,
    PaymentEventOutbox,
    PostgresNotificationRepository,
    RabbitMqBrokerClient,
    BrokerDomainEventPublisher,
    NotificationBrokerConsumer,
    {
      provide: SMS_PROVIDER_PORT,
      useFactory: () => process.env.NODE_ENV === 'production'
        ? new WebhookSmsProvider()
        : new MockSmsProvider(),
    },
    {
      provide: EMAIL_PROVIDER_PORT,
      useFactory: () => process.env.NODE_ENV === 'production'
        ? new WebhookEmailProvider()
        : new MockEmailProvider(),
    },
    {
      provide: PUSH_PROVIDER_PORT,
      useFactory: () => process.env.NODE_ENV === 'production'
        ? new WebhookPushProvider()
        : new MockPushProvider(),
    },
    { provide: NOTIFICATION_REPOSITORY_PORT, useExisting: PostgresNotificationRepository },
    { provide: AGENT_CONFIRMATION_NOTIFICATION_PORT, useExisting: NotificationObserver },
    ObservingDomainEventPublisher,
    { provide: DOMAIN_EVENT_PUBLISHER, useExisting: PaymentEventOutbox },
  ],
  exports: [
    NotificationObserver,
    PaymentEventOutbox,
    ObservingDomainEventPublisher,
    BrokerDomainEventPublisher,
    RabbitMqBrokerClient,
    AGENT_CONFIRMATION_NOTIFICATION_PORT,
    DOMAIN_EVENT_PUBLISHER,
  ],
})
export class NotificationsModule {}
