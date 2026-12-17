import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { Queryable } from '../../../common/db/queryable';
import { PaymentDomainEvent } from '../../payment-processing/domain/payment.types';
import { DomainEventPublisher } from '../../payment-processing/domain/ports/domain-event-publisher.port';
import { deserializePaymentEvent } from '../infrastructure/adapters/payment-event-wire';
import { BrokerDomainEventPublisher } from './broker-domain-event-publisher';
import { ObservingDomainEventPublisher } from './observing-domain-event-publisher';

@Injectable()
export class PaymentEventOutbox implements DomainEventPublisher, OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly logger = new Logger(PaymentEventOutbox.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly broker: BrokerDomainEventPublisher,
    private readonly local: ObservingDomainEventPublisher,
  ) {}

  async publish(event: PaymentDomainEvent, transaction: Queryable): Promise<void> {
    await transaction.query(
      `INSERT INTO payment_event_outbox(payment_reference,event_type,payload)
       VALUES ($1,$2,$3) ON CONFLICT (payment_reference,event_type) DO NOTHING`,
      [event.payment.reference, event.type, JSON.stringify(event)],
    );
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (!this.running) {
        this.running = this.drain()
          .catch(() => this.logger.error('Payment event outbox dispatch failed'))
          .finally(() => { this.running = undefined; });
      }
    }, 500);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async drain(): Promise<void> {
    for (let count = 0; count < 100; count++) {
      const token = randomUUID();
      const { rows } = await this.pool.query<{ id: string; payload: unknown }>(
        `WITH next AS (
           SELECT p.id FROM payment_event_outbox p
           WHERE published_at IS NULL AND available_at <= clock_timestamp()
             AND NOT EXISTS (
               SELECT 1 FROM payment_event_outbox earlier WHERE earlier.payment_reference=p.payment_reference
                 AND earlier.id<p.id AND earlier.published_at IS NULL)
           ORDER BY p.id LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE payment_event_outbox o SET claim_token=$1, available_at=clock_timestamp()+interval '60 seconds'
         FROM next WHERE o.id=next.id RETURNING o.id,o.payload`, [token],
      );
      if (!rows.length) return;
      const { id, payload } = rows[0];
      const event = deserializePaymentEvent(payload);
      const destination = process.env.PAYLINK_USE_BROKER === 'true' ? this.broker : this.local;
      await destination.publish(event);
      await this.pool.query(
        'UPDATE payment_event_outbox SET published_at=clock_timestamp(), claim_token=NULL WHERE id=$1 AND claim_token=$2',
        [id, token],
      );
    }
  }
}
