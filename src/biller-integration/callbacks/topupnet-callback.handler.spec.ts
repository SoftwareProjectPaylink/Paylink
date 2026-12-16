import { createHmac } from 'crypto';
import { BillerConfig } from '../biller.config';
import { BillerPaymentOutcome } from '../models/biller.models';
import { BillerResultListener } from '../ports/biller-result-listener.port';
import { CallbackHandling, TopupnetCallbackHandler } from './topupnet-callback.handler';

const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    topupnetCallbackUrl: 'http://paylink.test/cb',
    timeoutSeconds: 10,
};

// Signs text exactly like TopUpNet does.
function sign(text: string, secret = 'test-secret'): string {
    return createHmac('sha256', secret).update(text).digest('hex');
}

describe('TopupnetCallbackHandler', () => {
    let listener: { onBillerResult: jest.Mock };
    let handler: TopupnetCallbackHandler;

    // A fresh handler and listener per test: the "already processed" memory starts empty.
    beforeEach(() => {
        listener = { onBillerResult: jest.fn().mockResolvedValue(undefined) };
        handler = new TopupnetCallbackHandler(config, listener as BillerResultListener);
    });

    const successBody = JSON.stringify({ reference: 'T-1', status: 'success', reasonCode: null });

    it('accepts a correctly signed success callback and reports COMPLETED', async () => {
        const result = await handler.handle(successBody, sign(successBody));
        expect(result).toBe(CallbackHandling.ACCEPTED);
        expect(listener.onBillerResult).toHaveBeenCalledTimes(1);
        const [reference, billerResult] = listener.onBillerResult.mock.calls[0];
        expect(reference).toBe('T-1');
        expect(billerResult.outcome).toBe(BillerPaymentOutcome.COMPLETED);
    });

    it('maps a failed callback to FAILED with the common reason code', async () => {
        const body = JSON.stringify({ reference: 'T-2', status: 'failed', reasonCode: 'INVALID_PHONE' });
        await handler.handle(body, sign(body));
        const billerResult = listener.onBillerResult.mock.calls[0][1];
        expect(billerResult.outcome).toBe(BillerPaymentOutcome.FAILED);
        expect(billerResult.reasonCode).toBe('ACCOUNT_NOT_FOUND');
    });

    it('rejects a missing signature', async () => {
        expect(await handler.handle(successBody, undefined)).toBe(CallbackHandling.INVALID_SIGNATURE);
        expect(listener.onBillerResult).not.toHaveBeenCalled();
    });

    it('rejects a signature made with the wrong secret', async () => {
        const result = await handler.handle(successBody, sign(successBody, 'other-secret'));
        expect(result).toBe(CallbackHandling.INVALID_SIGNATURE);
        expect(listener.onBillerResult).not.toHaveBeenCalled();
    });

    it('rejects a body changed after signing', async () => {
        const tampered = successBody.replace('success', 'failed');
        const result = await handler.handle(tampered, sign(successBody));
        expect(result).toBe(CallbackHandling.INVALID_SIGNATURE);
        expect(listener.onBillerResult).not.toHaveBeenCalled();
    });

    it('rejects a signature of the wrong length without throwing', async () => {
        expect(await handler.handle(successBody, 'abc')).toBe(CallbackHandling.INVALID_SIGNATURE);
    });

    it('rejects a signed body that is not valid JSON', async () => {
        const text = 'not json';
        expect(await handler.handle(text, sign(text))).toBe(CallbackHandling.INVALID_BODY);
    });

    it('rejects a signed body with an unknown status', async () => {
        const text = JSON.stringify({ reference: 'T-3', status: 'maybe', reasonCode: null });
        expect(await handler.handle(text, sign(text))).toBe(CallbackHandling.INVALID_BODY);
    });

    it('counts a duplicate callback only once (hard case 6)', async () => {
        const first = await handler.handle(successBody, sign(successBody));
        const second = await handler.handle(successBody, sign(successBody));
        expect(first).toBe(CallbackHandling.ACCEPTED);
        expect(second).toBe(CallbackHandling.DUPLICATE);
        expect(listener.onBillerResult).toHaveBeenCalledTimes(1);
    });

    it('counts two callbacks that arrive at the same moment only once', async () => {
        const results = await Promise.all([
            handler.handle(successBody, sign(successBody)),
            handler.handle(successBody, sign(successBody)),
        ]);
        expect(results).toContain(CallbackHandling.ACCEPTED);
        expect(results).toContain(CallbackHandling.DUPLICATE);
        expect(listener.onBillerResult).toHaveBeenCalledTimes(1);
    });

    it('ignores a later conflicting callback for the same reference', async () => {
        const failed = JSON.stringify({ reference: 'T-1', status: 'failed', reasonCode: 'REFUSED' });
        await handler.handle(successBody, sign(successBody));
        expect(await handler.handle(failed, sign(failed))).toBe(CallbackHandling.DUPLICATE);
    });

    it('lets a retry through when M2 failed the first time', async () => {
        listener.onBillerResult.mockRejectedValueOnce(new Error('db down'));
        await expect(handler.handle(successBody, sign(successBody))).rejects.toThrow('db down');
        expect(await handler.handle(successBody, sign(successBody))).toBe(CallbackHandling.ACCEPTED);
    });
});