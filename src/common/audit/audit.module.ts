import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AUDIT_PORT } from './audit.port';
import { InMemoryAuditAdapter } from './in-memory-audit.adapter';
import { PostgresAuditAdapter } from './postgres-audit.adapter';

@Module({
  imports: [DbModule],
  providers: [
    PostgresAuditAdapter,
    InMemoryAuditAdapter,
    { provide: AUDIT_PORT, useExisting: PostgresAuditAdapter },
  ],
  exports: [AUDIT_PORT, PostgresAuditAdapter, InMemoryAuditAdapter],
})
export class AuditModule {}
