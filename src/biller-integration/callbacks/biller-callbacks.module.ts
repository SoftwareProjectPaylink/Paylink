import { DynamicModule, Module, ModuleMetadata } from '@nestjs/common';
import { BillerIntegrationModule } from '../biller-integration.module';
import { BILLER_RESULT_LISTENER } from '../ports/biller-result-listener.port';
import { PaymentOutcomeBillerResultListener } from './payment-outcome.listener';
import { TopupnetCallbackController } from './topupnet-callback.controller';
import { TopupnetCallbackHandler } from './topupnet-callback.handler';
import { PostgresTopupnetCallbackStore } from './postgres-topupnet-callback-store';
import { TOPUPNET_CALLBACK_STORE } from './topupnet-callback-store.port';

// The TopUpNet callback endpoint and what it does with a result.
//
// It is separate from BillerIntegrationModule on purpose. M2's payment module imports
// BillerIntegrationModule (to get BILLER_GATEWAY), and this module needs M2's
// PAYMENT_COMMANDS_PORT. In one module that would be a circular import.
//
// `imports` must contain the module that exports PAYMENT_COMMANDS_PORT. Pass the SAME
// PaymentProcessingModule.register(...) object that the app already imports, so Nest
// creates it only once.
@Module({})
export class BillerCallbacksModule {
    static register(options: { imports: NonNullable<ModuleMetadata['imports']> }): DynamicModule {
        return {
            module: BillerCallbacksModule,
            imports: [BillerIntegrationModule, ...options.imports],
            controllers: [TopupnetCallbackController],
            providers: [
                TopupnetCallbackHandler,
                PostgresTopupnetCallbackStore,
                { provide: TOPUPNET_CALLBACK_STORE, useExisting: PostgresTopupnetCallbackStore },
                { provide: BILLER_RESULT_LISTENER, useClass: PaymentOutcomeBillerResultListener },
            ],
        };
    }
}
