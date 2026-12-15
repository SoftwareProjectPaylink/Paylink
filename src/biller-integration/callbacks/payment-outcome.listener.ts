import { Inject, Injectable } from '@nestjs/common';
import {
    PAYMENT_COMMANDS_PORT,
    PaymentCommandsPort,
} from '../../modules/payment-processing/domain/ports/payment-commands.port';
import { BillerPaymentResult } from '../models/biller.models';
import { BillerResultListener } from '../ports/biller-result-listener.port';

// The real listener: hands a final biller result (from a TopUpNet callback) to M2's payment
// processing, which moves the payment state and the wallet hold (capture or release).
// It uses M2's public port only, never PaymentProcessing or the database.
@Injectable()
export class PaymentOutcomeBillerResultListener implements BillerResultListener {
    constructor(@Inject(PAYMENT_COMMANDS_PORT) private readonly payments: PaymentCommandsPort) {}

    async onBillerResult(paymentReference: string, result: BillerPaymentResult): Promise<void> {
        // Errors go up on purpose: the callback handler then forgets the reference, so a
        // retry (TopUpNet's or the re-query scheduler's) can be applied again.
        await this.payments.applyBillerOutcome(paymentReference, result);
    }
}
