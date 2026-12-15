// Tests for the ElectroCo adapter (the "translator" between PayLink and ElectroCo).
// No real server is used: we replace fetch with a fake that returns answers we choose.
// Each test follows three parts: arrange (set up the fake), act (call the adapter), assert (check the result).

import { ElectrocoAdapter } from './electroco.adapter';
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
    const adapter = new ElectrocoAdapter(config);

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

        it('returns FOUND with the amount as text', async () => {
            // Arrange: fetch will answer 200 with ElectroCo's real format (amount is a number).
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ meterNumber: '1001', amount: 250 }, 200));

            // Act: call the adapter.
            const result = await adapter.inquire(inquiryRequest);

            // Assert: the adapter turned the number 250 into the text "250.00" (money rule).
            expect(result.status).toBe(BillerInquiryStatus.FOUND);
            expect(result.amountDue).toBe('250.00');
            // Also check WHICH address the adapter called (first argument of the first fetch call).
            expect(String(fetchSpy.mock.calls[0][0])).toBe('http://electroco.test/bills/1001');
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
        it('returns COMPLETED when ElectroCo says PAID, and sends a POST with a numeric amount', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(jsonResponse({ status: 'PAID', transactionId: 'EC-1' }, 200));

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
                meterNumber: '1001',
                amount: 50, // a number: the text -> number conversion happens only inside the adapter
                reference: 'P-1',
            });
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