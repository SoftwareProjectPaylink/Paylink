// Tests for the ElectroCo adapter (the "translator" between PayLink and ElectroCo), API v2:
// piasters instead of pounds, new field names, and signed requests.
// No real server is used: we replace fetch with a fake that returns answers we choose.
// Each test follows three parts: arrange (set up the fake), act (call the adapter), assert (check the result).

import { createHmac } from 'crypto';
import { ElectrocoAdapter } from './electroco.adapter';
import { loadElectrocoOptions } from './electroco.signing';
import { BillerInquiryStatus, BillerPaymentOutcome } from '../models/biller.models';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';

// A fixed config, so the tests never depend on your computer's environment variables.
// The ".test" addresses do not exist: they are never really called, because fetch is faked.
const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    topupnetCallbackUrl: 'http://paylink.test/cb',
    timeoutSeconds: 10,
};

// Builds a fake answer from the server: a JSON body plus a status code (200, 404, ...).
// It is a function, so we get a NEW Response each time. A Response body can be read only once.
function jsonResponse(body: unknown, status: number): Response {
    return new Response(JSON.stringify(body), { status });
}

describe('ElectrocoAdapter', () => {
    // We create the adapter object once and reuse it in all tests ("new" because it is a class).
    // A fixed secret and a fixed clock, so every signature in these tests is predictable.
    const adapter = new ElectrocoAdapter(config, { signingSecret: 'test-secret', now: () => 1_700_000_000_000 });

    // A payment request in PayLink's common format: the amount is TEXT ("50.00"), not a number.
    const paymentRequest = {
        billerCode: BILLER_CODES.ELECTROCO,
        paymentReference: 'P-1',
        customerReference: '1001', // for ElectroCo this is the meter number
        amount: '50.00',
    };

    // After every test, put the real fetch back so one test's fake never leaks into the next.
    afterEach(() => {
        jest.restoreAllMocks();
    });

    // ---------------------------------------------------------------- inquire
    // inquire = "what does this customer owe?" (no money moves)
    describe('inquire()', () => {
        const inquiryRequest = { billerCode: BILLER_CODES.ELECTROCO, customerReference: '1001' };

        it('returns FOUND with the amount converted from piasters to pounds as text', async () => {
            // Arrange: ElectroCo v2 answers in whole piasters: 25000 piasters = 250 pounds.
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ meterNo: '1001', amountPiasters: 25000 }, 200));

            // Act: call the adapter.
            const result = await adapter.inquire(inquiryRequest);

            // Assert: the port still gets pounds as text with 2 decimals (money rule).
            expect(result.status).toBe(BillerInquiryStatus.FOUND);
            expect(result.amountDue).toBe('250.00');
            // Also check WHICH address the adapter called (first argument of the first fetch call).
            expect(String(fetchSpy.mock.calls[0][0])).toBe('http://electroco.test/bills/1001');
        });

        it('converts piasters that are not whole pounds exactly (12050 -> 120.50, 1 -> 0.01)', async () => {
            jest.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(jsonResponse({ meterNo: '1002', amountPiasters: 12050 }, 200))
                .mockResolvedValueOnce(jsonResponse({ meterNo: '1002', amountPiasters: 1 }, 200));

            expect((await adapter.inquire(inquiryRequest)).amountDue).toBe('120.50');
            expect((await adapter.inquire(inquiryRequest)).amountDue).toBe('0.01');
        });

        it('returns UNAVAILABLE when the amount is missing, not a number or has a fraction', async () => {
            jest.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(jsonResponse({ meterNo: '1001' }, 200))
                .mockResolvedValueOnce(jsonResponse({ meterNo: '1001', amountPiasters: '25000' }, 200))
                .mockResolvedValueOnce(jsonResponse({ meterNo: '1001', amountPiasters: 250.5 }, 200));

            for (let i = 0; i < 3; i++) {
                expect((await adapter.inquire(inquiryRequest)).status).toBe(BillerInquiryStatus.UNAVAILABLE);
            }
        });

        it('returns UNAVAILABLE when ElectroCo rejects the signature (401)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ errorCode: 'INVALID_SIGNATURE' }, 401),
            );

            const result = await adapter.inquire(inquiryRequest);

            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('returns NOT_FOUND for a 404', async () => {
            // ElectroCo answers 404 when the meter does not exist.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ errorCode: 'METER_NOT_FOUND' }, 404),
            );

            const result = await adapter.inquire(inquiryRequest);

            expect(result.status).toBe(BillerInquiryStatus.NOT_FOUND);
        });

        it('returns UNAVAILABLE for a 500', async () => {
            // A server error is not "not found": we simply cannot get the bill now.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({}, 500));

            const result = await adapter.inquire(inquiryRequest);

            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('returns UNAVAILABLE when fetch throws', async () => {
            // fetch throws when the server is down or the timeout passes.
            // mockRejectedValue makes the fake throw. The adapter must catch it, not crash.
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));

            const result = await adapter.inquire(inquiryRequest);

            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });
    });

    // ---------------------------------------------------------- submitPayment
    // submitPayment = "take this payment". Money moves here, so wrong answers are dangerous.
    describe('submitPayment()', () => {
        it.each([{}, { status: 'PAID' }, { status: 'PENDING', txnId: 'EC-1' }])(
            'keeps ambiguous HTTP 200 responses unknown', async body => {
                jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(body, 200));
                expect((await adapter.submitPayment(paymentRequest)).outcome).toBe(BillerPaymentOutcome.UNKNOWN);
            },
        );

        it('returns COMPLETED when ElectroCo says PAID, and sends the v2 body in piasters', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID', txnId: 'EC-1' }, 200));

            const result = await adapter.submitPayment(paymentRequest);

            // The biller's "PAID" became our common outcome, and its transaction id was kept.
            expect(result.outcome).toBe(BillerPaymentOutcome.COMPLETED);
            expect(result.billerTransactionId).toBe('EC-1');

            // Check what the adapter SENT: [0] is the address, [1] is the options (method, body...).
            const [url, options] = fetchSpy.mock.calls[0];
            expect(String(url)).toBe('http://electroco.test/payments');
            expect(options?.method).toBe('POST');
            // The body was sent as JSON text, so JSON.parse turns it back into an object to compare.
            expect(JSON.parse(options?.body as string)).toEqual({
                meterNo: '1001',
                amountPiasters: 5000, // 50.00 pounds = 5000 whole piasters
                paymentRef: 'P-1',
            });
        });

        it.each([
            ['0.29', 29],        // 0.29 * 100 is 28.999999999999996 with floating point
            ['1.15', 115],       // 1.15 * 100 is 114.99999999999999 with floating point
            ['10000.00', 1_000_000],
            ['2.5', 250],
        ])('converts %s pounds to exactly %i piasters', async (pounds, piasters) => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID', txnId: 'EC-1' }, 200));

            await adapter.submitPayment({ ...paymentRequest, amount: pounds });

            const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
            expect(body.amountPiasters).toBe(piasters);
        });

        it('returns FAILED and sends nothing when the amount has a fraction of a piaster', async () => {
            // Nothing was sent, so no money can have moved: FAILED is safe.
            const fetchSpy = jest.spyOn(globalThis, 'fetch');

            const result = await adapter.submitPayment({ ...paymentRequest, amount: '10.005' });

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('INVALID_AMOUNT');
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('returns FAILED and sends nothing when the amount is not a number', async () => {
            const fetchSpy = jest.spyOn(globalThis, 'fetch');

            const result = await adapter.submitPayment({ ...paymentRequest, amount: 'abc' });

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('signs the request: timestamp and HMAC of timestamp, method, path and exact body', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID', txnId: 'EC-1' }, 200));

            await adapter.submitPayment(paymentRequest);

            const [, options] = fetchSpy.mock.calls[0];
            const headers = options?.headers as Record<string, string>;
            const bodyText = options?.body as string;
            // Computed here from the contract, independently of the adapter's own helper.
            const expected = createHmac('sha256', 'test-secret')
                .update(`1700000000000\nPOST\n/payments\n${bodyText}`)
                .digest('hex');
            expect(headers['X-Timestamp']).toBe('1700000000000');
            expect(headers['X-Signature']).toBe(expected);
        });

        it('returns FAILED with INVALID_REQUEST when ElectroCo rejects the signature (401)', async () => {
            // ElectroCo rejects before processing, so no money moved: FAILED is safe.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ errorCode: 'INVALID_SIGNATURE' }, 401),
            );

            const result = await adapter.submitPayment(paymentRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('INVALID_REQUEST');
        });

        it('returns FAILED with ACCOUNT_NOT_FOUND when the meter is unknown', async () => {
            // 422 means "I understood you, but I refuse". The adapter maps the error code
            // METER_NOT_FOUND to our common code ACCOUNT_NOT_FOUND (using error-mapping.ts).
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ status: 'REFUSED', errorCode: 'METER_NOT_FOUND' }, 422),
            );

            const result = await adapter.submitPayment(paymentRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('ACCOUNT_NOT_FOUND');
        });

        it('returns FAILED with INVALID_AMOUNT when the amount is refused', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ status: 'REFUSED', errorCode: 'INVALID_AMOUNT' }, 422),
            );

            const result = await adapter.submitPayment(paymentRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('INVALID_AMOUNT');
        });

        it('returns UNKNOWN (never FAILED) for a 500', async () => {
            // IMPORTANT: after a server error we do not know if the biller took the money.
            // Saying FAILED would refund the customer, and the biller might also have been paid.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({}, 500));

            const result = await adapter.submitPayment(paymentRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
            expect(result.reasonCode).toBe('BILLER_UNAVAILABLE');
        });

        it('returns UNKNOWN when fetch throws (timeout or network failure)', async () => {
            // A timeout (hard case 2) looks the same to the adapter as a network failure:
            // fetch throws. The result must be UNKNOWN, so the money stays held.
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));

            const result = await adapter.submitPayment(paymentRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });
    });

    // ------------------------------------------------------------ checkStatus
    // checkStatus = "what happened to this earlier payment?" (used by the re-query scheduler)
    describe('checkStatus()', () => {
        const statusRequest = { billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'P-1' };

        it('returns COMPLETED when the status is PAID', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID' }, 200));

            const result = await adapter.checkStatus(statusRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.COMPLETED);
            // The payment reference goes into the address.
            expect(String(fetchSpy.mock.calls[0][0])).toBe('http://electroco.test/payments/P-1');
        });

        it('signs a GET with an empty body', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID' }, 200));

            await adapter.checkStatus(statusRequest);

            const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
            const expected = createHmac('sha256', 'test-secret')
                .update('1700000000000\nGET\n/payments/P-1\n')
                .digest('hex');
            expect(headers['X-Signature']).toBe(expected);
        });

        it('returns UNKNOWN (never FAILED) when ElectroCo rejects the signature (401)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(
                jsonResponse({ errorCode: 'INVALID_SIGNATURE' }, 401),
            );

            const result = await adapter.checkStatus(statusRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });

        it('returns FAILED when the status is REFUSED', async () => {
            // The lookup itself succeeds (200). The word REFUSED is inside the body.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ status: 'REFUSED' }, 200));

            const result = await adapter.checkStatus(statusRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        });

        it('returns UNKNOWN (never FAILED) when the biller has no record (404)', async () => {
            // "No record" does not prove the payment never happened. Only the nightly
            // settlement file can prove that, so we stay UNKNOWN and the money stays held.
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ status: 'NOT_FOUND' }, 404));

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

describe('loadElectrocoOptions()', () => {
    const originalEnv = { ...process.env };
    afterEach(() => {
        process.env = { ...originalEnv };
    });

    it('uses the development secret outside production', () => {
        delete process.env.ELECTROCO_API_SECRET;
        process.env.NODE_ENV = 'test';
        expect(loadElectrocoOptions().signingSecret).toBe('dev-electroco-secret');
    });

    it('reads ELECTROCO_API_SECRET from the environment', () => {
        process.env.ELECTROCO_API_SECRET = 'from-env';
        expect(loadElectrocoOptions().signingSecret).toBe('from-env');
    });

    it('refuses to start in production without ELECTROCO_API_SECRET', () => {
        delete process.env.ELECTROCO_API_SECRET;
        process.env.NODE_ENV = 'production';
        expect(() => loadElectrocoOptions()).toThrow('ELECTROCO_API_SECRET');
    });
});
