// Hard case 8 of the brief: a new biller must be added with only a new integration and configuration;
// existing modules stay unchanged.
//
// "NetCo" below is a made-up fourth biller. Everything the test needs from the system is the public
// BillerGatewayPort: the same port payment processing already uses. Nothing in payment processing,
// fees, wallet or the other adapters is touched to make NetCo work.

import { BillerGatewayRouter } from './biller-gateway.factory';
import { TimeoutBillerGateway } from './adapters/timeout-biller-gateway';
import {
    BillerInquiryStatus,
    BillerPaymentOutcome,
    BillerPaymentRequest,
} from './models/biller.models';
import { BillerGatewayPort } from './ports/biller-gateway.port';

function recordingAdapter(tag: string): jest.Mocked<BillerGatewayPort> {
    return {
        inquire: jest.fn().mockResolvedValue({ status: BillerInquiryStatus.FOUND, amountDue: '10.00', reason: tag }),
        submitPayment: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED, reasonCode: tag }),
        checkStatus: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.COMPLETED, reasonCode: tag }),
    };
}

const payment = (billerCode: string): BillerPaymentRequest => ({
    billerCode,
    amount: '10.00',
    paymentReference: 'P-1',
    customerReference: '1',
});

describe('adding a new biller (hard case 8)', () => {
    it('the new biller works and the existing billers still reach their own adapters', async () => {
        const electroco = recordingAdapter('ELECTRO');
        const aquaco = recordingAdapter('AQUA');
        const netco = recordingAdapter('NET');
        // Before: two billers. After: one more table entry. No other line changes.
        const gateway = new BillerGatewayRouter({ ELECTROCO: electroco, AQUACO: aquaco, NETCO: netco });

        expect((await gateway.submitPayment(payment('NETCO'))).reasonCode).toBe('NET');
        expect((await gateway.submitPayment(payment('ELECTROCO'))).reasonCode).toBe('ELECTRO');
        expect((await gateway.submitPayment(payment('AQUACO'))).reasonCode).toBe('AQUA');

        expect(netco.submitPayment).toHaveBeenCalledTimes(1);
        expect(electroco.submitPayment).toHaveBeenCalledTimes(1);
        expect(aquaco.submitPayment).toHaveBeenCalledTimes(1);
    });

    it('the new biller gets the 10-second rule for free: a hanging NetCo is Unknown, never Failed', async () => {
        jest.useFakeTimers();
        try {
            const hangingNetco: BillerGatewayPort = {
                inquire: jest.fn(),
                submitPayment: jest.fn(() => new Promise(() => undefined)), // never answers
                checkStatus: jest.fn(),
            };
            // The same wrapper that createBillerGateway puts around every biller: no NetCo-specific code.
            const gateway = new TimeoutBillerGateway(new BillerGatewayRouter({ NETCO: hangingNetco }), 10);

            const result = gateway.submitPayment(payment('NETCO'));
            await jest.advanceTimersByTimeAsync(10_000);

            await expect(result).resolves.toMatchObject({
                outcome: BillerPaymentOutcome.UNKNOWN,
                reasonCode: 'TIMEOUT',
            });
        } finally {
            jest.useRealTimers();
        }
    });

    it('a biller that is not registered is still refused safely', async () => {
        const gateway = new BillerGatewayRouter({ ELECTROCO: recordingAdapter('E') });

        const result = await gateway.submitPayment(payment('NETCO'));

        expect(result.outcome).toBe(BillerPaymentOutcome.FAILED); // nothing was contacted, so FAILED is safe
        expect(result.reasonCode).toBe('INVALID_REQUEST');
    });
});
