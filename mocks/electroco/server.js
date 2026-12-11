// ElectroCo mock: a fake electricity company used for development and tests.
// It follows the contract in docs/integration/mock-contracts.md (section 2).

// ---------------------------------------------------------------------------
// Pretend data and memory (everything is lost when the server restarts)
// ---------------------------------------------------------------------------

// Meter number -> amount owed, in pounds (a JSON number in v1).
const meters = { '1001': 250, '1002': 120.5, '1003': 1200 };

// Remembers every payment by its reference: reference -> { code, body }.
// Used so a repeated reference gets exactly the same answer (no double payment).
const payments = new Map();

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
const app = express();

// The port comes from configuration (Docker sets it); 4001 is the default.
const PORT = process.env.PORT || 4001;

// Lets Express read JSON request bodies into req.body.
app.use(express.json());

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

// Bill inquiry: GET /bills/1001 -> how much does this meter owe?
app.get('/bills/:meterNumber', (req, res) => {
    const amount = meters[req.params.meterNumber];      // undefined if the meter is unknown
    if (amount === undefined) {
        return res.status(404).json({ errorCode: 'METER_NOT_FOUND' });
    }
    res.status(200).json({ meterNumber: req.params.meterNumber, amount });
});

// Payment: POST /payments with { meterNumber, amount, reference }.
app.post('/payments', (req, res) => {
    // Read the three fields from the body (|| {} protects against an empty body).
    const { reference, amount, meterNumber } = req.body || {};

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
    } else if (meters[meterNumber] === undefined) {
        // The meter does not exist.
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'METER_NOT_FOUND' } };
    } else if (typeof amount !== 'number' || amount <= 0) {
        // The amount is missing, not a number, or not positive.
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'INVALID_AMOUNT' } };
    } else {
        // Everything is fine: pay, with a new transaction id (the counter goes up by 1).
        result = { code: 200, body: { status: 'PAID', transactionId: 'EC-' + nextTransactionNumber++ } };
    }

    // Remember the answer, then send exactly what we remembered.
    payments.set(reference, result);
    res.status(result.code).json(result.body);
});

// Payment status: GET /payments/P-1 -> what happened to this payment?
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