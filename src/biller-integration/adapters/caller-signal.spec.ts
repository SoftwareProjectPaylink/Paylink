// Checks that every adapter hands the CALLER's signal (from TimeoutBillerGateway) to fetch,
// so the HTTP call stops when the wrapper times out. Fetch is faked; no server is used.

import { ElectrocoAdapter } from './electroco.adapter';
import { AquacoAdapter } from './aquaco.adapter';
import { TopupnetAdapter } from './topupnet.adapter';
import { BillerGatewayPort } from '../ports/biller-gateway.port';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';

const config: BillerConfig = {
    electrocoUrl: 'http://electroco.test',
    aquacoUrl: 'http://aquaco.test',
    topupnetUrl: 'http://topupnet.test',
    callbackSecret: 'test-secret',
    timeoutMs: 60_000, // long, so only the caller's abort can stop the call in these tests
};

const adapters: Array<[string, BillerGatewayPort, string]> = [
    ['ElectrocoAdapter', new ElectrocoAdapter(config), BILLER_CODES.ELECTROCO],
    ['AquacoAdapter', new AquacoAdapter(config), BILLER_CODES.AQUACO],
    ['TopupnetAdapter', new TopupnetAdapter(config), BILLER_CODES.TOPUPNET],
];

describe.each(adapters)('%s passes the caller signal to fetch', (_name, adapter, billerCode) => {
    afterEach(() => jest.restoreAllMocks());

    // Fake fetch that never answers by itself; it rejects only when its signal aborts.
    function hangingFetch() {
        let seen: AbortSignal | undefined;
        jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
            const signal = init?.signal as AbortSignal;
            seen = signal;
            return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(new Error('aborted')));
            });
        });
        return () => seen;
    }

    it('inquire() stops when the caller aborts', async () => {
        const getSignal = hangingFetch();
        const caller = new AbortController();
        const pending = adapter.inquire({ billerCode, customerReference: '1001', signal: caller.signal });
        caller.abort();
        await pending; // resolves (UNAVAILABLE) instead of hanging for 60 s
        expect(getSignal()?.aborted).toBe(true);
    });

    it('submitPayment() stops when the caller aborts', async () => {
        const getSignal = hangingFetch();
        const caller = new AbortController();
        const pending = adapter.submitPayment({
            billerCode,
            paymentReference: 'P-1',
            customerReference: '1001',
            amount: '50.00',
            signal: caller.signal,
        });
        caller.abort();
        const result = await pending;
        expect(getSignal()?.aborted).toBe(true);
        expect(result.outcome).toBe('UNKNOWN'); // aborted mid-payment is never FAILED
    });

    it('checkStatus() stops when the caller aborts', async () => {
        const getSignal = hangingFetch();
        const caller = new AbortController();
        const pending = adapter.checkStatus({ billerCode, paymentReference: 'P-1', signal: caller.signal });
        caller.abort();
        await pending;
        expect(getSignal()?.aborted).toBe(true);
    });
});
