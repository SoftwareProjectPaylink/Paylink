import { DynamicModule, Module, ModuleMetadata, Provider } from '@nestjs/common';
import { ActorGuard } from '../../common/auth/actor.guard';
import { AccountsModule } from '../accounts-wallet/accounts.module';
import { FeesModule } from '../fees-commissions/fees.module';
import { PAYMENT_HISTORY_PORT } from '../fraud-checks/domain/ports/fraud-dependencies.port';
import { FRAUD_CHECK_PORT } from '../fraud-checks/domain/ports/fraud-check.port';
import { FraudChecks } from '../fraud-checks/application/fraud-checks';
import { AgentPaymentConfirmations } from './application/agent-payment-confirmations';
import { UnknownPaymentRetryWorker } from './application/unknown-payment-retry.worker';
import { PaymentCommands } from './application/payment-commands';
import { PaymentInquiry } from './application/payment-inquiry';
import { PaymentProcessing } from './application/payment-processing';
import { PaymentQuery } from './application/payment-query';
import { RefundRequests } from './application/refund-requests';
import { PaymentsController } from './api/payments.controller';
import { PAYMENT_COMMANDS_PORT } from './domain/ports/payment-commands.port';
import { PAYMENT_QUERY_PORT } from './domain/ports/payment-query.port';
import { PAYMENT_STORE_PORT } from './domain/ports/payment-store.port';
import { PostgresPaymentStore } from './infrastructure/postgres-payment-store';
import { PostgresRefundRequestStore } from './infrastructure/postgres-refund-request-store';
import { PostgresAgentConfirmationStore } from './infrastructure/postgres-agent-confirmation-store';
import { REFUND_REQUEST_STORE_PORT } from './domain/ports/refund-request-store.port';
import { AGENT_PAYMENT_CONFIRMATION_STORE_PORT } from './domain/ports/agent-payment-confirmation.port';
import { UNKNOWN_PAYMENT_RETRY_QUEUE } from './domain/ports/unknown-payment-retry.port';

@Module({})
export class PaymentProcessingModule {
  static register(options: { imports?: ModuleMetadata['imports']; providers: Provider[] }): DynamicModule {
    const providers: Provider[] = [
      ...options.providers,
      ActorGuard,
      PostgresPaymentStore,
      { provide: PAYMENT_STORE_PORT, useExisting: PostgresPaymentStore },
      { provide: UNKNOWN_PAYMENT_RETRY_QUEUE, useExisting: PostgresPaymentStore },
      { provide: PAYMENT_HISTORY_PORT, useExisting: PostgresPaymentStore },
      PostgresRefundRequestStore,
      { provide: REFUND_REQUEST_STORE_PORT, useExisting: PostgresRefundRequestStore },
      PostgresAgentConfirmationStore,
      { provide: AGENT_PAYMENT_CONFIRMATION_STORE_PORT, useExisting: PostgresAgentConfirmationStore },
      FraudChecks,
      { provide: FRAUD_CHECK_PORT, useExisting: FraudChecks },
      PaymentProcessing,
      PaymentInquiry,
      PaymentQuery,
      PaymentCommands,
      RefundRequests,
      AgentPaymentConfirmations,
      UnknownPaymentRetryWorker,
      { provide: PAYMENT_QUERY_PORT, useExisting: PaymentQuery },
      { provide: PAYMENT_COMMANDS_PORT, useExisting: PaymentCommands },
    ];

    return {
      module: PaymentProcessingModule,
      imports: [AccountsModule, FeesModule, ...(options.imports ?? [])],
      controllers: [PaymentsController],
      providers,
      exports: [
        PAYMENT_STORE_PORT,
        PAYMENT_QUERY_PORT,
        PAYMENT_COMMANDS_PORT,
        FraudChecks,
        PaymentProcessing,
        PaymentInquiry,
        RefundRequests,
        AgentPaymentConfirmations,
      ],
    };
  }
}
