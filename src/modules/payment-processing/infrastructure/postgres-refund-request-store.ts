import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../common/db/db.tokens';
import { Queryable } from '../../../common/db/queryable';
import { TransactionService } from '../../../common/db/transaction.service';
import {
  RefundRequestRecord,
  RefundRequestStorePort,
} from '../domain/ports/refund-request-store.port';

interface RefundRequestRow {
  payment_reference: string;
  requested_by: string;
  request_reason: string;
  status: 'PENDING' | 'APPROVED';
  approved_by: string | null;
  approval_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

function mapRequest(row: RefundRequestRow): RefundRequestRecord {
  return {
    paymentReference: row.payment_reference,
    requestedBy: row.requested_by,
    reason: row.request_reason,
    status: row.status,
    approvedBy: row.approved_by ?? undefined,
    approvalReason: row.approval_reason ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

@Injectable()
export class PostgresRefundRequestStore implements RefundRequestStorePort {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
  ) {}

  async find(paymentReference: string, transaction?: Queryable): Promise<RefundRequestRecord | undefined> {
    const db = transaction ?? this.pool;
    const { rows } = await db.query(
      'SELECT * FROM payment_refund_requests WHERE payment_reference=$1' + (transaction ? ' FOR UPDATE' : ''),
      [paymentReference],
    );
    return rows[0] ? mapRequest(rows[0] as RefundRequestRow) : undefined;
  }

  async create(paymentReference: string, requestedBy: string, reason: string): Promise<RefundRequestRecord> {
    return this.transactions.withTransaction(async db => {
      const { rows } = await db.query(`
        INSERT INTO payment_refund_requests(payment_reference,requested_by,request_reason,status)
        VALUES ($1,$2,$3,'PENDING')
        ON CONFLICT (payment_reference) DO NOTHING
        RETURNING *`, [paymentReference, requestedBy, reason]);
      if (rows[0]) return mapRequest(rows[0] as RefundRequestRow);
      const existing = await this.findUsingClient(db, paymentReference);
      if (!existing) throw new Error('Refund request conflict had no existing request');
      return existing;
    });
  }

  async approve(
    paymentReference: string,
    approvedBy: string,
    reason: string,
    transaction?: Queryable,
  ): Promise<RefundRequestRecord> {
    const approve = async (db: Queryable) => {
      const { rows } = await db.query(`
        SELECT * FROM payment_refund_requests WHERE payment_reference=$1 FOR UPDATE`,
      [paymentReference]);
      const existing = rows[0] ? mapRequest(rows[0] as RefundRequestRow) : undefined;
      if (!existing) throw new ConflictException('Refund request not found');
      if (existing.status === 'APPROVED') return existing;
      const { rows: updated } = await db.query(`
        UPDATE payment_refund_requests
        SET status='APPROVED',approved_by=$2,approval_reason=$3,updated_at=clock_timestamp()
        WHERE payment_reference=$1 AND status='PENDING'
        RETURNING *`, [paymentReference, approvedBy, reason]);
      if (!updated[0]) throw new ConflictException('Refund request changed concurrently');
      return mapRequest(updated[0] as RefundRequestRow);
    };
    return transaction ? approve(transaction) : this.transactions.withTransaction(approve);
  }

  private async findUsingClient(db: Queryable, paymentReference: string) {
    const { rows } = await db.query(
      'SELECT * FROM payment_refund_requests WHERE payment_reference=$1',
      [paymentReference],
    );
    return rows[0] ? mapRequest(rows[0] as RefundRequestRow) : undefined;
  }
}
