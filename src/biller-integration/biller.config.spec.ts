import { loadBillerConfig } from './biller.config';

// Removes every setting this file reads, so each test starts from a clean environment
// (your own computer might have some of them set).
function clearBillerEnv(): void {
    delete process.env.ELECTROCO_URL;
    delete process.env.AQUACO_URL;
    delete process.env.TOPUPNET_URL;
    delete process.env.CALLBACK_SECRET;
    delete process.env.TOPUPNET_CALLBACK_URL;
    delete process.env.PAYLINK_BILLER_TIMEOUT_SECONDS;
}

const originalNodeEnv = process.env.NODE_ENV;

describe('loadBillerConfig()', () => {
    // Clean before and after every test, so nothing leaks from one test to another.
    beforeEach(clearBillerEnv);
    afterEach(() => {
        clearBillerEnv();
        process.env.NODE_ENV = originalNodeEnv;
    });

    it('uses the defaults when nothing is set', () => {
        const config = loadBillerConfig();
        expect(config.timeoutSeconds).toBe(10);
        expect(config.electrocoUrl).toBe('http://localhost:4001');
        expect(config.aquacoUrl).toBe('http://localhost:4002');
        expect(config.topupnetUrl).toBe('http://localhost:4003');
        expect(config.callbackSecret).toBe('dev-secret');
        expect(config.topupnetCallbackUrl).toBe('http://localhost:3000/biller-callbacks/topupnet');
    });

    it('reads a value from the environment', () => {
        process.env.PAYLINK_BILLER_TIMEOUT_SECONDS = '5';
        const config = loadBillerConfig();
        expect(config.timeoutSeconds).toBe(5);   // converted from text to a number
    });

    it('reads the biller addresses and the callback address from the environment', () => {
        process.env.ELECTROCO_URL = 'http://mock-electroco:4001';
        process.env.TOPUPNET_URL = 'http://mock-topupnet:4003';
        process.env.TOPUPNET_CALLBACK_URL = 'http://app:3000/biller-callbacks/topupnet';
        const config = loadBillerConfig();
        expect(config.electrocoUrl).toBe('http://mock-electroco:4001');
        expect(config.topupnetUrl).toBe('http://mock-topupnet:4003');
        expect(config.topupnetCallbackUrl).toBe('http://app:3000/biller-callbacks/topupnet');
    });

    it('refuses to start in production without CALLBACK_SECRET', () => {
        process.env.NODE_ENV = 'production';
        expect(() => loadBillerConfig()).toThrow('CALLBACK_SECRET');
    });

    it('accepts an explicit CALLBACK_SECRET in production', () => {
        process.env.NODE_ENV = 'production';
        process.env.CALLBACK_SECRET = 'a-real-secret';
        expect(loadBillerConfig().callbackSecret).toBe('a-real-secret');
    });
});
