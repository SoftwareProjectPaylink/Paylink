import { Module } from '@nestjs/common';
import { BillerIntegrationModule } from './biller-integration/biller-integration.module';
import { AuditModule } from './common/audit/audit.module';
import { DbModule } from './common/db/db.module';
import { HealthController } from './health.controller';
import { AccountsModule } from './modules/accounts-wallet/accounts.module';

@Module({
  imports: [DbModule, AuditModule, AccountsModule, BillerIntegrationModule],
  controllers: [HealthController],
})
export class AppModule {}