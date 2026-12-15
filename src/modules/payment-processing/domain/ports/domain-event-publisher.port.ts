import { PaymentDomainEvent } from '../payment.types';

export const DOMAIN_EVENT_PUBLISHER = Symbol('DOMAIN_EVENT_PUBLISHER');

export interface DomainEventPublisher {
  publish(event: PaymentDomainEvent): Promise<void>;
}
