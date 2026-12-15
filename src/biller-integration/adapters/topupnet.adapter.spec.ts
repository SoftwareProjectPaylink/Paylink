import { TopupnetAdapter } from './topupnet.adapter';
import { BillerInquiryStatus, BillerPaymentOutcome } from '../models/biller.models';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';

const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    topupnetCallbackUrl: 'http://paylink.test/cb',
    timeoutSeconds: 10,
};

// A fake JSON answer. Create a new one per test: a body can be read only once.
function json(body: object, status: number): Response {
    return new Response(JSON.stringify(body), { status });
}

const payRequest = {
    billerCode: BILLER_CODES.TOPUPNET,
    customerReference: '01000000001',
    paymentReference: 'T-1',
    amount: '50.00',
};
const statusRequest = { billerCode: BILLER_CODES.TOPUPNET, paymentReference: 'T-1' };

describe('TopupnetAdapter', () => {
    const adapter = new TopupnetAdapter(config);

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('inquire()', () => {
        it('returns FOUND for a valid phone', async () => {
            const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ valid: true }, 200));
            const result = await adapter.inquire({
                billerCode: BILLER_CODES.TOPUPNET,
                customerReference: '01000000001',
            });
            expect(result.status).toBe(BillerInquiryStatus.FOUND);
            expect(String(spy.mock.calls[0][0])).toBe('http://topupnet.test/subscribers/01000000001');
        });

        it('returns NOT_FOUND for an unknown phone (404)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ valid: false }, 404));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.TOPUPNET, customerReference: '999' });
            expect(result.status).toBe(BillerInquiryStatus.NOT_FOUND);
        });

        it('returns UNAVAILABLE for HTTP 500', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({}, 500));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.TOPUPNET, customerReference: '1' });
            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('returns UNAVAILABLE when fetch throws', async () => {
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.TOPUPNET, customerReference: '1' });
            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });
    });

    describe('submitPayment()', () => {
        it('returns PENDING with the topupId on 202, and sends the right request', async () => {
            const spy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(json({ status: 'ACCEPTED', topupId: 'TU-1' }, 202));

            const result = await adapter.submitPayment(payRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.PENDING);
            expect(result.billerTransactionId).toBe('TU-1');
            const [url, options] = spy.mock.calls[0];
            expect(String(url)).toBe('http://topupnet.test/topups');
            expect(options?.method).toBe('POST');
            expect(JSON.parse(options?.body as string)).toEqual({
                phone: '01000000001',
                amount: '50.00',
                reference: 'T-1',
                callbackUrl: 'http://paylink.test/cb',
            });
        });

        it('returns FAILED with INVALID_REQUEST on 422', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                json({ status: 'REFUSED', errorCode: 'INVALID_REQUEST' }, 422),
            );
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('INVALID_REQUEST');
        });

        it('returns UNKNOWN for HTTP 500', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({}, 500));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });

        it('returns UNKNOWN when fetch throws (timeout or network)', async () => {
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });
    });

    describe('checkStatus()', () => {
        it('returns COMPLETED for SUCCESS', async () => {
            const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ status: 'SUCCESS' }, 200));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.COMPLETED);
            expect(String(spy.mock.calls[0][0])).toBe('http://topupnet.test/topups/T-1');
        });

        it('returns FAILED for FAILED', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ status: 'FAILED' }, 200));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        });

        it('returns PENDING for PENDING', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ status: 'PENDING' }, 200));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.PENDING);
        });

        it('returns UNKNOWN for 404 (never FAILED)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ status: 'NOT_FOUND' }, 404));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });

        it('returns UNKNOWN when fetch throws', async () => {
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });
    });
});