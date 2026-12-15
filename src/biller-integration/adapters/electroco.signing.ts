import { createHmac } from 'crypto';

// Everything that is specific to ElectroCo API v2 request signing, in one ElectroCo-only file.
// It is deliberately NOT part of the shared BillerConfig: AquaCo, TopUpNet and the factory
// do not need to know that ElectroCo now signs its requests.

export interface ElectrocoOptions {
    // Secret shared with ElectroCo, used to sign every request (configuration, never hard-coded).
    signingSecret: string;
    // Clock in milliseconds since 1970. Replaceable so tests can use a fixed time.
    now: () => number;
}

// Reads ELECTROCO_API_SECRET. The development default exists only outside production:
// a production start without the secret must fail instead of signing with a well-known value.
export function loadElectrocoOptions(): ElectrocoOptions {
    const secret = process.env.ELECTROCO_API_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('ELECTROCO_API_SECRET must be set when NODE_ENV is production');
    }
    return { signingSecret: secret || 'dev-electroco-secret', now: () => Date.now() };
}

// The signature of one request (contract: docs/integration/mock-contracts.md, section 2):
//   HMAC-SHA256 (hex) of  timestamp \n METHOD \n path-with-query \n exact-body-text
// The body is the exact JSON text that is sent, or an empty text for a GET.
export function signElectrocoRequest(
    secret: string,
    timestamp: string,
    method: string,
    pathWithQuery: string,
    body: string,
): string {
    return createHmac('sha256', secret)
        .update(`${timestamp}\n${method}\n${pathWithQuery}\n${body}`)
        .digest('hex');
}
