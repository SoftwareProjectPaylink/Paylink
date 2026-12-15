import { Logger, Module } from '@nestjs/common';
import { loadBillerConfig } from './biller.config';
import { TopupnetCallbackController } from './callbacks/topupnet-callback.controller';
import { BILLER_CONFIG, TopupnetCallbackHandler } from './callbacks/topupnet-callback.handler';
import { BILLER_RESULT_LISTENER, BillerResultListener } from './ports/biller-result-listener.port';
import { createBillerGateway } from './biller-gateway.factory';
import { BILLER_GATEWAY } from './ports/biller-gateway.port';
import { BillerConfig } from './biller.config';
// Temporary listener: only logs. M2 replaces it with the real one by providing
// its own implementation under BILLER_RESULT_LISTENER.
const loggingListener: BillerResultListener = {
    async onBillerResult(paymentReference, result) {
        new Logger('BillerResultListener').log(`${paymentReference} -> ${result.outcome}`);
    },
};

@Module({
    controllers: [TopupnetCallbackController],
    providers: [
        { provide: BILLER_CONFIG, useFactory: loadBillerConfig },
        { provide: BILLER_RESULT_LISTENER, useValue: loggingListener },
        TopupnetCallbackHandler,
        {
            provide: BILLER_GATEWAY,
            useFactory: (config: BillerConfig) => createBillerGateway(config),
            inject: [BILLER_CONFIG],
        },
    ],
    // BILLER_GATEWAY is what M2's payment module injects. It is already wrapped in
    // TimeoutBillerGateway (see createBillerGateway), so callers never handle timeouts themselves.
    exports: [BILLER_GATEWAY, BILLER_RESULT_LISTENER, TopupnetCallbackHandler],
})
export class BillerIntegrationModule { }