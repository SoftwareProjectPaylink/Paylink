// Token for injecting the BillerConfig object (lives here, next to the type, so the module
// and the callback handler both import it from one neutral file).
export const BILLER_CONFIG = Symbol('BILLER_CONFIG');

// All the settings the biller adapters need, collected in one place.
export interface BillerConfig {
    electrocoUrl: string;     // where the ElectroCo mock listens
    aquacoUrl: string;        // where the AquaCo mock listens
    topupnetUrl: string;      // where the TopUpNet mock listens
    callbackSecret: string;   // secret shared with TopUpNet to check callback signatures
    topupnetCallbackUrl: string; // PayLink address TopUpNet calls with the result (must be reachable FROM the TopUpNet mock)
    // Whole seconds TimeoutBillerGateway waits for a biller. Only the gateway factory uses it:
    // adapters never time out by themselves, they just stop when request.signal aborts.
    timeoutSeconds: number;
}

// Reads the settings from the environment (process.env) every time it is called,
// so tests can change the environment first. A missing value falls back to the default
// (the address on this computer; Docker sets the real addresses with environment variables).
export function loadBillerConfig(): BillerConfig {
    // The default secret is for development only. In production a missing secret must stop
    // the app at startup, never silently accept callbacks signed with a well-known value.
    if (process.env.NODE_ENV === 'production' && !process.env.CALLBACK_SECRET) {
        throw new Error('CALLBACK_SECRET must be set when NODE_ENV is production');
    }
    return {
        electrocoUrl: process.env.ELECTROCO_URL || 'http://localhost:4001',
        aquacoUrl: process.env.AQUACO_URL || 'http://localhost:4002',
        topupnetUrl: process.env.TOPUPNET_URL || 'http://localhost:4003',
        callbackSecret: process.env.CALLBACK_SECRET || 'dev-secret',
        // Docker sets http://app:3000/...; on your own computer PayLink listens on localhost.
        topupnetCallbackUrl:
            process.env.TOPUPNET_CALLBACK_URL || 'http://localhost:3000/biller-callbacks/topupnet',
        // Same variable M2 already uses (docker-compose and .env.example). Values are text,
        // so Number() converts it; missing or invalid gives NaN, and NaN || 10 gives 10 seconds.
        timeoutSeconds: Number(process.env.PAYLINK_BILLER_TIMEOUT_SECONDS) || 10,
    };
}