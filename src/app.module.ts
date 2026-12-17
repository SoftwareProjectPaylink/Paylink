import { Module, Provider } from '@nestjs/common';
import { BillerCallbacksModule } from './biller-integration/callbacks/biller-callbacks.module';
import { BillerIntegrationModule } from './biller-integration/biller-integration.module';
import { BILLER_GATEWAY } from './biller-integration/ports/biller-gateway.port';
import { AuditModule } from './common/audit/audit.module';
import { DbModule } from './common/db/db.module';
import { HealthController } from './health.controller';
import { AccountsModule } from './modules/accounts-wallet/accounts.module';
import { BillerCatalogModule } from './modules/biller-catalog/biller-catalog.module';
import { FeesModule } from './modules/fees-commissions/fees.module';
import { fakePaymentIntegrationProviders } from './modules/payment-processing/infrastructure/fakes/fake-payment-integrations';
import { PaymentProcessingModule } from './modules/payment-processing/payment-processing.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { DOMAIN_EVENT_PUBLISHER } from './modules/payment-processing/domain/ports/domain-event-publisher.port';
import { ObservingDomainEventPublisher } from './modules/notifications/application/observing-domain-event-publisher';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { BrokerDomainEventPublisher } from './modules/notifications/application/broker-domain-event-publisher';
import { CATALOG_QUERY_PORT } from './modules/biller-catalog/domain/ports/catalog-query.port';
import { AGENT_CONFIRMATION_NOTIFICATION_PORT } from './modules/payment-processing/domain/ports/agent-payment-confirmation.port';

const fakePaymentEnabled = process.env.PAYLINK_USE_FAKE_INTEGRATIONS === 'true';
if (fakePaymentEnabled && !['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
  throw new Error('Fake payment integrations are only allowed in development or test');
}

// PAYLINK_USE_REAL_BILLERS=true keeps every fake adapter EXCEPT the biller gateway: payments go to
// the real biller adapters (ElectroCo, AquaCo, TopUpNet) and TopUpNet callbacks reach payment
// processing. The other modules have no real adapters yet, so it needs the fake mode too.
const realBillersEnabled = process.env.PAYLINK_USE_REAL_BILLERS === 'true';
if (realBillersEnabled && !fakePaymentEnabled) {
  throw new Error('PAYLINK_USE_REAL_BILLERS needs PAYLINK_USE_FAKE_INTEGRATIONS=true');
}

function paymentModules() {
  if (!fakePaymentEnabled) return [];

  const providers: Provider[] = fakePaymentIntegrationProviders().filter(
    provider => !(
      (realBillersEnabled && (provider as { provide?: unknown }).provide === BILLER_GATEWAY)
      || (provider as { provide?: unknown }).provide === DOMAIN_EVENT_PUBLISHER
      || (provider as { provide?: unknown }).provide === CATALOG_QUERY_PORT
      || (provider as { provide?: unknown }).provide === AGENT_CONFIRMATION_NOTIFICATION_PORT
    ),
  );
  const brokerEnabled = process.env.PAYLINK_USE_BROKER === 'true';
  providers.push({
    provide: DOMAIN_EVENT_PUBLISHER,
    useExisting: brokerEnabled ? BrokerDomainEventPublisher : ObservingDomainEventPublisher,
  });
  const paymentModule = PaymentProcessingModule.register({
    imports: [
      NotificationsModule,
      BillerCatalogModule,
      ...(realBillersEnabled ? [BillerIntegrationModule] : []),
    ],
    providers,
  });
  const reconciliationModule = ReconciliationModule.register({ imports: [paymentModule] });
  // Pass the SAME paymentModule object to both, so Nest builds the payment module only once.
  return realBillersEnabled
    ? [paymentModule, reconciliationModule, BillerCallbacksModule.register({ imports: [paymentModule] })]
    : [paymentModule, reconciliationModule];
}

@Module({
  imports: [
    DbModule,
    AuditModule,
    AccountsModule,
    FeesModule,
    BillerCatalogModule,
    NotificationsModule,
    ...paymentModules(),
  ],
  controllers: [HealthController],
})
export class AppModule {}
