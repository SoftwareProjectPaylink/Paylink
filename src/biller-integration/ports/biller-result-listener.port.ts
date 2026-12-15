import { BillerPaymentResult } from '../models/biller.models';

// What M2 (payments) must implement to receive a final biller result
// that arrived by callback. The handler calls it ONCE per payment reference.
export interface BillerResultListener {
    onBillerResult(paymentReference: string, result: BillerPaymentResult): Promise<void>;
}

// Token used by Nest's dependency injection (same idea as BILLER_GATEWAY).
export const BILLER_RESULT_LISTENER = Symbol('BILLER_RESULT_LISTENER');