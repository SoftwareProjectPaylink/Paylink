import {
  BillerInquiryStatus,
  BillerPaymentOutcome,
} from '../models/biller.models';
import { BillerGatewayPort } from '../ports/biller-gateway.port';
import { TimeoutBillerGateway } from './timeout-biller-gateway';

describe('TimeoutBillerGateway', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns UNKNOWN and aborts a payment call at the configured deadline', async () => {
    jest.useFakeTimers();
    const gateway: BillerGatewayPort = {
      inquire: jest.fn(),
      submitPayment: jest.fn(({ signal }) => new Promise(resolve => {
        const timer = setTimeout(
          () => resolve({ outcome: BillerPaymentOutcome.COMPLETED }),
          12_000,
        );
        signal?.addEventListener('abort', () => clearTimeout(timer), { once: true });
      })),
      checkStatus: jest.fn(),
    };
    const timedGateway = new TimeoutBillerGateway(gateway, 10);
    let resolved = false;
    const result = timedGateway.submitPayment({
      amount: '100.00',
      billerCode: 'ELECTROCO',
      paymentReference: 'payment-1',
      customerReference: 'meter-1',
    }).then(value => {
      resolved = true;
      return value;
    });

    await jest.advanceTimersByTimeAsync(9_999);
    expect(resolved).toBe(false);
    await jest.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toMatchObject({
      outcome: BillerPaymentOutcome.UNKNOWN,
      reasonCode: 'TIMEOUT',
    });
    expect(gateway.submitPayment).toHaveBeenCalledWith(expect.objectContaining({
      signal: expect.objectContaining({ aborted: true }),
    }));
  });

  it('returns an unavailable inquiry result on timeout', async () => {
    jest.useFakeTimers();
    const gateway: BillerGatewayPort = {
      inquire: jest.fn(({ signal }) => new Promise(resolve => {
        const timer = setTimeout(() => resolve({
          status: BillerInquiryStatus.FOUND,
          amountDue: '100.00',
        }), 12_000);
        signal?.addEventListener('abort', () => clearTimeout(timer), { once: true });
      })),
      submitPayment: jest.fn(),
      checkStatus: jest.fn(),
    };
    const result = new TimeoutBillerGateway(gateway, 10).inquire({
      billerCode: 'ELECTROCO',
      customerReference: 'meter-1',
    });

    await jest.advanceTimersByTimeAsync(10_000);

    await expect(result).resolves.toEqual({
      status: BillerInquiryStatus.UNAVAILABLE,
      reason: 'Biller inquiry timed out',
    });
  });
});
