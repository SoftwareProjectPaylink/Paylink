import { Injectable } from '@nestjs/common';
import { AuditEntry, AuditPort } from './audit.port';

const REQUIRED_TEXT_FIELDS = [
  'actor',
  'action',
  'entityType',
  'entityId',
  'reason',
] as const;

/** For unit tests of other modules. Inspect `entries` after the code under test runs. */
@Injectable()
export class InMemoryAuditAdapter implements AuditPort {
  private recorded: Required<AuditEntry>[] = [];

  get entries(): readonly Required<AuditEntry>[] {
    return [...this.recorded];
  }

  async record(entry: AuditEntry): Promise<void> {
    for (const field of REQUIRED_TEXT_FIELDS) {
      if (!entry[field] || entry[field].trim() === '') {
        throw new Error(`Audit entry field "${field}" is required`);
      }
    }
    this.recorded.push({
      ...entry,
      metadata: entry.metadata ?? {},
      occurredAt: entry.occurredAt ?? new Date(),
    });
  }

  clear(): void {
    this.recorded = [];
  }
}