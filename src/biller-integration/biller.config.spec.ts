import { loadBillerConfig } from './biller.config';

// Removes every setting this file reads, so each test starts from a clean environment
// (your own computer might have some of them set).
function clearBillerEnv(): void {
    delete process.env.ELECTROCO_URL;
    delete process.env.AQUACO_URL;
    delete process.env.TOPUPNET_URL;
    delete process.env.CALLBACK_SECRET;
    delete process.env.BILLER_TIMEOUT_MS;
}

describe('loadBillerConfig()', () => {
    // Clean before and after every test, so nothing leaks from one test to another.
    beforeEach(clearBillerEnv);
    afterEach(clearBillerEnv);

    it('uses the defaults when nothing is set', () => {
        const config = loadBillerConfig();
        expect(config.timeoutMs).toBe(10000);
        expect(config.electrocoUrl).toBe('http://localhost:4001');
        expect(config.aquacoUrl).toBe('http://localhost:4002');
        expect(config.topupnetUrl).toBe('http://localhost:4003');
        expect(config.callbackSecret).toBe('dev-secret');
    });

    it('reads a value from the environment', () => {
        process.env.BILLER_TIMEOUT_MS = '500';
        const config = loadBillerConfig();
        expect(config.timeoutMs).toBe(500);   // converted from text to a number
    });
});