import {
  BillerInquiryResult,
  BillerInquiryStatus,
  BillerInquiryRequest,
  BillerPaymentOutcome,
  BillerPaymentRequest,
  BillerPaymentResult,
  BillerStatusRequest,
} from '../models/biller.models';
import { BillerGatewayPort } from '../ports/biller-gateway.port';

export class TimeoutBillerGateway implements BillerGatewayPort {
  private readonly timeoutMs: number;

  constructor(private readonly gateway: BillerGatewayPort, timeoutSeconds: number,
    private readonly configuredSeconds?: () => Promise<number>) {
    if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 1 ||
        timeoutSeconds > Math.floor(2_147_483_647 / 1000)) {
      throw new Error('Biller timeout must be a positive whole number of seconds');
    }
    this.timeoutMs = timeoutSeconds * 1000;
  }

  inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
    return this.withTimeout<BillerInquiryResult>(
      signal => this.gateway.inquire({ ...request, signal }),
      () => ({ status: BillerInquiryStatus.UNAVAILABLE, reason: 'Biller inquiry timed out' }),
    );
  }

  submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
    return this.withTimeout<BillerPaymentResult>(
      signal => this.gateway.submitPayment({ ...request, signal }),
      () => ({
        outcome: BillerPaymentOutcome.UNKNOWN,
        reasonCode: 'TIMEOUT',
        reasonMessage: 'Biller payment outcome is unknown because the request timed out',
      }),
    );
  }

  checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
    return this.withTimeout<BillerPaymentResult>(
      signal => this.gateway.checkStatus({ ...request, signal }),
      () => ({
        outcome: BillerPaymentOutcome.UNKNOWN,
        reasonCode: 'TIMEOUT',
        reasonMessage: 'Biller status is unknown because the request timed out',
      }),
    );
  }

  private async withTimeout<T>(operation: (signal: AbortSignal) => Promise<T>, onTimeout: () => T): Promise<T> {
    const timeoutMs = this.configuredSeconds ? (await this.configuredSeconds()) * 1000 : this.timeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 2147483647) {
      throw new Error('Invalid configured biller timeout');
    }
    const controller = new AbortController();
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (work: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        work();
      };
      const timer = setTimeout(() => {
        controller.abort();
        finish(() => resolve(onTimeout()));
      }, timeoutMs);

      try {
        operation(controller.signal).then(
          result => finish(() => resolve(result)),
          error => finish(() => reject(error)),
        );
      } catch (error) {
        finish(() => reject(error));
      }
    });
  }
}
