import { AquacoAdapter } from './aquaco.adapter';
import {
    BillerInquiryStatus,
    BillerPaymentOutcome,
} from '../models/biller.models';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';

// A fixed config, so the tests never depend on your environment variables.
const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    topupnetCallbackUrl: 'http://paylink.test/cb',
    timeoutSeconds: 10,
};

// Builds a fake AquaCo answer: HTTP 200 with the XML wrapped in <AquaResponse>.
// Create a new one in every test, because a response body can be read only once.
function aquaAnswer(inner: string, status = 200): Response {
    return new Response(`<AquaResponse>${inner}</AquaResponse>`, { status });
}

const payRequest = {
    billerCode: BILLER_CODES.AQUACO,
    customerReference: '2001',
    paymentReference: 'P-1',
    amount: '100.00',
};

describe('AquacoAdapter', () => {
    const adapter = new AquacoAdapter(config);

    // Put the real fetch back after every test, so a fake never leaks.
    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('inquire()', () => {
        it('returns FOUND with the amount as text', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(aquaAnswer('<BillAmount>250.00</BillAmount>'));

            const result = await adapter.inquire({
                billerCode: BILLER_CODES.AQUACO,
                customerReference: '2001',
            });

            expect(result).toEqual({ status: BillerInquiryStatus.FOUND, amountDue: '250.00' });
            // Check what was sent: a POST of XML to /service.
            const [url, options] = fetchSpy.mock.calls[0];
            expect(String(url)).toBe('http://aquaco.test/service');
            expect(options?.method).toBe('POST');
            expect((options?.headers as Record<string, string>)['Content-Type']).toBe('text/xml');
            expect(options?.body).toBe('<GetBill><AccountNo>2001</AccountNo></GetBill>');
        });

        it('returns NOT_FOUND for E101', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<ErrorCode>E101</ErrorCode>'));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: '9999' });
            expect(result.status).toBe(BillerInquiryStatus.NOT_FOUND);
        });

        it('returns UNAVAILABLE for another error code', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<ErrorCode>E103</ErrorCode>'));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: '2001' });
            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('returns UNAVAILABLE for an HTTP 500', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('oops', { status: 500 }));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: '2001' });
            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('returns UNAVAILABLE when fetch throws', async () => {
            jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
            const result = await adapter.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: '2001' });
            expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
        });

        it('escapes special characters in the account number', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(aquaAnswer('<ErrorCode>E101</ErrorCode>'));
            await adapter.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: 'a<b&c' });
            expect(fetchSpy.mock.calls[0][1]?.body).toBe(
                '<GetBill><AccountNo>a&lt;b&amp;c</AccountNo></GetBill>',
            );
        });
    });

    describe('submitPayment()', () => {
        it('returns COMPLETED with the receipt number', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(aquaAnswer('<Result>OK</Result><ReceiptNo>AQ-1</ReceiptNo>'));

            const result = await adapter.submitPayment(payRequest);

            expect(result.outcome).toBe(BillerPaymentOutcome.COMPLETED);
            expect(result.billerTransactionId).toBe('AQ-1');
            // The amount travels as text, exactly as the port gave it.
            expect(fetchSpy.mock.calls[0][1]?.body).toBe(
                '<PayBill><AccountNo>2001</AccountNo><PaymentAmount>100.00</PaymentAmount>' +
                    '<PaymentRef>P-1</PaymentRef></PayBill>',
            );
        });

        it('maps E101 to FAILED with ACCOUNT_NOT_FOUND', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<ErrorCode>E101</ErrorCode>'));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('ACCOUNT_NOT_FOUND');
        });

        it('maps E102 to FAILED with INVALID_AMOUNT', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<ErrorCode>E102</ErrorCode>'));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('INVALID_AMOUNT');
        });

        it('maps E103 to FAILED with BILLER_UNAVAILABLE (hard case 3)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<ErrorCode>E103</ErrorCode>'));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
            expect(result.reasonCode).toBe('BILLER_UNAVAILABLE');
        });

        it('returns UNKNOWN when the answer has neither Result nor ErrorCode', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer(''));
            const result = await adapter.submitPayment(payRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        });

        it('returns UNKNOWN for an HTTP 500', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('oops', { status: 500 }));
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
        const statusRequest = { billerCode: BILLER_CODES.AQUACO, paymentReference: 'P-1' };

        it('returns COMPLETED for Result OK', async () => {
            const fetchSpy = jest
                .spyOn(globalThis, 'fetch')
                .mockResolvedValue(aquaAnswer('<Result>OK</Result>'));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.COMPLETED);
            expect(fetchSpy.mock.calls[0][1]?.body).toBe(
                '<GetPaymentStatus><PaymentRef>P-1</PaymentRef></GetPaymentStatus>',
            );
        });

        it('returns FAILED for Result FAILED', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<Result>FAILED</Result>'));
            const result = await adapter.checkStatus(statusRequest);
            expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        });

        it('returns UNKNOWN for NOT_FOUND (never FAILED)', async () => {
            jest.spyOn(globalThis, 'fetch').mockResolvedValue(aquaAnswer('<Result>NOT_FOUND</Result>'));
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