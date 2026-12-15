import { Module } from '@nestjs/common';
import { loadBillerConfig, BillerConfig } from './biller.config';
import { BILLER_CONFIG } from './callbacks/topupnet-callback.handler';
import { createBillerGateway } from './biller-gateway.factory';
import { BILLER_GATEWAY } from './ports/biller-gateway.port';

// The biller gateway for the rest of the app. The callback endpoint is in
// BillerCallbacksModule (see there for why it is separate).
@Module({
    providers: [
        { provide: BILLER_CONFIG, useFactory: loadBillerConfig },
        {
            provide: BILLER_GATEWAY,
            useFactory: (config: BillerConfig) => createBillerGateway(config),
            inject: [BILLER_CONFIG],
        },
    ],
    // BILLER_GATEWAY is what M2's payment module injects. It is already wrapped in
    // TimeoutBillerGateway (see createBillerGateway), so callers never handle timeouts themselves.
    exports: [BILLER_GATEWAY, BILLER_CONFIG],
})
export class BillerIntegrationModule { }
