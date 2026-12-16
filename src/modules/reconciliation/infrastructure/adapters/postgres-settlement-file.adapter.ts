import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../../common/db/db.tokens';
import { SettlementFilePort, SettlementFileRecord } from '../../domain/settlement-file.port';

@Injectable()
export class PostgresSettlementFileAdapter implements SettlementFilePort {
  private readonly contents = new Map<string, string>();

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async load(fileName: string): Promise<string | undefined> {
    return this.contents.get(fileName);
  }

  async save(record: SettlementFileRecord, csvContent: string): Promise<SettlementFileRecord> {
    const biller = await this.pool.query('SELECT id FROM billers WHERE code=$1', [record.billerCode]);
    if (!biller.rows[0]) throw new Error(`Biller ${record.billerCode} was not found`);
    const id = record.id || randomUUID();
    const saved = await this.pool.query(
      `INSERT INTO settlement_files (id,biller_id,file_name,settlement_date,status,received_at)
       VALUES ($1,$2,$3,$4,$5,clock_timestamp())
       ON CONFLICT (file_name) DO UPDATE
       SET status='RECEIVED', received_at=clock_timestamp()
       RETURNING id`,
      [id, (biller.rows[0] as { id: string }).id, record.fileName, record.settlementDate, record.status],
    );
    this.contents.set(record.fileName, csvContent);
    return { ...record, id: (saved.rows[0] as { id: string }).id };
  }

  async find(fileName: string): Promise<SettlementFileRecord | undefined> {
    const { rows } = await this.pool.query(
      `SELECT f.id,f.file_name,f.settlement_date,f.status,f.received_at,f.created_at,b.code AS biller_code
       FROM settlement_files f JOIN billers b ON b.id=f.biller_id
       WHERE f.file_name=$1`,
      [fileName],
    );
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: row.id as string,
      billerCode: row.biller_code as string,
      fileName: row.file_name as string,
      settlementDate: (row.settlement_date as Date).toISOString().slice(0, 10),
      status: row.status as SettlementFileRecord['status'],
      receivedAt: (row.received_at as Date | null) ?? undefined,
      createdAt: row.created_at as Date,
    };
  }
}
