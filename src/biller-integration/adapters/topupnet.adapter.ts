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
import { BILLER_REASON_CODES, mapTopupnetError } from '../error-mapping';
import { requestSignal } from '../request-signal.util';

// Adapter for TopUpNet (REST + JSON, asynchronous).
// Key difference: submitPayment never gets the final result. TopUpNet answers
// 202 "accepted", so we return PENDING. The real result arrives later by
// callback (step 4.4) or by checkStatus (the re-query scheduler).
export class TopupnetAdapter implements BillerGatewayPort {
    // callbackUrl = the PayLink address TopUpNet will call with the result.
    constructor(
        private readonly config: BillerConfig,
        private readonly callbackUrl: string = 'http://app:3000/biller-callbacks/topupnet',
    ) {}

    // inquire: TopUpNet has no bill, so this only checks the phone number.
    // 200 {valid:true} -> FOUND (no amountDue); 404 -> NOT_FOUND.
    async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
        try {
            const response = await fetch(
                `${this.config.topupnetUrl}/subscribers/${encodeURIComponent(request.customerReference)}`,
                { signal: requestSignal(this.config.timeoutMs, request.signal) },
            );
            if (response.status === 200) {
                return { status: BillerInquiryStatus.FOUND };
            }
            if (response.status === 404) {
                return { status: BillerInquiryStatus.NOT_FOUND, reason: 'INVALID_PHONE' };
            }
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        } catch {
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        }
    }

    // submitPayment: POST /topups.
    //   202 -> PENDING (accepted, result comes later)
    //   422 -> FAILED (malformed request, clearly not processed)
    //   anything else, timeout or network error -> UNKNOWN, never FAILED.
    async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
        try {
            const response = await fetch(`${this.config.topupnetUrl}/topups`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    phone: request.customerReference,
                    amount: request.amount, // TopUpNet takes the amount as text, so no conversion
                    reference: request.paymentReference,
                    callbackUrl: this.callbackUrl,
                }),
                signal: requestSignal(this.config.timeoutMs, request.signal),
            });

            if (response.status === 202) {
                const body = (await response.json()) as { topupId?: string };
                return {
                    outcome: BillerPaymentOutcome.PENDING,
                    billerTransactionId: body.topupId,
                };
            }
            if (response.status === 422) {
                const body = (await response.json()) as { errorCode?: string };
                const mapped = mapTopupnetError(body.errorCode);
                return {
                    outcome: BillerPaymentOutcome.FAILED,
                    reasonCode: mapped.reasonCode,
                    reasonMessage: mapped.reasonMessage,
                };
            }
            return this.unknownResult();
        } catch {
            return this.unknownResult();
        }
    }

    // checkStatus: GET /topups/{reference}.
    //   SUCCESS -> COMPLETED, FAILED -> FAILED, PENDING -> PENDING,
    //   404 or anything else -> UNKNOWN (we do not know, so never FAILED).
    async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
        try {
            const response = await fetch(
                `${this.config.topupnetUrl}/topups/${encodeURIComponent(request.paymentReference)}`,
                { signal: requestSignal(this.config.timeoutMs, request.signal) },
            );
            if (response.status === 200) {
                const body = (await response.json()) as { status?: string };
                if (body.status === 'SUCCESS') {
                    return { outcome: BillerPaymentOutcome.COMPLETED };
                }
                if (body.status === 'FAILED') {
                    return {
                        outcome: BillerPaymentOutcome.FAILED,
                        reasonCode: BILLER_REASON_CODES.REFUSED_BY_BILLER,
                        reasonMessage: 'The biller refused the top-up.',
                    };
                }
                if (body.status === 'PENDING') {
                    return { outcome: BillerPaymentOutcome.PENDING };
                }
            }
            return this.unknownResult();
        } catch {
            return this.unknownResult();
        }
    }

    private unknownResult(): BillerPaymentResult {
        return {
            outcome: BillerPaymentOutcome.UNKNOWN,
            reasonCode: BILLER_REASON_CODES.BILLER_UNAVAILABLE,
            reasonMessage: 'No clear answer from the biller. The payment will be re-checked later.',
        };
    }
}