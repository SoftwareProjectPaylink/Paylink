import { Module } from '@nestjs/common';
import { AuditModule } from './common/audit/audit.module';
import { DbModule } from './common/db/db.module';
import { HealthController } from './health.controller';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [HealthController],
})
export class AppModule {}