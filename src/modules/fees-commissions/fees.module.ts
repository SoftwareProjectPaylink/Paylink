import { Module } from '@nestjs/common';
import { DbModule } from '../../common/db/db.module';
import { FeeCalculator } from './application/fee-calculator';
import { FeeStrategyFactory } from './domain/fee-strategy.factory';
import { FEE_CALCULATOR_PORT } from './domain/ports/fee-calculator.port';

@Module({
  imports: [DbModule],
  providers: [FeeStrategyFactory, { provide: FEE_CALCULATOR_PORT, useClass: FeeCalculator }],
  exports: [FEE_CALCULATOR_PORT],
})
export class FeesModule {}
