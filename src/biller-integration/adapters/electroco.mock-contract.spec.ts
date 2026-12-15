// Contract test: the real ElectroCo adapter talks to the REAL ElectroCo mock (mocks/electroco/server.js),
// started as a separate process on a free port. It proves that the adapter and the mock agree on the
// v2 contract (field names, piasters, request signing), which the other adapter tests cannot show
// because they fake fetch. It also covers hard case 2 (a slow biller becomes Unknown) end to end.
//
// Nothing here needs Docker: the mock only needs Node and express, which are already installed.

import { ChildProcess, spawn } from 'child_process';
import { createServer } from 'net';
import { resolve } from 'path';
import { BillerConfig } from '../biller.config';
import { BILLER_CODES } from '../biller.constants';
import { BillerInquiryStatus, BillerPaymentOutcome } from '../models/biller.models';
import { ElectrocoAdapter } from './electroco.adapter';
import { TimeoutBillerGateway } from './timeout-biller-gateway';

const SECRET = 'contract-test-secret';
jest.setTimeout(20_000);

// Asks the operating system for a free port, so the test never collides with a running mock.
function freePort(): Promise<number> {
    return new Promise((done, fail) => {
        const server = createServer();
        server.once('error', fail);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as { port: number };
            server.close(() => done(port));
        });
    });
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

describe('ElectroCo adapter against the ElectroCo mock (API v2 contract)', () => {
    let mock: ChildProcess;
    let baseUrl: string;
    let config: BillerConfig;

    const control = (settings: object) =>
        fetch(`${baseUrl}/_control`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(settings),
        });

    const adapterWith = (secret: string) =>
        new ElectrocoAdapter(config, { signingSecret: secret, now: () => Date.now() });

    const pay = (reference: string, amount = '250.00') => ({
        billerCode: BILLER_CODES.ELECTROCO,
        customerReference: '1001',
        amount,
        paymentReference: reference,
    });

    beforeAll(async () => {
        const port = await freePort();
        baseUrl = `http://127.0.0.1:${port}`;
        config = {
            electrocoUrl: baseUrl,
            aquacoUrl: 'http://aquaco.test',
            topupnetUrl: 'http://topupnet.test',
            callbackSecret: 'unused',
            topupnetCallbackUrl: 'http://paylink.test/cb',
            timeoutSeconds: 10,
        };
        mock = spawn(process.execPath, [resolve(__dirname, '../../../mocks/electroco/server.js')], {
            env: { ...process.env, PORT: String(port), ELECTROCO_API_SECRET: SECRET },
            stdio: 'ignore',
        });
        // Wait until the mock answers its health check (up to 10 seconds).
        for (let attempt = 0; attempt < 100; attempt++) {
            try {
                if ((await fetch(`${baseUrl}/health`)).status === 200) return;
            } catch {
                // not listening yet
            }
            await sleep(100);
        }
        throw new Error('The ElectroCo mock did not start');
    });

    afterAll(() => {
        mock?.kill();
    });

    beforeEach(async () => {
        await fetch(`${baseUrl}/_control/reset`, { method: 'POST' });
    });

    it('inquiry: piasters from the mock become pounds as text', async () => {
        const adapter = adapterWith(SECRET);

        const found = await adapter.inquire({ billerCode: BILLER_CODES.ELECTROCO, customerReference: '1002' });
        const missing = await adapter.inquire({ billerCode: BILLER_CODES.ELECTROCO, customerReference: '9999' });

        expect(found).toEqual({ status: BillerInquiryStatus.FOUND, amountDue: '120.50' });
        expect(missing.status).toBe(BillerInquiryStatus.NOT_FOUND);
    });

    it('payment: signed v2 request is accepted, and the same reference is never paid twice', async () => {
        const adapter = adapterWith(SECRET);

        const first = await adapter.submitPayment(pay('C-1'));
        const second = await adapter.submitPayment(pay('C-1'));

        expect(first.outcome).toBe(BillerPaymentOutcome.COMPLETED);
        expect(second).toEqual(first); // same transaction id: one payment
        expect(await adapter.checkStatus({ billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'C-1' }))
            .toEqual({ outcome: BillerPaymentOutcome.COMPLETED });
    });

    it('a request signed with the wrong secret is refused and nothing is recorded', async () => {
        const wrong = await adapterWith('wrong-secret').submitPayment(pay('C-2'));
        const status = await adapterWith(SECRET)
            .checkStatus({ billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'C-2' });

        expect(wrong.outcome).toBe(BillerPaymentOutcome.FAILED);
        expect(wrong.reasonCode).toBe('INVALID_REQUEST');
        expect(status.outcome).toBe(BillerPaymentOutcome.UNKNOWN); // the mock never saw the payment
    });

    it('an injected refusal becomes FAILED with the common reason code', async () => {
        await control({ refuseWith: 'INVALID_AMOUNT' });

        const result = await adapterWith(SECRET).submitPayment(pay('C-3'));

        expect(result.outcome).toBe(BillerPaymentOutcome.FAILED);
        expect(result.reasonCode).toBe('INVALID_AMOUNT');
    });

    // Hard case 2 of the brief: ElectroCo takes longer than the timeout -> the payment is Unknown
    // (so the money stays held), and a later status check finds the real result.
    // The test scales the brief's numbers down (1 s timeout, 1.5 s delay instead of 10 s and 12 s)
    // to stay fast; the rule is the same: delay > timeout.
    it('hard case 2: a slow ElectroCo is Unknown, and the re-query later finds it Completed', async () => {
        const gateway = new TimeoutBillerGateway(adapterWith(SECRET), 1);
        await control({ delayMs: 1500 });

        const slow = await gateway.submitPayment(pay('C-4'));

        expect(slow.outcome).toBe(BillerPaymentOutcome.UNKNOWN);
        expect(slow.reasonCode).toBe('TIMEOUT');

        // The mock keeps working on the abandoned request, like a real biller would.
        await control({ delayMs: 0 });
        let later = await gateway.checkStatus({ billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'C-4' });
        for (let attempt = 0; attempt < 20 && later.outcome !== BillerPaymentOutcome.COMPLETED; attempt++) {
            await sleep(200);
            later = await gateway.checkStatus({ billerCode: BILLER_CODES.ELECTROCO, paymentReference: 'C-4' });
        }
        expect(later.outcome).toBe(BillerPaymentOutcome.COMPLETED);
    });
});
