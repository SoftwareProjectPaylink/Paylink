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
import { BILLER_REASON_CODES, mapAquacoError } from '../error-mapping';
import { escapeXml, getTag } from '../xml.util';
import { requestSignal } from '../request-signal.util';

// Adapter for the AquaCo biller (XML over HTTP, SOAP style).
// Differences from ElectroCo:
//  - every request is a POST to /service, and the first XML element is the action;
//  - every answer is HTTP 200, and errors are inside the XML (<ErrorCode>);
//  - amounts are already text with 2 decimals, so no number conversion is needed.
export class AquacoAdapter implements BillerGatewayPort {
    constructor(private readonly config: BillerConfig) {}

    // inquire: "how much does this account owe?"  ->  <GetBill>
    // No money moves, so any problem just means UNAVAILABLE.
    async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
        try {
            const xml = await this.send(
                `<GetBill><AccountNo>${escapeXml(request.customerReference)}</AccountNo></GetBill>`,
                request.signal,
            );

            const billAmount = getTag(xml, 'BillAmount');
            if (billAmount !== undefined) {
                return { status: BillerInquiryStatus.FOUND, amountDue: billAmount };
            }
            if (getTag(xml, 'ErrorCode') === 'E101') {
                return { status: BillerInquiryStatus.NOT_FOUND, reason: 'E101' };
            }
            // Another error code, or an answer we do not understand.
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        } catch {
            // HTTP error, network error or timeout.
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        }
    }

    // submitPayment: "pay this bill"  ->  <PayBill>
    // A clear <ErrorCode> means AquaCo refused, so FAILED is safe.
    // Anything unclear is UNKNOWN: AquaCo may have processed the payment,
    // and refunding the customer would lose money twice.
    async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
        try {
            const xml = await this.send(
                '<PayBill>' +
                    `<AccountNo>${escapeXml(request.customerReference)}</AccountNo>` +
                    `<PaymentAmount>${escapeXml(request.amount)}</PaymentAmount>` +
                    `<PaymentRef>${escapeXml(request.paymentReference)}</PaymentRef>` +
                    '</PayBill>',
                request.signal,
            );

            if (getTag(xml, 'Result') === 'OK') {
                return {
                    outcome: BillerPaymentOutcome.COMPLETED,
                    billerTransactionId: getTag(xml, 'ReceiptNo'),
                };
            }
            const errorCode = getTag(xml, 'ErrorCode');
            if (errorCode !== undefined) {
                // Translate AquaCo's code (E101, E102...) into the common reason code.
                const mapped = mapAquacoError(errorCode);
                return {
                    outcome: BillerPaymentOutcome.FAILED,
                    reasonCode: mapped.reasonCode,
                    reasonMessage: mapped.reasonMessage,
                };
            }
            // Neither Result nor ErrorCode: we cannot trust this answer.
            return this.unknownResult();
        } catch {
            return this.unknownResult(); // HTTP error, network error or timeout
        }
    }

    // checkStatus: "what happened to this payment?"  ->  <GetPaymentStatus>
    // Used by the re-query scheduler after an UNKNOWN result.
    async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
        try {
            const xml = await this.send(
                `<GetPaymentStatus><PaymentRef>${escapeXml(request.paymentReference)}</PaymentRef></GetPaymentStatus>`,
                request.signal,
            );

            const result = getTag(xml, 'Result');
            if (result === 'OK') {
                return { outcome: BillerPaymentOutcome.COMPLETED };
            }
            if (result === 'FAILED') {
                return {
                    outcome: BillerPaymentOutcome.FAILED,
                    reasonCode: BILLER_REASON_CODES.REFUSED_BY_BILLER,
                    reasonMessage: 'The biller refused the payment.',
                };
            }
            // NOT_FOUND, an error code, or anything else: we do not know, so never FAILED.
            return this.unknownResult();
        } catch {
            return this.unknownResult();
        }
    }

    // Sends one XML message to AquaCo and returns the answer as text.
    // It throws when there is no usable answer (non-200 status, network error or
    // timeout), so each method can handle all of them in one catch.
    private async send(body: string, callerSignal?: AbortSignal): Promise<string> {
        const response = await fetch(`${this.config.aquacoUrl}/service`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/xml' },
            body,
            signal: requestSignal(this.config.timeoutMs, callerSignal), // our timeout or the caller's cancel
        });
        if (response.status !== 200) {
            throw new Error(`AquaCo answered HTTP ${response.status}`);
        }
        return await response.text();
    }

    // One place for "we could not get a clear answer".
    private unknownResult(): BillerPaymentResult {
        return {
            outcome: BillerPaymentOutcome.UNKNOWN,
            reasonCode: BILLER_REASON_CODES.BILLER_UNAVAILABLE,
            reasonMessage: 'No clear answer from the biller. The payment will be re-checked later.',
        };
    }
}