import { Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { DbModule } from '../../common/db/db.module';
import { DailyLimitsModule } from '../fees-commissions/application/daily-limits';
import { AccountsController } from './api/accounts.controller';
import { ActorGuard } from './api/actor.guard';
import { Accounts } from './application/accounts';
import { ACCOUNT_STATUS_PORT, WALLET_OPERATIONS_PORT } from './domain/ports';
import { GuardedWallet, WALLET_WRITER } from './infrastructure/guarded-wallet';
import { WalletWriter } from './infrastructure/wallet-writer';
import { AUDIT_PORT, AuditPort } from '../../common/audit/audit.port';
import { Queryable } from '../../common/db/queryable';
import { WalletReads } from './infrastructure/wallet-reads';
import { FeesModule } from '../fees-commissions/fees.module';
import { FEE_CALCULATOR_PORT, FeeCalculatorPort } from '../fees-commissions/domain/ports/fee-calculator.port';

@Module({
  imports: [DbModule, AuditModule, DailyLimitsModule, FeesModule],
  controllers: [AccountsController],
  providers: [
    ActorGuard, Accounts, WalletReads, GuardedWallet,
    { provide: WALLET_WRITER, inject: [WalletReads, AUDIT_PORT, FEE_CALCULATOR_PORT],
      useFactory: (reads: WalletReads, audit: AuditPort, fees: FeeCalculatorPort) =>
        (db: Queryable, blocked: boolean) => new WalletWriter(db, reads, audit, fees, blocked) },
    { provide: ACCOUNT_STATUS_PORT, useExisting: Accounts },
    { provide: WALLET_OPERATIONS_PORT, useExisting: GuardedWallet },
  ],
  exports: [ACCOUNT_STATUS_PORT, WALLET_OPERATIONS_PORT],
})
export class AccountsModule {}
