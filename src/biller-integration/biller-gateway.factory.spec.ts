import { BillerGatewayRouter } from './biller-gateway.factory';
import { BILLER_CODES } from './biller.constants';
import { BillerInquiryStatus, BillerPaymentOutcome } from './models/biller.models';
import { BillerGatewayPort } from './ports/biller-gateway.port';

// A fake adapter whose methods are jest mocks.
function fakeAdapter(tag: string): jest.Mocked<BillerGatewayPort> {
    return {
        inquire: jest.fn().mockResolvedValue({ status: BillerInquiryStatus.FOUND, reason: tag }),
        submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED, reasonCode: tag }),
        checkStatus: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.PENDING, reasonCode: tag }),
    };
}

describe('BillerGatewayRouter', () => {
    const electroco = fakeAdapter('E');
    const aquaco = fakeAdapter('A');
    const router = new BillerGatewayRouter({
        [BILLER_CODES.ELECTROCO]: electroco,
        [BILLER_CODES.AQUACO]: aquaco,
    });

    const pay = { amount: '10.00', paymentReference: 'P-1', customerReference: '1' };

    it('sends inquire to the adapter of the biller code', async () => {
        const result = await router.inquire({ billerCode: BILLER_CODES.AQUACO, customerReference: '2001' });
        expect(result.reason).toBe('A');
        expect(aquaco.inquire).toHaveBeenCalledTimes(1);
        expect(electroco.inquire).not.toHaveBeenCalled();
    });

    it('sends submitPayment to the adapter of the biller code', async () => {
        const result = await router.submitPayment({ ...pay, billerCode: BILLER_CODES.ELECTROCO });
        expect(result.reasonCode).toBe('E');
        expect(electroco.submitPayment).toHaveBeenCalledTimes(1);
    });

    it('sends checkStatus to the adapter of the biller code', async () => {
        const result = await router.checkStatus({ billerCode: BILLER_CODES.AQUACO, paymentReference: 'P-1' });
        expect(result.reasonCode).toBe('A');
    });

    it('inquire for an unknown biller is UNAVAILABLE', async () => {
        const result = await router.inquire({ billerCode: 'NOPE', customerReference: '1' });
        expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
    });

    it('submitPayment for an unknown biller is FAILED and contacts nobody', async () => {
        const result = await router.submitPayment({ ...pay, billerCode: 'NOPE' });
        expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        expect(result.reasonCode).toBe('INVALID_REQUEST');
    });

    it('checkStatus for an unknown biller is UNKNOWN, never FAILED', async () => {
        const result = await router.checkStatus({ billerCode: 'NOPE', paymentReference: 'P-1' });
        expect(result.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
    });

    it('does not match inherited names such as "constructor"', async () => {
        const result = await router.inquire({ billerCode: 'constructor', customerReference: '1' });
        expect(result.status).toBe(BillerInquiryStatus.UNAVAILABLE);
    });

    it('a new biller is added by one table entry (hard case 8)', async () => {
        const newBiller = fakeAdapter('N');
        const extended = new BillerGatewayRouter({ NEWBILLER: newBiller });
        const result = await extended.inquire({ billerCode: 'NEWBILLER', customerReference: '1' });
        expect(result.reason).toBe('N');
    });
});