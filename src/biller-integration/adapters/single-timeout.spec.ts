// Proves TimeoutBillerGateway is the ONLY timeout: the real adapters have none of their own.
// Fetch is faked with a call that never answers unless its signal aborts. No server is used.

import { createBillerGateway } from '../biller-gateway.factory';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';
import { BillerInquiryStatus, BillerPaymentOutcome } from '../models/biller.models';

const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    topupnetCallbackUrl: 'http://paylink.test/cb',
    timeoutSeconds: 10,
};

describe('single timeout owner (TimeoutBillerGateway)', () => {
    let seen: AbortSignal | undefined;

    beforeEach(() => {
        jest.useFakeTimers();
        seen = undefined;
        jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
            const signal = init?.signal as AbortSignal;
            seen = signal;
            return new Promise((_resolve, reject) => {
                signal?.addEventListener('abort', () => reject(new Error('aborted')));
            });
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('does not time out before the wrapper timeout (adapter has no 10 s timer of its own)', async () => {
        const gateway = createBillerGateway({ ...config, timeoutSeconds: 30 });
        let done = false;
        void gateway
            .submitPayment({ billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'P-1', customerReference: '1001', amount: '50.00' })
            .then(() => { done = true; });

        await jest.advanceTimersByTimeAsync(29_000); // past the old 10 s adapter timeout
        expect(done).toBe(false);
        expect(seen?.aborted).toBe(false);
    });

    it.each([BILLER_CODES.ELECTROCO, BILLER_CODES.AQUACO, BILLER_CODES.TOPUPNET])(
        '%s payment: UNKNOWN with reason TIMEOUT, and the HTTP call is aborted',
        async (billerCode) => {
            const gateway = createBillerGateway(config);
            const pending = gateway.submitPayment({ billerCode, paymentReference: 'P-1', customerReference: '1001', amount: '50.00' });

            await jest.advanceTimersByTimeAsync(10_000);
            const result = await pending;

            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN); // never FAILED after a timeout
            expect(result.reasonCode).toBe('TIMEOUT');                 // from the wrapper, not BILLER_UNAVAILABLE
            expect(seen?.aborted).toBe(true);
        },
    );

    it('inquiry timeout is UNAVAILABLE and aborts the HTTP call', async () => {
        const gateway = createBillerGateway(config);
        const pending = gateway.inquire({ billerCode: BILLER_CODES.ELECTROCO, customerReference: '1001' });

        await jest.advanceTimersByTimeAsync(10_000);
        const result = await pending;

        expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        expect(seen?.aborted).toBe(true);
    });
});
