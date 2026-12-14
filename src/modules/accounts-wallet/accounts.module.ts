import { Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { DbModule } from '../../common/db/db.module';
import { DailyLimitsModule } from '../fees-commissions/application/daily-limits';
import { AccountsController } from './api/accounts.controller';
import { ActorGuard } from './api/actor.guard';
import { Accounts } from './application/accounts';
import { ACCOUNT_STATUS_PORT, WALLET_OPERATIONS_PORT } from './domain/ports';
import { GuardedWallet } from './infrastructure/guarded-wallet';
import { WalletReads } from './infrastructure/wallet-reads';

@Module({
  imports: [DbModule, AuditModule, DailyLimitsModule],
  controllers: [AccountsController],
  providers: [
    ActorGuard, Accounts, WalletReads,
    { provide: ACCOUNT_STATUS_PORT, useExisting: Accounts },
    { provide: WALLET_OPERATIONS_PORT, useClass: GuardedWallet },
  ],
  exports: [ACCOUNT_STATUS_PORT, WALLET_OPERATIONS_PORT],
})
export class AccountsModule {}
