import type { Queryable } from '../db/queryable';

export interface AuditEntry {
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

export interface AuditPort {
  /**
   * Pass `client` (from withTransaction) to write the audit row in the
   * caller's transaction. Without it the row is written on its own.
   */
  record(entry: AuditEntry, client?: Queryable): Promise<void>;
}

export const AUDIT_PORT = Symbol('AUDIT_PORT');