import Decimal from 'decimal.js';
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
import { ElectrocoOptions, loadElectrocoOptions, signElectrocoRequest } from './electroco.signing';

// Adapter for the ElectroCo biller, API v2 (REST + JSON, signed requests, amounts in piasters).
// It turns the port's three calls into HTTP requests to ElectroCo and turns
// ElectroCo's answers into PayLink's common results. The rest of the app only
// knows BillerGatewayPort, never this class: the v1 -> v2 change stays in this file,
// in electroco.signing.ts and in the ElectroCo mock.
//
// What changed from v1:
//  - field names (meterNo, amountPiasters, paymentRef, txnId);
//  - amounts are WHOLE PIASTERS (1 pound = 100 piasters). The port still speaks pounds as text,
//    so payment processing and the other modules do not change;
//  - every request carries X-Timestamp and X-Signature (see electroco.signing.ts).
export class ElectrocoAdapter implements BillerGatewayPort {
    // The options default to the environment, so the factory still calls `new ElectrocoAdapter(config)`.
    constructor(
        private readonly config: BillerConfig,
        private readonly options: ElectrocoOptions = loadElectrocoOptions(),
    ) {}

    // inquire: "how much does this meter owe?"  ->  GET /bills/{meterNumber}
    // No money moves here, so any problem just means UNAVAILABLE.
    async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
        try {
            const response = await this.send(
                'GET',
                `/bills/${encodeURIComponent(request.customerReference)}`,
                undefined,
                request.signal,
            );

            if (response.status === 200) {
                const body = (await response.json()) as { amountPiasters?: unknown };
                const pounds = this.piastersToPounds(body.amountPiasters);
                if (pounds !== undefined) {
                    return { status: BillerInquiryStatus.FOUND, amountDue: pounds };
                }
                return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
            }
            if (response.status === 404) {
                return { status: BillerInquiryStatus.NOT_FOUND, reason: 'METER_NOT_FOUND' };
            }
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' }; // 401, 500, etc.
        } catch {
            // Network error or timeout (fetch threw).
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'BILLER_UNAVAILABLE' };
        }
    }

    // submitPayment: "pay this bill"  ->  POST /payments
    // If we are not sure what happened the answer is UNKNOWN, never FAILED:
    // ElectroCo may have processed the payment, and a refund would lose money twice.
    async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
        // Convert BEFORE sending. An amount that is not a whole number of piasters (for example
        // 10.005) cannot be paid, and nothing was sent, so FAILED is safe here.
        const piasters = this.poundsToPiasters(request.amount);
        if (piasters === undefined) {
            return {
                outcome: BillerPaymentOutcome.FAILED,
                reasonCode: BILLER_REASON_CODES.INVALID_AMOUNT,
                reasonMessage: 'The amount cannot be expressed in whole piasters.',
            };
        }

        try {
            const response = await this.send(
                'POST',
                '/payments',
                {
                    meterNo: request.customerReference,
                    amountPiasters: piasters, // a whole number of piasters, never a fraction
                    paymentRef: request.paymentReference,
                },
                request.signal,
            );

            if (response.status === 200) {
                const body = (await response.json()) as { status?: unknown; txnId?: unknown };
                if (body?.status !== 'PAID' || typeof body.txnId !== 'string' || !body.txnId.trim()) {
                    return this.unknownResult();
                }
                return {
                    outcome: BillerPaymentOutcome.COMPLETED,
                    billerTransactionId: body.txnId,
                };
            }
            if (response.status === 401) {
                // ElectroCo rejected our signature before processing anything, so no money moved:
                // FAILED is safe. It is a configuration problem (wrong ELECTROCO_API_SECRET or clock).
                return {
                    outcome: BillerPaymentOutcome.FAILED,
                    reasonCode: BILLER_REASON_CODES.INVALID_REQUEST,
                    reasonMessage: 'ElectroCo rejected the request signature.',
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

    // checkStatus: "what happened to this payment?"  ->  GET /payments/{paymentRef}
    // Used by the re-query scheduler after an UNKNOWN result.
    async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
        try {
            const response = await this.send(
                'GET',
                `/payments/${encodeURIComponent(request.paymentReference)}`,
                undefined,
                request.signal,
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
            // 401, 404 (no record), other statuses or unexpected content:
            // we do not know the real result, so we must not say FAILED.
            return this.unknownResult();
        } catch {
            return this.unknownResult();
        }
    }

    // Sends one signed request. The signature covers the exact body text that is sent.
    private send(
        method: 'GET' | 'POST',
        path: string,
        payload: object | undefined,
        callerSignal?: AbortSignal,
    ): Promise<Response> {
        const url = new URL(`${this.config.electrocoUrl}${path}`);
        const bodyText = payload === undefined ? '' : JSON.stringify(payload);
        const timestamp = String(this.options.now());
        const signature = signElectrocoRequest(
            this.options.signingSecret,
            timestamp,
            method,
            url.pathname + url.search,
            bodyText,
        );
        return fetch(url, {
            method,
            headers: {
                'X-Timestamp': timestamp,
                'X-Signature': signature,
                ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            body: payload === undefined ? undefined : bodyText,
            signal: callerSignal, // TimeoutBillerGateway aborts this when its timeout fires
        });
    }

    // "250.00" pounds -> 25000 piasters. Exact decimal arithmetic, never floating point.
    // Returns undefined when the text is not a number or has fractions of a piaster.
    private poundsToPiasters(pounds: string): number | undefined {
        try {
            const piasters = new Decimal(pounds).mul(100);
            if (!piasters.isInteger() || piasters.lte(0) || piasters.gt(Number.MAX_SAFE_INTEGER)) {
                return undefined;
            }
            return piasters.toNumber(); // a whole number below 2^53, so exact
        } catch {
            return undefined; // not a decimal number
        }
    }

    // 25000 piasters -> "250.00" pounds (text with 2 decimals, as the port wants).
    private piastersToPounds(piasters: unknown): string | undefined {
        if (typeof piasters !== 'number' || !Number.isSafeInteger(piasters) || piasters < 0) {
            return undefined;
        }
        return new Decimal(piasters).div(100).toFixed(2);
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
