import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import {
  ReconciliationRecord,
  ReconciliationRepository,
} from '../../domain/reconciliation-repository.port';

@Injectable()
export class PostgresReconciliationRepository implements ReconciliationRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async saveRecord(record: ReconciliationRecord): Promise<ReconciliationRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO reconciliation_records
       (id, settlement_file_id, payment_reference, result, notes)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, settlement_file_id, payment_reference, result, notes, created_at`,
      [record.id || randomUUID(), record.settlementFileId, record.paylinkReference ?? null,
       record.result, record.notes],
    );
    return this.map(rows[0] as Record<string, unknown>);
  }

  async findByFileName(fileName: string): Promise<ReconciliationRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.settlement_file_id, r.payment_reference, r.result, r.notes, r.created_at,
              '' AS biller_reference, '' AS amount, '' AS biller_status
       FROM reconciliation_records r
       JOIN settlement_files f ON f.id = r.settlement_file_id
       WHERE f.file_name = $1
       ORDER BY r.created_at ASC`,
      [fileName],
    );
    return (rows as Record<string, unknown>[]).map((row) => this.map(row));
  }

  async markProcessed(fileName: string): Promise<void> {
    await this.pool.query(
      `UPDATE settlement_files SET status='PROCESSED', received_at=clock_timestamp()
       WHERE file_name=$1`,
      [fileName],
    );
  }

  private map(row: Record<string, unknown>): ReconciliationRecord {
    return {
      id: row.id as string,
      settlementFileId: row.settlement_file_id as string,
      paylinkReference: (row.payment_reference as string | null) ?? undefined,
      billerReference: (row.biller_reference as string) || '',
      amount: (row.amount as string) || '',
      billerStatus: (row.biller_status as string) || '',
      result: row.result as ReconciliationRecord['result'],
      notes: row.notes as string,
      createdAt: row.created_at as Date,
    };
  }
}
