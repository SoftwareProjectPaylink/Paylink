import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { TransactionService } from '../../../common/db/transaction.service';
import { Queryable } from '../../../common/db/queryable';
import { CreatePayment, PaymentRecord } from '../domain/payment.types';
import { PaymentEvent, PaymentState, transitionPayment } from '../domain/payment-state';
import { PaymentHistoryPort } from '../../fraud-checks/domain/ports/fraud-dependencies.port';
import { DailyPaymentLimitExceeded, PaymentStorePort, PaymentTransitionRecord } from '../domain/ports/payment-store.port';
import {
  UnknownPaymentRetryClaim,
  UnknownPaymentRetryQueuePort,
} from '../domain/ports/unknown-payment-retry.port';
import Decimal from 'decimal.js';
import { UnknownPaymentSummary } from '../domain/ports/payment-store.port';
import { PaymentLedgerRecord } from '../domain/ports/payment-store.port';

interface PaymentRow {
  reference: string;
  account_id: string;
  wallet_id: string;
  agent_wallet_id: string | null;
  idempotency_key: string;
  biller_code: string;
  service_id: string | null;
  customer_reference: string;
  amount: string;
  fee: string;
  total: string;
  state: PaymentState;
  reason: string | null;
  created_at: Date;
}

interface TransitionRow {
  from_state: PaymentState | null;
  to_state: PaymentState;
  event: string;
  reason: string | null;
  occurred_at: Date;
}

interface UnknownPaymentRetryRow extends PaymentRow {
  unknown_since: Date;
  unknown_retry_count: number;
  unknown_retry_lease_until: Date;
}

function mapPayment(row: PaymentRow): PaymentRecord {
  return {
    reference: row.reference,
    accountId: row.account_id,
    walletId: row.wallet_id,
    agentWalletId: row.agent_wallet_id ?? undefined,
    idempotencyKey: row.idempotency_key,
    billerCode: row.biller_code,
    serviceId: row.service_id ?? undefined,
    customerReference: row.customer_reference,
    amount: new Decimal(row.amount),
    fee: new Decimal(row.fee),
    total: new Decimal(row.total),
    state: row.state,
    reason: row.reason ?? undefined,
    createdAt: row.created_at,
  };
}

@Injectable()
export class PostgresPaymentStore implements PaymentStorePort, PaymentHistoryPort, UnknownPaymentRetryQueuePort {
  private coordination?: Pool;

