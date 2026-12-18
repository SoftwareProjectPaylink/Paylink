import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import {
  PlannedLine, ReconciliationRecord, ReconciliationRepository,
} from '../../domain/reconciliation-repository.port';

@Injectable()
export class PostgresReconciliationRepository implements ReconciliationRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async savePlan(fileId: string, lines: PlannedLine[]): Promise<PlannedLine[]> {
    const { rows } = await this.pool.query(
      `UPDATE settlement_files SET reconciliation_plan=COALESCE(reconciliation_plan, $2::jsonb)
       WHERE id=$1 RETURNING reconciliation_plan`, [fileId, JSON.stringify(lines)],
    );
    return rows[0].reconciliation_plan;
  }

  async finish(fileId: string, lines: PlannedLine[]): Promise<void> {
    // A concurrent replay can publish only one complete report. An insert failure rolls the status back.
    await this.pool.query(
      `WITH processed AS (
         UPDATE settlement_files SET status='PROCESSED' WHERE id=$1 AND status='RECEIVED' RETURNING id
       )
       INSERT INTO reconciliation_records (id, settlement_file_id, payment_reference, reported_reference,
         biller_reference, amount, biller_status, result, notes, row_number)
       SELECT gen_random_uuid(), processed.id,
         CASE WHEN (entry->>'linkedPayment')::boolean THEN entry->>'paylinkReference' END,
         entry->>'paylinkReference', entry->>'billerReference', (entry->>'amount')::numeric,
         entry->>'billerStatus', entry->>'result', entry->>'notes', ordinal
       FROM processed CROSS JOIN jsonb_array_elements($2::jsonb) WITH ORDINALITY AS lines(entry, ordinal)`,
      [fileId, JSON.stringify(lines)],
    );
  }

  async findByFileName(fileName: string): Promise<ReconciliationRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.settlement_file_id AS "settlementFileId",
              COALESCE(r.reported_reference, r.payment_reference) AS "paylinkReference",
              COALESCE(r.biller_reference,'') AS "billerReference", COALESCE(r.amount::text,'') AS amount,
              COALESCE(r.biller_status,'') AS "billerStatus", r.result, r.notes, r.created_at AS "createdAt"
       FROM reconciliation_records r JOIN settlement_files f ON f.id=r.settlement_file_id
       WHERE f.file_name=$1 ORDER BY r.row_number NULLS LAST, r.created_at, r.id`, [fileName],
    );
    return rows;
  }
}
