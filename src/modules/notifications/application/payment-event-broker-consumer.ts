import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';

export interface PaymentEventBrokerClient {
  subscribe(routingKey: string, handler: (event: PaymentDomainEvent) => Promise<void>): Promise<void>;
  deadLetter(routingKey: string, event: PaymentDomainEvent): Promise<void>;
}

export class BrokerPaymentEventConsumer {
  private readonly processed = new Set<string>();
  private readonly active = new Map<string, Promise<void>>();

  constructor(
    private readonly broker: PaymentEventBrokerClient,
    private readonly handleEvent: (event: PaymentDomainEvent) => Promise<void>,
  ) {}

  async consume(event: PaymentDomainEvent): Promise<void> {
    const key = `${event.type}:${event.payment.reference}:${event.occurredAt.toISOString()}`;
    if (this.processed.has(key)) return;
    const existing = this.active.get(key);
    if (existing) return existing;
    const work = this.deliver(event);
    this.active.set(key, work);
    try {
      await work;
      this.processed.add(key);
      if (this.processed.size > 1000) this.processed.delete(this.processed.values().next().value!);
    } finally {
      this.active.delete(key);
    }
  }

  private async deliver(event: PaymentDomainEvent): Promise<void> {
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