  async onModuleDestroy() {
    await this.coordination?.end();
  }

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
  ) {}

  async withIdempotencyLock<T>(
    accountId: string,
    _key: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    // Serialize reservations across request keys on every application instance.
    // Coordination has its own bounded pool so holding a lock cannot starve wallet writes.
    const lockKey = 'paylink/account/' + accountId.toLowerCase();
    const client = await this.acquireIdempotencyLock(lockKey);
    try {
      const result = await operation();
      await this.releaseIdempotencyLock(client, lockKey);
      client.release();
      return result;
    } catch (error) {
      try {
        await this.releaseIdempotencyLock(client, lockKey);
      } catch (unlockError) {
        client.release(true);
        throw new AggregateError(
          [error, unlockError],
          'Payment operation and idempotency lock release both failed',
        );
      }
      client.release();
      throw error;
    }
  }

  private async releaseIdempotencyLock(client: PoolClient, lockKey: string): Promise<void> {
    const { rows } = await client.query<{ unlocked: boolean }>(
      'SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked',
      [lockKey],
    );
    if (rows[0]?.unlocked !== true) throw new Error('Payment idempotency lock was not held');
  }

  private async acquireIdempotencyLock(lockKey: string): Promise<PoolClient> {
    if (!this.coordination) {
      this.coordination = new Pool({ ...this.pool.options, password: this.pool.options.password,
        max: Math.min(this.pool.options.max ?? 10, 10), connectionTimeoutMillis: 5000, allowExitOnIdle: true });
      this.coordination.on('error', error => console.error('Payment coordination connection failed', error.message));
    }
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const client = await this.coordination.connect();
      try {
        const { rows } = await client.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired',
          [lockKey],
        );
        if (rows[0]?.acquired === true) return client;
        client.release();
      } catch (error) {
        client.release(error instanceof Error ? error : true);
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new ConflictException('Another payment is in progress. Retry with the same key.');
  }

  async listInterrupted(limit: number): Promise<PaymentRecord[]> {
    const { rows } = await this.pool.query<PaymentRow>(`
      SELECT * FROM payments WHERE state IN ('Initiated','FundsHeld','SentToBiller')
        AND updated_at < clock_timestamp() - interval '1 minute'
      ORDER BY updated_at,reference LIMIT $1`, [limit]);
    return rows.map(mapPayment);
  }

  async findByIdempotencyKey(accountId: string, key: string): Promise<PaymentRecord | undefined> {
    const { rows } = await this.pool.query<PaymentRow>(
      'SELECT * FROM payments WHERE account_id=$1 AND idempotency_key=$2',
      [accountId, key],
    );
    return rows[0] ? mapPayment(rows[0]) : undefined;
  }

  async createOrGet(input: CreatePayment): Promise<{ payment: PaymentRecord; created: boolean }> {
    return this.transactions.withTransaction(async db => {
      const { rows } = await db.query(`
        INSERT INTO payments
          (idempotency_key,reference,account_id,wallet_id,agent_wallet_id,biller_code,
           customer_reference,amount,fee,total,state,service_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Initiated',$11)
        ON CONFLICT (account_id,idempotency_key) DO NOTHING
        RETURNING *`, [
        input.idempotencyKey, input.reference, input.accountId, input.walletId,
        input.agentWalletId ?? null, input.billerCode, input.customerReference,
        input.amount.toFixed(2), input.fee.toFixed(2), input.total.toFixed(2), input.serviceId ?? null,
      ]);
      if (rows[0]) {
        await db.query(`INSERT INTO payment_transitions
          (payment_reference,from_state,to_state,event) VALUES ($1,NULL,'Initiated','created')`,
        [input.reference]);
        return { payment: mapPayment(rows[0] as PaymentRow), created: true };
      }

      const existing = await this.byIdempotency(db, input.accountId, input.idempotencyKey);
      if (!existing) throw new Error('Idempotent payment insert conflicted without an existing row');
      return { payment: existing, created: false };
    });
  }

  async findByReference(reference: string, transaction?: Queryable): Promise<PaymentRecord | undefined> {
    return this.byReference(transaction ?? this.pool, reference, Boolean(transaction));
  }

  async listUnknownPayments(scope?: { billerCode: string; date: string }): Promise<UnknownPaymentSummary[]> {
    const { rows } = await this.pool.query<{ reference: string; total: string }>(
      `SELECT reference, total
       FROM payments
       WHERE state='Unknown' AND ($1::text IS NULL OR
         (biller_code=$1 AND (created_at AT TIME ZONE 'Africa/Cairo')::date=$2::date))
       ORDER BY created_at ASC, reference ASC`, [scope?.billerCode ?? null, scope?.date ?? null],
    );
    return rows.map(row => ({
      reference: row.reference,
      amount: new Decimal(row.total),
    }));
  }

  async findTransitionsByReference(reference: string): Promise<PaymentTransitionRecord[]> {
    const { rows } = await this.pool.query<TransitionRow>(`
      SELECT from_state,to_state,event,reason,occurred_at
      FROM payment_transitions WHERE payment_reference=$1
      ORDER BY occurred_at,id`, [reference]);
    return rows.map(row => ({
      fromState: row.from_state ?? undefined,
      toState: row.to_state,
      event: row.event,
      reason: row.reason ?? undefined,
      occurredAt: row.occurred_at,
    }));
  }

  async findLedgerEntries(reference: string): Promise<PaymentLedgerRecord[]> {
    const { rows } = await this.pool.query<{
      wallet_id: string; bucket: 'AVAILABLE' | 'HELD'; entry_type: string;
      amount: string; created_at: Date; reason: string;
    }>(`
      SELECT wallet_id,bucket,entry_type,amount,created_at,reason
      FROM ledger_entries WHERE payment_ref=$1
      ORDER BY created_at,id`, [reference]);
    return rows.map(row => ({
      walletId: row.wallet_id,
      bucket: row.bucket,
      entryType: row.entry_type,
      amount: new Decimal(row.amount),
      createdAt: row.created_at,
      reason: row.reason,
    }));
  }

  async claimDue(at: Date, leaseUntil: Date, limit: number): Promise<UnknownPaymentRetryClaim[]> {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Retry claim limit must be positive');
    return this.transactions.withTransaction(async db => {
      const { rows } = await db.query(`
        WITH due AS (
          SELECT reference FROM payments
          WHERE state='Unknown'
            AND unknown_since IS NOT NULL
            AND unknown_retry_at <= $1
            AND (unknown_retry_lease_until IS NULL OR unknown_retry_lease_until <= $1)
          ORDER BY unknown_retry_at,reference
          FOR UPDATE SKIP LOCKED
          LIMIT $3
        )
        UPDATE payments AS payment
        SET unknown_retry_lease_until=$2
        FROM due
        WHERE payment.reference=due.reference
        RETURNING payment.*`, [at, leaseUntil, limit]);
      return rows.map(rawRow => {
        const row = rawRow as UnknownPaymentRetryRow;
        return {
          payment: mapPayment(row),
          unknownSince: row.unknown_since,
          retryCount: row.unknown_retry_count,
          leaseUntil: row.unknown_retry_lease_until,
        };
      });
    });
  }

  async recordUnresolved(
    reference: string,
    expectedRetryCount: number,
    leaseUntil: Date,
    nextRetryAt: Date | null,
  ): Promise<boolean> {
    const result = await this.pool.query(`
      UPDATE payments
      SET unknown_retry_count=unknown_retry_count+1,
          unknown_retry_at=$4,
          unknown_retry_lease_until=NULL
      WHERE reference=$1 AND state='Unknown'
        AND unknown_retry_count=$2 AND unknown_retry_lease_until=$3`,
    [reference, expectedRetryCount, leaseUntil, nextRetryAt]);
    return result.rowCount === 1;
  }

  async dailyTotal(accountId: string, at: Date): Promise<Decimal> {
    const { rows } = await this.pool.query<{ total: string }>(`
      SELECT COALESCE(SUM(total),0)::text AS total
      FROM payments
      WHERE account_id=$1
        AND created_at >= (
          date_trunc('day',$2::timestamptz AT TIME ZONE 'Africa/Cairo')
          AT TIME ZONE 'Africa/Cairo'
        )
        AND created_at <= $2
        AND state IN ('FundsHeld','SentToBiller','Completed','Unknown')`,
    [accountId, at]);
    return new Decimal(rows[0].total);
  }

  async recentAttemptCount(accountId: string, at: Date, windowSeconds: number): Promise<number> {
    const { rows } = await this.pool.query<{ count: number }>(`
      SELECT count(*)::int AS count
      FROM payments
      WHERE account_id=$1 AND created_at >= $2::timestamptz - ($3 * INTERVAL '1 second')
        AND created_at <= $2`,
    [accountId, at, windowSeconds]);
    return rows[0].count;
  }

  async transition(
    reference: string,
    expectedState: PaymentState,
    event: PaymentEvent,
    reason?: string,
    transaction?: Queryable,
    retrySchedule?: { unknownSince: Date; nextRetryAt: Date },
  ): Promise<PaymentRecord> {
    const transition = async (db: Queryable) => {
      const current = await this.byReference(db, reference, true);
      if (!current) throw new ConflictException('Payment not found');
      if (current.state !== expectedState) throw new ConflictException('Payment state changed concurrently');
      const nextState = transitionPayment(current.state, event);
      if (nextState === 'FundsHeld') {
        // GuardedWallet already locked the payer account before creating the hold.
        // Check again here, using the same transaction and the entire business day.
        const limit = await db.query(`
          SELECT ($2::numeric + COALESCE((
            SELECT sum(total) FROM payments WHERE account_id=a.id
              AND state IN ('FundsHeld','SentToBiller','Unknown','Completed')
              AND (created_at AT TIME ZONE 'Africa/Cairo')::date =
                  ($3::timestamptz AT TIME ZONE 'Africa/Cairo')::date
          ),0) <= s.value::numeric) AS allowed
          FROM accounts a JOIN app_settings s ON s.key='daily_limit_' || a.verification_level
          WHERE a.id=$1`, [current.accountId, current.total.toFixed(2), current.createdAt]);
        const result = limit.rows[0] as { allowed?: boolean } | undefined;
        if (result?.allowed !== true) throw new DailyPaymentLimitExceeded();
      }
      if (nextState === 'Unknown' && !retrySchedule) {
        throw new Error('Transitioning a payment to Unknown requires a retry schedule');
      }
      const unknownSince = nextState === 'Unknown' ? retrySchedule?.unknownSince : null;
      const retryAt = nextState === 'Unknown' ? retrySchedule?.nextRetryAt : null;
      const { rows } = await db.query(`
        UPDATE payments SET state=$2,reason=$3,updated_at=clock_timestamp(),
          unknown_since=$5,unknown_retry_count=0,unknown_retry_at=$6,
          unknown_retry_lease_until=NULL
        WHERE reference=$1 AND state=$4 RETURNING *`,
      [reference, nextState, reason ?? null, current.state, unknownSince, retryAt]);
      if (!rows[0]) throw new ConflictException('Payment state changed concurrently');
      await db.query(`INSERT INTO payment_transitions
        (payment_reference,from_state,to_state,event,reason) VALUES ($1,$2,$3,$4,$5)`,
      [reference, current.state, nextState, event, reason ?? null]);
      return mapPayment(rows[0] as PaymentRow);
    };
    return transaction ? transition(transaction) : this.transactions.withTransaction(transition);
  }

  private async byReference(db: Queryable, reference: string, lock = false): Promise<PaymentRecord | undefined> {
    const { rows } = await db.query(
      'SELECT * FROM payments WHERE reference=$1' + (lock ? ' FOR UPDATE' : ''),
      [reference],
    );
    return rows[0] ? mapPayment(rows[0] as PaymentRow) : undefined;
  }

  private async byIdempotency(db: Queryable, accountId: string, key: string): Promise<PaymentRecord | undefined> {
    const { rows } = await db.query(
      'SELECT * FROM payments WHERE account_id=$1 AND idempotency_key=$2',
      [accountId, key],
    );
    return rows[0] ? mapPayment(rows[0] as PaymentRow) : undefined;
  }
}
