import { BillerPaymentResult } from '../../../../biller-integration/models/biller.models';
import { PaymentRecord } from '../payment.types';

export const PAYMENT_COMMANDS_PORT = Symbol('PAYMENT_COMMANDS_PORT');

export interface PaymentCommandsPort {
  applyBillerOutcome(reference: string, result: BillerPaymentResult): Promise<PaymentRecord>;
}
