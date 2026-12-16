import { PaymentCommandsPort } from '../../modules/payment-processing/domain/ports/payment-commands.port';
import { BillerPaymentOutcome } from '../models/biller.models';
import { PaymentOutcomeBillerResultListener } from './payment-outcome.listener';

describe('PaymentOutcomeBillerResultListener', () => {
    function setup() {
        const applyBillerOutcome = jest.fn().mockResolvedValue({});
        const port: PaymentCommandsPort = { applyBillerOutcome };
        return { applyBillerOutcome, listener: new PaymentOutcomeBillerResultListener(port) };
    }

    it('passes the reference and the result to M2 unchanged', async () => {
        const { applyBillerOutcome, listener } = setup();
        const result = { outcome: BillerPaymentOutcome.COMPLETED };

        await listener.onBillerResult('PAY-1', result);

        expect(applyBillerOutcome).toHaveBeenCalledTimes(1);
        expect(applyBillerOutcome).toHaveBeenCalledWith('PAY-1', result);
    });

    it('passes a FAILED result with its reason', async () => {
        const { applyBillerOutcome, listener } = setup();
        const result = { outcome: BillerPaymentOutcome.FAILED, reasonCode: 'REFUSED_BY_BILLER', reasonMessage: 'No' };

        await listener.onBillerResult('PAY-2', result);

        expect(applyBillerOutcome).toHaveBeenCalledWith('PAY-2', result);
    });

    it('lets M2 errors go up, so the callback handler can allow a retry', async () => {
        const { applyBillerOutcome, listener } = setup();
        applyBillerOutcome.mockRejectedValue(new Error('Payment not found'));

        await expect(
            listener.onBillerResult('PAY-3', { outcome: BillerPaymentOutcome.COMPLETED }),
        ).rejects.toThrow('Payment not found');
    });
});
