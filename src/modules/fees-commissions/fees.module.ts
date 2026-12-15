import { Module } from '@nestjs/common';
import { DbModule } from '../../common/db/db.module';
import { FeeCalculator } from './application/fee-calculator';
import { FeeStrategyFactory } from './domain/fee-strategy.factory';
import { FEE_CALCULATOR_PORT } from './domain/ports/fee-calculator.port';
import { AuditModule } from '../../common/audit/audit.module';
import { ActorGuard } from '../../common/auth/actor.guard';
import { AdminConfiguration } from './application/admin-configuration';
import { AdminController } from './api/admin.controller';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [AdminController],
  providers: [ActorGuard, AdminConfiguration, FeeStrategyFactory, { provide: FEE_CALCULATOR_PORT, useClass: FeeCalculator }],
  exports: [FEE_CALCULATOR_PORT],
})
export class FeesModule {}
