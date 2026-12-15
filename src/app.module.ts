import { Module } from '@nestjs/common';
import { AuditModule } from './common/audit/audit.module';
import { DbModule } from './common/db/db.module';
import { HealthController } from './health.controller';
import { AccountsModule } from './modules/accounts-wallet/accounts.module';
import { BillerCatalogModule } from './modules/biller-catalog/biller-catalog.module';
import { FeesModule } from './modules/fees-commissions/fees.module';
import { fakePaymentIntegrationProviders } from './modules/payment-processing/infrastructure/fakes/fake-payment-integrations';
import { PaymentProcessingModule } from './modules/payment-processing/payment-processing.module';

const fakePaymentEnabled = process.env.PAYLINK_USE_FAKE_INTEGRATIONS === 'true';
if (fakePaymentEnabled && !['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
  throw new Error('Fake payment integrations are only allowed in development or test');
}

const paymentModules = fakePaymentEnabled
  ? [PaymentProcessingModule.register({ providers: fakePaymentIntegrationProviders() })]
  : [];

@Module({
  imports: [DbModule, AuditModule, AccountsModule, FeesModule, BillerCatalogModule, ...paymentModules],
  controllers: [HealthController],
})
export class AppModule {}
