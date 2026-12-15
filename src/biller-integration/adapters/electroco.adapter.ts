import { BillerGatewayPort } from '../ports/biller-gateway.port';
import {
    BillerInquiryRequest,
    BillerInquiryResult,
    BillerInquiryStatus,
    BillerPaymentOutcome,
    BillerPaymentRequest,
    BillerPaymentResult,
    BillerStatusRequest,
} from '../models/biller.models';
import { BillerConfig } from '../biller.config';
import { BILLER_REASON_CODES, mapElectrocoError } from '../error-mapping';
import { requestSignal } from '../request-signal.util';

// Adapter for the ElectroCo biller (REST + JSON).
// It turns the port's three calls into HTTP requests to ElectroCo and turns
// ElectroCo's answers into PayLink's common results. The rest of the app only
// knows BillerGatewayPort, never this class.
export class ElectrocoAdapter implements BillerGatewayPort {
    // The URL and timeout come from outside, so tests can use a fake address.
    constructor(private readonly config: BillerConfig) {}

    // inquire: "how much does this meter owe?"  ->  GET /bills/{meterNumber}
    // No money moves here, so any problem just means UNAVAILABLE.
    async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
        try {
            const response = await fetch(
                `${this.config.electrocoUrl}/bills/${encodeURIComponent(request.customerReference)}`,
                { signal: requestSignal(this.config.timeoutMs, request.signal) }, // stop on our timeout or the caller's cancel
            );

            if (response.status === 200) {
                // ElectroCo v1 sends a JSON number (250). The port wants text with 2 decimals.
                const body = (await response.json()) as { amount: number };
                return {
                    status: BillerInquiryStatus.FOUND,
                    amountDue: Number(body.amount).toFixed(2),
                };
            }
            if (response.status === 404) {
                return { status: BillerInquiryStatus.NOT_FOUND, reason: 'METER_NOT_FOUND' };
            }
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' }; // 500, etc.
        } catch {
            // Network error or timeout (fetch threw).
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        }
    }

    // submitPayment: "pay this bill"  ->  POST /payments
    // If we are not sure what happened the answer is UNKNOWN, never FAILED:
    // ElectroCo may have processed the payment, and a refund would lose money twice.
    async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
        try {
            const response = await fetch(`${this.config.electrocoUrl}/payments`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    meterNumber: request.customerReference,
                    amount: Number(request.amount), // v1 wants a number; the only place we convert
                    reference: request.paymentReference,
                }),
                signal: requestSignal(this.config.timeoutMs, request.signal),
            });

            if (response.status === 200) {
                const body = (await response.json()) as { transactionId: string };
                return {
                    outcome: BillerPaymentOutcome.COMPLETED,
                    billerTransactionId: body.transactionId,
                };
            }
            if (response.status === 422) {
                // A clear refusal: translate ElectroCo's code into the common reason code.
                const body = (await response.json()) as { errorCode?: string };
                const mapped = mapElectrocoError(body.errorCode);
                return {
                    outcome: BillerPaymentOutcome.FAILED,
                    reasonCode: mapped.reasonCode,
                    reasonMessage: mapped.reasonMessage,
                };
            }
            return this.unknownResult(); // 500 or anything unexpected
        } catch {
            return this.unknownResult(); // network error or timeout
        }
    }

    // checkStatus: "what happened to this payment?"  ->  GET /payments/{reference}
    // Used by the re-query scheduler after an UNKNOWN result.
    async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
        try {
            const response = await fetch(
                `${this.config.electrocoUrl}/payments/${encodeURIComponent(request.paymentReference)}`,
                { signal: requestSignal(this.config.timeoutMs, request.signal) },
            );

            if (response.status === 200) {
                const body = (await response.json()) as { status?: string };
                if (body.status === 'PAID') {
                    return { outcome: BillerPaymentOutcome.COMPLETED };
                }
                if (body.status === 'REFUSED') {
                    return {
                        outcome: BillerPaymentOutcome.FAILED,
                        reasonCode: BILLER_REASON_CODES.REFUSED_BY_BILLER,
                        reasonMessage: 'The biller refused the payment.',
                    };
                }
            }
            // 404 (no record), other statuses or unexpected content:
            // we do not know the real result, so we must not say FAILED.
            return this.unknownResult();
        } catch {
            return this.unknownResult();
        }
    }

    // One place for "we could not get a clear answer", used by submitPayment and checkStatus.
    private unknownResult(): BillerPaymentResult {
        return {
            outcome: BillerPaymentOutcome.UNKNOWN,
            reasonCode: BILLER_REASON_CODES.BILLER_UNAVAILABLE,
            reasonMessage: 'No clear answer from the biller. The payment will be re-checked later.',
        };
    }
}