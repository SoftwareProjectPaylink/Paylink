import { Injectable } from '@nestjs/common';
import { PaymentCommandsPort } from '../domain/ports/payment-commands.port';
import { BillerPaymentResult } from '../../../biller-integration/models/biller.models';
import { PaymentRecord } from '../domain/payment.types';
import { PaymentProcessing } from './payment-processing';

@Injectable()
export class PaymentCommands implements PaymentCommandsPort {
  constructor(private readonly processing: PaymentProcessing) {}

  applyBillerOutcome(reference: string, result: BillerPaymentResult): Promise<PaymentRecord> {
    return this.processing.applyOutcome(reference, result);
  }
}
