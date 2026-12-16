import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';

export interface PaymentEventBrokerClient {
  subscribe(routingKey: string, handler: (event: PaymentDomainEvent) => Promise<void>): Promise<void>;
  deadLetter(routingKey: string, event: PaymentDomainEvent): Promise<void>;
}

export class BrokerPaymentEventConsumer {
  private readonly processed = new Set<string>();

  constructor(
    private readonly broker: PaymentEventBrokerClient,
    private readonly handleEvent: (event: PaymentDomainEvent) => Promise<void>,
  ) {}

  async consume(event: PaymentDomainEvent): Promise<void> {
    const key = `${event.type}:${event.payment.reference}:${event.occurredAt.toISOString()}`;
    if (this.processed.has(key)) return;
    this.processed.add(key);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await this.handleEvent(event);
        return;
      } catch {
        if (attempt === 3) {
          await this.broker.deadLetter(event.type, event);
          return;
        }
      }
    }
  }
}
