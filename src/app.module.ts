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
import { PostgresWalletAccessAdapter } from './modules/payment-processing/infrastructure/adapters/postgres-wallet-access.adapter';
import { WALLET_ACCESS_PORT } from './modules/payment-processing/domain/ports/payment-api-dependencies.port';
import { PostgresAccountBlockAdapter } from './modules/fraud-checks/infrastructure/postgres-account-block.adapter';
import { PostgresFraudPolicyAdapter } from './modules/fraud-checks/infrastructure/postgres-fraud-policy.adapter';
import { ACCOUNT_BLOCK_PORT, FRAUD_POLICY_PORT } from './modules/fraud-checks/domain/ports/fraud-dependencies.port';
import { UNKNOWN_PAYMENT_RETRY_POLICY } from './modules/payment-processing/domain/ports/unknown-payment-retry.port';
import {
  AGENT_CONFIRMATION_POLICY,
  CUSTOMER_DIRECTORY_PORT,
} from './modules/payment-processing/domain/ports/agent-payment-confirmation.port';
import { PostgresCustomerDirectoryAdapter } from './modules/payment-processing/infrastructure/adapters/postgres-customer-directory.adapter';

const fakePaymentEnabled = process.env.PAYLINK_USE_FAKE_INTEGRATIONS === 'true';
if (process.env.NODE_ENV === 'production' && !process.env.PAYLINK_JWT_SECRET) {
  throw new Error('PAYLINK_JWT_SECRET must be set in production');
}
if (process.env.NODE_ENV === 'production' && (!process.env.SMS_WEBHOOK_URL || !process.env.PUSH_WEBHOOK_URL)) {
  throw new Error('SMS_WEBHOOK_URL and PUSH_WEBHOOK_URL must be set in production');
}
if (fakePaymentEnabled && !['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
  throw new Error('Fake payment integrations are only allowed in development or test');
}

// PAYLINK_USE_REAL_BILLERS=true enables the real biller gateway and callback module. In fake mode
// it replaces only the biller gateway while keeping fake wallet/catalog support for development.
const realBillersEnabled = process.env.PAYLINK_USE_REAL_BILLERS === 'true';

function paymentModules() {
  const postgresProviders: Provider[] = [
    PostgresWalletAccessAdapter,
    { provide: WALLET_ACCESS_PORT, useExisting: PostgresWalletAccessAdapter },
    PostgresCustomerDirectoryAdapter,
    { provide: CUSTOMER_DIRECTORY_PORT, useExisting: PostgresCustomerDirectoryAdapter },
  ];
  const commonFraudAndRetryProviders: Provider[] = fakePaymentEnabled
    ? [
      PostgresAccountBlockAdapter,
      { provide: ACCOUNT_BLOCK_PORT, useExisting: PostgresAccountBlockAdapter },
      PostgresFraudPolicyAdapter,
      { provide: FRAUD_POLICY_PORT, useExisting: PostgresFraudPolicyAdapter },
      {
        provide: UNKNOWN_PAYMENT_RETRY_POLICY,
        useValue: {
          retryAfterMinutes: [1, 5, 15],
          pollIntervalMs: 5000,
          leaseSeconds: 30,
          batchSize: 10,
        },
      },
      {
        provide: AGENT_CONFIRMATION_POLICY,
        useValue: { codeDigits: 6, expirySeconds: 300, maxFailedAttempts: 3 },
      },
    ]
    : [
      PostgresAccountBlockAdapter,
      { provide: ACCOUNT_BLOCK_PORT, useExisting: PostgresAccountBlockAdapter },
      PostgresFraudPolicyAdapter,
      { provide: FRAUD_POLICY_PORT, useExisting: PostgresFraudPolicyAdapter },
      {
        provide: UNKNOWN_PAYMENT_RETRY_POLICY,
        useValue: {
          retryAfterMinutes: [1, 5, 15],
          pollIntervalMs: 5000,
          leaseSeconds: 30,
          batchSize: 10,
        },
      },
      {
        provide: AGENT_CONFIRMATION_POLICY,
        useValue: { codeDigits: 6, expirySeconds: 300, maxFailedAttempts: 3 },
      },
    ];
  const providers: Provider[] = fakePaymentEnabled
    ? fakePaymentIntegrationProviders().filter(
      provider => !(
        (realBillersEnabled && (provider as { provide?: unknown }).provide === BILLER_GATEWAY)
        || (provider as { provide?: unknown }).provide === DOMAIN_EVENT_PUBLISHER
        || (provider as { provide?: unknown }).provide === CATALOG_QUERY_PORT
        || (provider as { provide?: unknown }).provide === WALLET_ACCESS_PORT
        || (provider as { provide?: unknown }).provide === CUSTOMER_DIRECTORY_PORT
        || (provider as { provide?: unknown }).provide === AGENT_CONFIRMATION_NOTIFICATION_PORT
      ),
    )
    : [];
  providers.push(...postgresProviders, ...commonFraudAndRetryProviders);
  const brokerEnabled = process.env.PAYLINK_USE_BROKER === 'true';
  if (fakePaymentEnabled) {
    providers.push({
      provide: DOMAIN_EVENT_PUBLISHER,
      useExisting: brokerEnabled ? BrokerDomainEventPublisher : ObservingDomainEventPublisher,
    });
  }
  const paymentModule = PaymentProcessingModule.register({
    imports: [
      NotificationsModule,
      BillerCatalogModule,
      ...((realBillersEnabled || !fakePaymentEnabled) ? [BillerIntegrationModule] : []),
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
