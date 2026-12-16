import {
  BillerPaymentResult,
} from '../models/biller.models';
import { BillerGatewayPort } from '../ports/biller-gateway.port';
import { BillerCommand } from './biller-command';

// COMMAND: "ask this biller what happened to this payment".
//
// Used for payments in the Unknown state (the biller did not answer in
// time). The retry worker (re-query after 1, 5 and 15 minutes) builds one
// command per due payment and calls execute().
//
// Why an object and not a plain call to checkStatus?
//  - the question (biller + payment reference) is stored in one place,
//  - it can be logged, tested and replaced without changing the worker,
//  - the worker no longer needs to know how the biller is asked.
//
// Only the gateway's checkStatus is needed, so we ask for just that part of
// the port. Tests can then pass a tiny fake.
export class RequeryPaymentStatusCommand implements BillerCommand<BillerPaymentResult> {
  readonly name = 'RequeryPaymentStatus';

  constructor(
    private readonly gateway: Pick<BillerGatewayPort, 'checkStatus'>,
    private readonly billerCode: string,
    private readonly paymentReference: string,
  ) {}

  // Text for log lines, for example "RequeryPaymentStatus ELECTROCO payment-1".
  describe(): string {
    return `${this.name} ${this.billerCode} ${this.paymentReference}`;
  }

  // Asks the biller for the current status and returns the common result.
  // Errors are NOT caught here: the worker already logs them and keeps the
  // payment Unknown, so the command stays simple.
  execute(): Promise<BillerPaymentResult> {
    return this.gateway.checkStatus({
      billerCode: this.billerCode,
      paymentReference: this.paymentReference,
    });
  }
}
