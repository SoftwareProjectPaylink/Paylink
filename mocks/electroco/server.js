// ElectroCo mock: a fake electricity company used for development and tests.
// It follows the contract in docs/integration/mock-contracts.md (section 2): API v2
// (new field names, amounts in whole piasters, every request signed).

// ---------------------------------------------------------------------------
// Pretend data and memory (everything is lost when the server restarts)
// ---------------------------------------------------------------------------

// Meter number -> amount owed, in WHOLE PIASTERS (1 pound = 100 piasters). 25000 = 250.00 pounds.
const meters = { '1001': 25000, '1002': 12050, '1003': 120000 };

// Remembers every payment by its reference: reference -> { code, body }.
// Used so a repeated reference gets exactly the same answer (no double payment).
const payments = new Map();

// Secret shared with PayLink, used to check request signatures (comes from configuration).
const SECRET = process.env.ELECTROCO_API_SECRET || 'dev-electroco-secret';

// A request whose X-Timestamp differs from our clock by more than this is refused (replay protection).
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

// Counter used to build transaction ids: EC-1, EC-2, ...
let nextTransactionNumber = 1;

// Failure injection settings, changed through /_control.
//   delayMs:    wait this long before answering (milliseconds)
//   refuseWith: if set, every new payment is refused with this error code
let settings = { delayMs: 0, refuseWith: null };

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const express = require('express');
const crypto = require('crypto');
const app = express();

// The port comes from configuration (Docker sets it); 4001 is the default.
const PORT = process.env.PORT || 4001;

// Lets Express read JSON request bodies into req.body. "verify" also keeps the EXACT body text
// in req.rawBody, because the signature must be checked on the text that was sent.
app.use(express.json({
    verify: (req, res, buf) => {
        req.rawBody = buf.toString('utf8');
    },
}));

// Signature check (v2): every ElectroCo request must carry X-Timestamp and X-Signature.
//   X-Signature = HMAC-SHA256 (hex, secret = ELECTROCO_API_SECRET) of
//                 timestamp \n METHOD \n path-with-query \n exact-body-text   (empty text for a GET)
// /health and /_control are not signed, so we can always check or reset the mock.
app.use((req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/_control')) {
        return next();
    }
    const timestamp = req.get('X-Timestamp');
    const signature = req.get('X-Signature');
    const refuse = () => res.status(401).json({ errorCode: 'INVALID_SIGNATURE' });

    if (!timestamp || !signature || !/^\d+$/.test(timestamp)) {
        return refuse();
    }
    if (Math.abs(Date.now() - Number(timestamp)) > MAX_CLOCK_SKEW_MS) {
        return refuse();
    }
    const expected = crypto
        .createHmac('sha256', SECRET)
        .update(`${timestamp}\n${req.method}\n${req.originalUrl}\n${req.rawBody || ''}`)
        .digest('hex');
    const given = Buffer.from(signature, 'utf8');
    const wanted = Buffer.from(expected, 'utf8');
    if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
        return refuse();
    }
    next();
});

// Delay middleware: runs before every route written below it.
// It skips /health and /_control, so we can always check or reset the mock.
app.use((req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/_control')) {
        return next();                          // no delay, continue immediately
    }
    setTimeout(next, settings.delayMs);         // wait, then continue to the route
});

// ---------------------------------------------------------------------------
// Failure injection routes (used by tests and the demo)
// ---------------------------------------------------------------------------

// Show the current settings.
app.get('/_control', (req, res) => {
    return res.status(200).json(settings);
});

// Change settings. Only the fields that were sent are updated.
// "!== undefined" means "was sent", so sending null can switch refuseWith off.
app.post('/_control', (req, res) => {
    const { delayMs, refuseWith } = req.body || {};
    if (delayMs !== undefined) {
        settings.delayMs = delayMs;
    }
    if (refuseWith !== undefined) {
        settings.refuseWith = refuseWith;
    }
    res.status(200).json(settings);
});

// Back to normal behaviour: default settings, no remembered payments,
// and the transaction counter starts again at 1.
app.post('/_control/reset', (req, res) => {
    settings.delayMs = 0;
    settings.refuseWith = null;
    payments.clear();
    nextTransactionNumber = 1;
    res.status(200).json(settings);
});

// ---------------------------------------------------------------------------
// ElectroCo routes
// ---------------------------------------------------------------------------

// Health check: used by Docker and the pipeline to see that the mock started.
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', service: 'mock-electroco' });
});

// Bill inquiry: GET /bills/1001 -> how much does this meter owe (in piasters)?
app.get('/bills/:meterNumber', (req, res) => {
    const amountPiasters = meters[req.params.meterNumber];      // undefined if the meter is unknown
    if (amountPiasters === undefined) {
        return res.status(404).json({ errorCode: 'METER_NOT_FOUND' });
    }
    res.status(200).json({ meterNo: req.params.meterNumber, amountPiasters });
});

// Payment: POST /payments with { meterNo, amountPiasters, paymentRef }.
app.post('/payments', (req, res) => {
    // Read the three fields from the body (|| {} protects against an empty body).
    const { paymentRef: reference, amountPiasters, meterNo } = req.body || {};

    // Without a reference we cannot remember the payment, so refuse (and do not store).
    if (!reference) {
        return res.status(422).json({ status: 'REFUSED', errorCode: 'INVALID_REQUEST' });
    }
    // Same reference as before: replay the stored answer, never pay twice.
    else if (payments.has(reference)) {
        const previous = payments.get(reference);
        return res.status(previous.code).json(previous.body);
    }

    // Decide the answer. Exactly one branch fills "result".
    let result;
    if (settings.refuseWith) {
        // Failure injection: refuse with the configured error code.
        result = { code: 422, body:{ status: 'REFUSED', errorCode: settings.refuseWith}};
    } else if (meters[meterNo] === undefined) {
        // The meter does not exist.
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'METER_NOT_FOUND' } };
    } else if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
        // The amount is missing, not a whole number of piasters, or not positive.
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'INVALID_AMOUNT' } };
    } else {
        // Everything is fine: pay, with a new transaction id (the counter goes up by 1).
        result = { code: 200, body: { status: 'PAID', txnId: 'EC-' + nextTransactionNumber++ } };
    }

    // Remember the answer, then send exactly what we remembered.
    payments.set(reference, result);
    res.status(result.code).json(result.body);
});

// Payment status: GET /payments/P-1 (P-1 is the paymentRef) -> what happened to this payment?
app.get('/payments/:reference', (req, res) => {
    const reference = req.params.reference;
    const payment = payments.get(reference);            // undefined if never seen
    if (payment) {
        return res.status(200).json({ status: payment.body.status });   // PAID or REFUSED
    }
    return res.status(404).json({ status: 'NOT_FOUND' });
});

// Start waiting for requests.
app.listen(PORT,
    () => console.log(`mock-electroco is listening on port ${PORT}`));