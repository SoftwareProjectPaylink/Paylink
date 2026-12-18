import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { BILLER_CONFIG, BillerConfig } from '../biller.config';
import { mapTopupnetError } from '../error-mapping';
import { BillerPaymentOutcome, BillerPaymentResult } from '../models/biller.models';
import { BILLER_RESULT_LISTENER, BillerResultListener } from '../ports/biller-result-listener.port';
import { TOPUPNET_CALLBACK_STORE, TopupnetCallbackStorePort } from './topupnet-callback-store.port';

// What happened to a callback. The controller turns this into an HTTP answer.
export enum CallbackHandling {
    ACCEPTED = 'ACCEPTED',                  // first valid callback: passed to M2
    DUPLICATE = 'DUPLICATE',                // already processed: ignored (hard case 6)
    INVALID_SIGNATURE = 'INVALID_SIGNATURE',// missing or wrong X-Signature: ignored
    INVALID_BODY = 'INVALID_BODY',          // signed correctly but not the expected JSON
}

// The JSON body TopUpNet sends (see mock-contracts.md, section 4).
interface TopupnetCallbackBody {
    reference: string;
    status: 'success' | 'failed';
    reasonCode: string | null;
}

@Injectable()
export class TopupnetCallbackHandler {
    private readonly logger = new Logger(TopupnetCallbackHandler.name);

    // Remembers which references already have a result: reference -> status.
    // In memory only, so it is lost on restart. M2 must ALSO ignore a result
    // for a payment that is already final; that is the permanent protection.
    private readonly processed = new Map<string, string>();

    constructor(
        @Inject(BILLER_CONFIG) private readonly config: BillerConfig,
        @Inject(BILLER_RESULT_LISTENER) private readonly listener: BillerResultListener,
        @Optional() @Inject(TOPUPNET_CALLBACK_STORE) private readonly store?: TopupnetCallbackStorePort,
    ) {}

    // rawBody   = the EXACT text received (not re-created from an object).
    // signature = the value of the X-Signature header (may be missing).
    async handle(rawBody: string, signature: string | undefined): Promise<CallbackHandling> {
        // 1. Authenticity first: never read or trust an unsigned body.
        if (!this.isSignatureValid(rawBody, signature)) {
            this.logger.warn('Callback rejected: invalid or missing signature');
            return CallbackHandling.INVALID_SIGNATURE;
        }

        // 2. Parse and check the shape.
        const body = this.parseBody(rawBody);
        if (!body) {
            return CallbackHandling.INVALID_BODY;
        }

        // 3. Duplicate check: one result per reference, whatever the status.
        //    A second callback (same or different) never reaches M2 again.
        const previous = this.processed.get(body.reference);
        if (previous !== undefined) {
            this.logger.log(`Duplicate callback for ${body.reference} ignored (first was ${previous})`);
            return CallbackHandling.DUPLICATE;
        }
        if (this.store) {
            const reserved = await this.store.reserve(body.reference, body.status);
            if (!reserved) return CallbackHandling.DUPLICATE;
        }
        // Remember BEFORE the await. Two callbacks arriving at the same moment
        // would otherwise both pass the check above.
        this.processed.set(body.reference, body.status);

        // 4. Translate to the common result and hand it to M2.
        try {
            await this.listener.onBillerResult(body.reference, this.toResult(body));
        } catch (error) {
            // M2 failed: forget the reference so TopUpNet's retry (or the
            // re-query scheduler) can try again, then let the error go up.
            this.processed.delete(body.reference);
            if (this.store) await this.store.fail(body.reference);
            throw error;
        }
        if (this.store) await this.store.complete(body.reference, body.status, body);
        return CallbackHandling.ACCEPTED;
    }

    // HMAC-SHA256 of the exact body text, in hex, using the shared secret.
    private isSignatureValid(rawBody: string, signature: string | undefined): boolean {
        if (!signature) {
            return false;
        }
        const expected = createHmac('sha256', this.config.callbackSecret).update(rawBody).digest('hex');
        const expectedBuffer = Buffer.from(expected, 'utf8');
        const givenBuffer = Buffer.from(signature, 'utf8');
        // timingSafeEqual throws if the lengths differ, so compare lengths first.
        if (expectedBuffer.length !== givenBuffer.length) {
            return false;
        }
        // Constant-time comparison: the time taken does not reveal how many
        // characters were correct.
        return timingSafeEqual(expectedBuffer, givenBuffer);
    }

    // Returns the body if it has the expected fields, otherwise null.
    private parseBody(rawBody: string): TopupnetCallbackBody | null {
        try {
            const data = JSON.parse(rawBody) as Partial<TopupnetCallbackBody> | null;
            if (
                data &&
                typeof data.reference === 'string' &&
                data.reference.length > 0 &&
                (data.status === 'success' || data.status === 'failed')
            ) {
                return {
                    reference: data.reference,
                    status: data.status,
                    reasonCode: typeof data.reasonCode === 'string' ? data.reasonCode : null,
                };
            }
            return null;
        } catch {
            return null; // not valid JSON
        }
    }

    // success -> COMPLETED. failed -> FAILED with the common reason code
    // (INVALID_PHONE -> ACCOUNT_NOT_FOUND, REFUSED -> REFUSED_BY_BILLER ...).
    private toResult(body: TopupnetCallbackBody): BillerPaymentResult {
        if (body.status === 'success') {
            return { outcome: BillerPaymentOutcome.COMPLETED };
        }
        const mapped = mapTopupnetError(body.reasonCode ?? undefined);
        return {
            outcome: BillerPaymentOutcome.FAILED,
            reasonCode: mapped.reasonCode,
            reasonMessage: mapped.reasonMessage,
        };
    }
}