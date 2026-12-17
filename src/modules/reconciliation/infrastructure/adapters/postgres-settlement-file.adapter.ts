import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { SettlementFilePort, SettlementFileRecord } from '../../domain/settlement-file.port';

@Injectable()
export class PostgresSettlementFileAdapter implements SettlementFilePort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async save(record: SettlementFileRecord, csvContent: string): Promise<SettlementFileRecord> {
    const biller = await this.pool.query('SELECT id FROM billers WHERE code=$1', [record.billerCode]);
    if (!biller.rowCount) throw new BadRequestException('Unknown settlement biller');
    await this.pool.query(
      `INSERT INTO settlement_files (id,biller_id,file_name,settlement_date,status,received_at,csv_content,complete)
       VALUES ($1,$2,$3,$4,'RECEIVED',clock_timestamp(),$5,$6)
       ON CONFLICT DO NOTHING`,
      [record.id, biller.rows[0].id, record.fileName, record.settlementDate, csvContent, record.complete],
    );
    const saved = await this.find(record.fileName);
    if (!saved || saved.billerCode !== record.billerCode || saved.settlementDate !== record.settlementDate ||
        saved.csvContent !== csvContent || saved.complete !== record.complete) {
      throw new ConflictException('Conflicting settlement submission');
    }
    return saved;
  }

  async find(fileName: string): Promise<SettlementFileRecord | undefined> {
    const { rows } = await this.pool.query(
      `SELECT f.id, f.file_name AS "fileName", to_char(f.settlement_date,'YYYY-MM-DD') AS "settlementDate",
              f.status, b.code AS "billerCode", f.complete, f.csv_content AS "csvContent",
              f.reconciliation_plan AS plan
       FROM settlement_files f JOIN billers b ON b.id=f.biller_id
       WHERE f.file_name=$1`,
      [fileName],
    );
    return rows[0];
  }
}
