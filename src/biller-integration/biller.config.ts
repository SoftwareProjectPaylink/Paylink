// All the settings the biller adapters need, collected in one place.
export interface BillerConfig {
    electrocoUrl: string;     // where the ElectroCo mock listens
    aquacoUrl: string;        // where the AquaCo mock listens
    topupnetUrl: string;      // where the TopUpNet mock listens
    callbackSecret: string;   // secret shared with TopUpNet to check callback signatures
    timeoutMs: number;        // how long to wait for a biller before giving up (milliseconds)
}

// Reads the settings from the environment (process.env) every time it is called,
// so tests can change the environment first. A missing value falls back to the default
// (the address on this computer; Docker sets the real addresses with environment variables).
export function loadBillerConfig(): BillerConfig {
    return {
        electrocoUrl: process.env.ELECTROCO_URL || 'http://localhost:4001',
        aquacoUrl: process.env.AQUACO_URL || 'http://localhost:4002',
        topupnetUrl: process.env.TOPUPNET_URL || 'http://localhost:4003',
        callbackSecret: process.env.CALLBACK_SECRET || 'dev-secret',
        // Environment values are always text, so Number() converts it.
        // A missing or invalid value gives NaN, and NaN || 10000 gives the default 10 seconds.
        timeoutMs: Number(process.env.BILLER_TIMEOUT_MS) || 10000,
    };
}