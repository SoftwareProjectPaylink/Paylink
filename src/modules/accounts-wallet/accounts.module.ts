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

@Module({
  imports: [DbModule, AuditModule, DailyLimitsModule],
  controllers: [AccountsController],
  providers: [
    ActorGuard, Accounts, WalletReads, GuardedWallet,
    { provide: WALLET_WRITER, inject: [WalletReads, AUDIT_PORT],
      useFactory: (reads: WalletReads, audit: AuditPort) => (db: Queryable, blocked: boolean) =>
        new WalletWriter(db, reads, audit, blocked) },
    { provide: ACCOUNT_STATUS_PORT, useExisting: Accounts },
    { provide: WALLET_OPERATIONS_PORT, useExisting: GuardedWallet },
  ],
  exports: [ACCOUNT_STATUS_PORT, WALLET_OPERATIONS_PORT],
})
export class AccountsModule {}
