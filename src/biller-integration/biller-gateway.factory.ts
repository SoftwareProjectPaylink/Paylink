import { AquacoAdapter } from './adapters/aquaco.adapter';
import { TimeoutBillerGateway } from './adapters/timeout-biller-gateway';
import { ElectrocoAdapter } from './adapters/electroco.adapter';
import { TopupnetAdapter } from './adapters/topupnet.adapter';
import { BillerConfig } from './biller.config';
import { BILLER_CODES } from './biller.constants';
import { BILLER_REASON_CODES } from './error-mapping';
import {
    BillerInquiryRequest,
    BillerInquiryResult,
    BillerInquiryStatus,
    BillerPaymentOutcome,
    BillerPaymentRequest,
    BillerPaymentResult,
    BillerStatusRequest,
} from './models/biller.models';
import { BillerGatewayPort } from './ports/biller-gateway.port';

// One gateway that M2 talks to. It looks at billerCode and delegates
// to the adapter registered for that code (Router / Factory pattern).
export class BillerGatewayRouter implements BillerGatewayPort {
    // billerCode -> adapter. To add a new biller, add one entry here.
    constructor(private readonly adapters: Record<string, BillerGatewayPort>) {}

    async inquire(request: BillerInquiryRequest): Promise<BillerInquiryResult> {
        const adapter = this.find(request.billerCode);
        if (!adapter) {
            // Nothing was sent anywhere, so this is a plain "cannot serve".
            return { status: BillerInquiryStatus.UNAVAILABLE, reason: 'UNKNOWN_BILLER' };
        }
        return adapter.inquire(request);
    }

    async submitPayment(request: BillerPaymentRequest): Promise<BillerPaymentResult> {
        const adapter = this.find(request.billerCode);
        if (!adapter) {
            // No biller was contacted, so no money can have moved there.
            // FAILED is safe here (unlike a timeout, which must be UNKNOWN).
            return {
                outcome: BillerPaymentOutcome.FAILED,
                reasonCode: BILLER_REASON_CODES.INVALID_REQUEST,
                reasonMessage: `Unknown biller code: ${request.billerCode}`,
            };
        }
        return adapter.submitPayment(request);
    }

    async checkStatus(request: BillerStatusRequest): Promise<BillerPaymentResult> {
        const adapter = this.find(request.billerCode);
        if (!adapter) {
            // We cannot ask anyone, so we do not know: UNKNOWN, never FAILED.
            return {
                outcome: BillerPaymentOutcome.UNKNOWN,
                reasonCode: BILLER_REASON_CODES.UNKNOWN_BILLER_ERROR,
                reasonMessage: `Unknown biller code: ${request.billerCode}`,
            };
        }
        return adapter.checkStatus(request);
    }

    // Own-property check, so a code like "constructor" cannot match by accident.
    private find(billerCode: string): BillerGatewayPort | undefined {
        return Object.prototype.hasOwnProperty.call(this.adapters, billerCode)
            ? this.adapters[billerCode]
            : undefined;
    }
}

// Builds the real gateway: the router with the three adapters, wrapped in TimeoutBillerGateway.
// The wrapper is the ONLY place that times out (reason code TIMEOUT, outcome UNKNOWN for payments).
export function createBillerGateway(config: BillerConfig, configuredSeconds?: () => Promise<number>): BillerGatewayPort {
    const router = new BillerGatewayRouter({
        [BILLER_CODES.ELECTROCO]: new ElectrocoAdapter(config),
        [BILLER_CODES.AQUACO]: new AquacoAdapter(config),
        [BILLER_CODES.TOPUPNET]: new TopupnetAdapter(config),
    });
    return new TimeoutBillerGateway(router, config.timeoutSeconds, configuredSeconds);
}