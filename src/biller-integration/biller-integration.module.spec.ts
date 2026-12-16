// Checks the module's public surface: another module (like M2's payment module) must be able
// to inject BILLER_GATEWAY just by importing BillerIntegrationModule.

import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TimeoutBillerGateway } from './adapters/timeout-biller-gateway';
import { BillerIntegrationModule } from './biller-integration.module';
import { BILLER_GATEWAY, BillerGatewayPort } from './ports/biller-gateway.port';

// Stands in for M2's PaymentProcessing: it only asks Nest for the gateway.
@Injectable()
class GatewayConsumer {
    constructor(@Inject(BILLER_GATEWAY) readonly gateway: BillerGatewayPort) {}
}

@Module({ imports: [BillerIntegrationModule], providers: [GatewayConsumer] })
class ConsumerModule {}

describe('BillerIntegrationModule', () => {
    it('exports BILLER_GATEWAY to modules that import it', async () => {
        const moduleRef = await Test.createTestingModule({ imports: [ConsumerModule] }).compile();

        const consumer = moduleRef.get(GatewayConsumer);
        expect(consumer.gateway).toBeDefined();
        expect(typeof consumer.gateway.submitPayment).toBe('function');
    });

    it('provides the gateway already wrapped in TimeoutBillerGateway', async () => {
        const moduleRef = await Test.createTestingModule({ imports: [ConsumerModule] }).compile();

        expect(moduleRef.get(GatewayConsumer).gateway).toBeInstanceOf(TimeoutBillerGateway);
    });
});
