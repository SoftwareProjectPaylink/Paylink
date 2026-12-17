import { BillerPaymentOutcome } from '../models/biller.models';
import { RequeryPaymentStatusCommand } from './requery-payment-status.command';

describe('RequeryPaymentStatusCommand', () => {
  it('asks the gateway for the status of the given payment and returns its answer', async () => {
    const answer = { outcome: BillerPaymentOutcome.COMPLETED };
    const gateway = { checkStatus: jest.fn().mockResolvedValue(answer) };
    const command = new RequeryPaymentStatusCommand(gateway, 'ELECTROCO', 'payment-1');

    const result = await command.execute();

    expect(gateway.checkStatus).toHaveBeenCalledTimes(1);
    expect(gateway.checkStatus).toHaveBeenCalledWith({
      billerCode: 'ELECTROCO',
      paymentReference: 'payment-1',
    });
    expect(result).toBe(answer);
  });

  it('does nothing until execute is called', () => {
    const gateway = { checkStatus: jest.fn() };

    new RequeryPaymentStatusCommand(gateway, 'AQUACO', 'payment-2');

    expect(gateway.checkStatus).not.toHaveBeenCalled();
  });

  it('can be executed again and asks the biller again each time', async () => {
    const gateway = {
      checkStatus: jest.fn().mockResolvedValue({ outcome: BillerPaymentOutcome.UNKNOWN }),
    };
    const command = new RequeryPaymentStatusCommand(gateway, 'TOPUPNET', 'payment-3');

    await command.execute();
    await command.execute();

    expect(gateway.checkStatus).toHaveBeenCalledTimes(2);
  });

  it('passes a gateway error to the caller instead of hiding it', async () => {
    const gateway = { checkStatus: jest.fn().mockRejectedValue(new Error('network down')) };
    const command = new RequeryPaymentStatusCommand(gateway, 'ELECTROCO', 'payment-4');

    await expect(command.execute()).rejects.toThrow('network down');
  });

  it('describes itself for log lines', () => {
    const command = new RequeryPaymentStatusCommand({ checkStatus: jest.fn() }, 'ELECTROCO', 'payment-1');

    expect(command.describe()).toBe('RequeryPaymentStatus ELECTROCO payment-1');
  });
});
