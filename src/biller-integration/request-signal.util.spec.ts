import { requestSignal } from './request-signal.util';

describe('requestSignal()', () => {
    it('is not aborted at the start when there is no caller signal', () => {
        expect(requestSignal(1000).aborted).toBe(false);
    });

    it('aborts when the caller aborts, long before our own timeout', () => {
        const caller = new AbortController();
        const signal = requestSignal(60_000, caller.signal);
        expect(signal.aborted).toBe(false);
        caller.abort();
        expect(signal.aborted).toBe(true);
    });

    it('is already aborted if the caller signal was already aborted', () => {
        const caller = new AbortController();
        caller.abort();
        expect(requestSignal(60_000, caller.signal).aborted).toBe(true);
    });

    it('still aborts on our own timeout when the caller never aborts', async () => {
        const signal = requestSignal(20, new AbortController().signal);
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(signal.aborted).toBe(true);
    });
});
