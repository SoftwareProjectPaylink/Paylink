import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../db/db.tokens';
import { Queryable } from '../db/queryable';
import { AuditEntry, AuditPort } from './audit.port';

const REQUIRED_TEXT_FIELDS = [
  'actor',
  'action',
  'entityType',
  'entityId',
  'reason',
] as const;

const INSERT_SQL = `
  INSERT INTO audit_log (actor, action, entity_type, entity_id, reason, metadata, occurred_at)
  VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`;

@Injectable()
export class PostgresAuditAdapter implements AuditPort {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async record(entry: AuditEntry, client?: Queryable): Promise<void> {
    for (const field of REQUIRED_TEXT_FIELDS) {
      if (!entry[field] || entry[field].trim() === '') {
        throw new Error(`Audit entry field "${field}" is required`);
      }
    }
    const db: Queryable = client ?? this.pool;
    await db.query(INSERT_SQL, [
      entry.actor,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.reason,
      JSON.stringify(entry.metadata ?? {}),
      entry.occurredAt ?? new Date(),
    ]);
  }
}