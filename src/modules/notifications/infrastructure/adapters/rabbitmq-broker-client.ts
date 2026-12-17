import { deserializePaymentEvent } from './payment-event-wire';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import amqp, { ConfirmChannel, ChannelModel } from 'amqplib';
import { PaymentDomainEvent } from '../../../payment-processing/domain/payment.types';
import { PaymentEventBrokerClient } from '../../application/payment-event-broker-consumer';

@Injectable()
export class RabbitMqBrokerClient implements PaymentEventBrokerClient, OnModuleDestroy {
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;

  async publish(routingKey: string, event: PaymentDomainEvent): Promise<void> {
    const channel = await this.getChannel();
    await channel.assertExchange('paylink.payment.events', 'topic', { durable: true });
    channel.publish(
      'paylink.payment.events',
      routingKey,
      Buffer.from(JSON.stringify(event)),
      { persistent: true, contentType: 'application/json', messageId: this.eventId(event) },
    );
    await channel.waitForConfirms();
  }

  async subscribe(
    routingKey: string,
    handler: (event: PaymentDomainEvent) => Promise<void>,
  ): Promise<void> {
    const channel = await this.getChannel();
    await channel.assertExchange('paylink.payment.events', 'topic', { durable: true });
    await channel.assertExchange('paylink.payment.dlx', 'topic', { durable: true });
    await channel.assertQueue('paylink.payment.dlq', { durable: true });
    await channel.bindQueue('paylink.payment.dlq', 'paylink.payment.dlx', '#');
    await channel.assertQueue(`notifications.${routingKey}`, {
      durable: true,
      deadLetterExchange: 'paylink.payment.dlx',
      deadLetterRoutingKey: routingKey,
    });
    await channel.bindQueue(`notifications.${routingKey}`, 'paylink.payment.events', routingKey);
    await channel.consume(`notifications.${routingKey}`, async (message) => {
      if (!message) return;
      try {
        const event = deserializePaymentEvent(JSON.parse(message.content.toString()));
        if (event.type !== routingKey) throw new Error('Payment event routing key mismatch');
        await handler(event);
        channel.ack(message);
      } catch {
        channel.nack(message, false, false);
      }
    });
  }

  async deadLetter(routingKey: string, event: PaymentDomainEvent): Promise<void> {
    const channel = await this.getChannel();
    await channel.assertExchange('paylink.payment.dlx', 'topic', { durable: true });
    await channel.assertQueue('paylink.payment.dlq', { durable: true });
    await channel.bindQueue('paylink.payment.dlq', 'paylink.payment.dlx', '#');
    channel.publish(
      'paylink.payment.dlx',
      routingKey,
      Buffer.from(JSON.stringify(event)),
      { persistent: true, contentType: 'application/json', messageId: this.eventId(event) },
    );
    await channel.waitForConfirms();
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  private async getChannel(): Promise<ConfirmChannel> {
    if (this.channel) return this.channel;
    if (process.env.PAYLINK_USE_BROKER !== 'true') {
      throw new Error('RabbitMQ broker is disabled');
    }
    const url = process.env.RABBITMQ_URL ?? 'amqp://guest:guest@rabbitmq:5672';
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      try {
        this.connection = await amqp.connect(url);
        break;
      } catch (error) {
        if (attempt === 30) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    if (!this.connection) throw new Error('RabbitMQ connection unavailable');
    this.channel = await this.connection.createConfirmChannel();
    await this.channel.prefetch(10);
    return this.channel;
  }

  private eventId(event: PaymentDomainEvent): string {
    return `${event.type}:${event.payment.reference}:${event.occurredAt.toISOString()}`;
  }
}
