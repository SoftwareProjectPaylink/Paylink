import { Module } from '@nestjs/common';
import { AuditModule } from './common/audit/audit.module';
import { DbModule } from './common/db/db.module';
import { HealthController } from './health.controller';
import { AccountsModule } from './modules/accounts-wallet/accounts.module';
import { FeesModule } from './modules/fees-commissions/fees.module';

@Module({
  imports: [DbModule, AuditModule, AccountsModule, FeesModule],
  controllers: [HealthController],
})
export class AppModule {}
