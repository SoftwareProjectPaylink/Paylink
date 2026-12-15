// End to end for the callback path, over real HTTP, with a stand-in for M2's payment module.
// The module graph is the real shape: the payment module imports BillerIntegrationModule (gateway),
// and BillerCallbacksModule imports the same payment module object (PAYMENT_COMMANDS_PORT).

import { Inject, INestApplication, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import { BillerIntegrationModule } from '../biller-integration.module';
import { BillerPaymentOutcome } from '../models/biller.models';
import { BILLER_GATEWAY, BillerGatewayPort } from '../ports/biller-gateway.port';
import {
    PAYMENT_COMMANDS_PORT,
    PaymentCommandsPort,
} from '../../modules/payment-processing/domain/ports/payment-commands.port';
import { BillerCallbacksModule } from './biller-callbacks.module';

const SECRET = 'test-secret';

// Records what M2 would receive.
const applyBillerOutcome = jest.fn().mockResolvedValue({});
const commands: PaymentCommandsPort = { applyBillerOutcome };

// Like M2's PaymentProcessing: needs the gateway from BillerIntegrationModule.
@Injectable()
class NeedsGateway {
    constructor(@Inject(BILLER_GATEWAY) readonly gateway: BillerGatewayPort) {}
}

@Module({})
class StandInPaymentModule {
    static register() {
        return {
            module: StandInPaymentModule,
            imports: [BillerIntegrationModule],
            providers: [NeedsGateway, { provide: PAYMENT_COMMANDS_PORT, useValue: commands }],
            exports: [PAYMENT_COMMANDS_PORT, NeedsGateway],
        };
    }
}

function sign(body: string): string {
    return createHmac('sha256', SECRET).update(body).digest('hex');
}

describe('TopUpNet callback -> payment processing (over HTTP)', () => {
    let app: INestApplication;
    let url: string;

    beforeAll(async () => {
        process.env.CALLBACK_SECRET = SECRET;
        const payments = StandInPaymentModule.register(); // one object, used twice, built once
        const moduleRef = await Test.createTestingModule({
            imports: [payments, BillerCallbacksModule.register({ imports: [payments] })],
        }).compile();

        // The same option main.ts must set, or the signature can never be checked.
        app = moduleRef.createNestApplication({ rawBody: true, logger: false });
        await app.listen(0);
        url = `${await app.getUrl()}/biller-callbacks/topupnet`.replace('[::1]', 'localhost');
    });

    afterAll(async () => {
        await app.close();
        delete process.env.CALLBACK_SECRET;
    });

    beforeEach(() => applyBillerOutcome.mockClear());

    function post(body: string, signature?: string) {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(signature ? { 'X-Signature': signature } : {}) },
            body,
        });
    }

    it('applies a signed success callback to the payment, once', async () => {
        const body = JSON.stringify({ reference: 'PAY-OK', status: 'success', reasonCode: null });

        const response = await post(body, sign(body));

        expect(response.status).toBe(200);
        expect(applyBillerOutcome).toHaveBeenCalledTimes(1);
        expect(applyBillerOutcome).toHaveBeenCalledWith('PAY-OK', { outcome: BillerPaymentOutcome.COMPLETED });
    });

    it('applies a failed callback as FAILED with the common reason code', async () => {
        const body = JSON.stringify({ reference: 'PAY-NO', status: 'failed', reasonCode: 'REFUSED' });

        const response = await post(body, sign(body));

        expect(response.status).toBe(200);
        expect(applyBillerOutcome).toHaveBeenCalledTimes(1);
        const [reference, result] = applyBillerOutcome.mock.calls[0];
        expect(reference).toBe('PAY-NO');
        expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        expect(result.reasonCode).toBe('REFUSED_BY_BILLER');
    });

    it('hard case 6: the same callback twice reaches payment processing only once', async () => {
        const body = JSON.stringify({ reference: 'PAY-DUP', status: 'success', reasonCode: null });

        const first = await post(body, sign(body));
        const second = await post(body, sign(body));

        expect(first.status).toBe(200);
        expect(second.status).toBe(200); // TopUpNet gets a normal answer and stops retrying
        expect(applyBillerOutcome).toHaveBeenCalledTimes(1);
    });

    it('rejects a wrong signature with 401 and applies nothing', async () => {
        const body = JSON.stringify({ reference: 'PAY-BAD', status: 'success', reasonCode: null });

        const response = await post(body, sign(body + 'x'));

        expect(response.status).toBe(401);
        expect(applyBillerOutcome).not.toHaveBeenCalled();
    });

    it('rejects a missing signature with 401 and applies nothing', async () => {
        const body = JSON.stringify({ reference: 'PAY-NONE', status: 'success', reasonCode: null });

        const response = await post(body);

        expect(response.status).toBe(401);
        expect(applyBillerOutcome).not.toHaveBeenCalled();
    });

    it('answers an error when payment processing fails, and accepts the retry later', async () => {
        const body = JSON.stringify({ reference: 'PAY-RETRY', status: 'success', reasonCode: null });
        applyBillerOutcome.mockRejectedValueOnce(new Error('database down'));

        const first = await post(body, sign(body));
        const retry = await post(body, sign(body));

        expect(first.status).toBe(500);
        expect(retry.status).toBe(200);
        expect(applyBillerOutcome).toHaveBeenCalledTimes(2); // the failed first try did not block the retry
    });

    it('the payment side still gets the gateway from the same graph', () => {
        const needsGateway = app.get(NeedsGateway, { strict: false });
        expect(typeof needsGateway.gateway.submitPayment).toBe('function');
    });
});
