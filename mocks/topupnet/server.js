// TopUpNet mock: a fake mobile top-up company used for development and tests.
// It follows the contract in docs/integration/mock-contracts.md (section 4).
// It is asynchronous: it answers "accepted" at once; the real result comes later by callback.

// ---------------------------------------------------------------------------
// Pretend data and memory (everything is lost when the server restarts)
// ---------------------------------------------------------------------------

// The phone numbers TopUpNet knows (valid subscribers).
const subscribers = ['01000000001', '01000000002', '01000000003'];

// Remembers every top-up by its reference: reference -> { status, topupId }.
// Used so a repeated reference gets the same answer (no double top-up).
const topups = new Map();

// Counter used to build top-up ids: TU-1, TU-2, ...
let nextTransactionNumber = 1;

// Failure injection settings, changed through /_control.
//   delayMs:         wait this long before answering a request (milliseconds)
//   callbackResult:  'success' or 'failed' (what the callback will say)
//   callbackDelayMs: wait this long before sending the callback (milliseconds)
//   callbackTimes:   how many times the callback is sent (2 = duplicate callback)
//   noCallback:      true = never send the callback
let settings = { delayMs: 0, callbackResult: 'success', callbackDelayMs: 2000, callbackTimes: 1, noCallback: false };

// Secret shared with PayLink, used to sign callbacks (comes from configuration).
const SECRET = process.env.CALLBACK_SECRET || 'dev-secret';

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const express = require('express');
const crypto = require('crypto');
const app = express();

// The port comes from configuration (Docker sets it); 4003 is the default.
const PORT = process.env.PORT || 4003;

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
// "!== undefined" means "was sent", so sending null can switch a setting off.
app.post('/_control', (req, res) => {
    const { delayMs, callbackResult, callbackDelayMs, callbackTimes, noCallback } = req.body || {};
    if (delayMs !== undefined) {
        settings.delayMs = delayMs;
    }
    if (callbackResult !== undefined) {
        settings.callbackResult = callbackResult;
    }
    if (callbackDelayMs !== undefined) {
        settings.callbackDelayMs = callbackDelayMs;
    }
    if (callbackTimes !== undefined) {
        settings.callbackTimes = callbackTimes;
    }
    if (noCallback !== undefined) {
        settings.noCallback = noCallback;
    }
    res.status(200).json(settings);
});

// Back to normal behaviour: default settings, no remembered top-ups,
// and the top-up counter starts again at 1.
app.post('/_control/reset', (req, res) => {
    settings.delayMs = 0;
    settings.callbackResult = 'success';
    settings.callbackDelayMs = 2000;
    settings.callbackTimes = 1;
    settings.noCallback = false;
    topups.clear();
    nextTransactionNumber = 1;
    res.status(200).json(settings);
});

// ---------------------------------------------------------------------------
// Callback sender
// ---------------------------------------------------------------------------

// Sends the final result of a top-up to the callbackUrl given by the caller.
// Here TopUpNet is the CLIENT and the caller's server is the receiver.
async function sendCallback(callbackUrl, body) {
    // Turn the body into text, and sign exactly that text with the shared secret.
    const bodyText = JSON.stringify(body);
    const signature = crypto.createHmac('sha256', SECRET).update(bodyText).digest('hex');
    try {
        await fetch(callbackUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
            body: bodyText              // the same text that was signed
        });
    } catch (error) {
        // If the receiver is down, only log it: an unhandled error would crash the mock.
        console.error('CALLBACK FAILED', error.message);
    }
}

// ---------------------------------------------------------------------------
// TopUpNet routes
// ---------------------------------------------------------------------------

// Health check: used by Docker and the pipeline to see that the mock started.
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', service: 'mock-topupnet' });
});

// Inquiry: GET /subscribers/01000000001 -> is this phone number valid?
app.get('/subscribers/:phone', (req, res) => {
    if (subscribers.includes(req.params.phone)) {
        return res.status(200).json({ valid: true });
    }
    res.status(404).json({ valid: false });
});

// Top up: POST /topups with { phone, amount, reference, callbackUrl }.
// It never decides the result here: it only says "accepted".
app.post('/topups', (req, res) => {
    // Read the four fields from the body (|| {} protects against an empty body).
    const { reference, amount, phone, callbackUrl } = req.body || {};

    // A required field is missing: refuse (and do not store anything).
    if (!reference || !amount || !phone || !callbackUrl) {
        return res.status(422).json({ status: 'REFUSED', errorCode: 'INVALID_REQUEST' });
    }
    // Same reference as before: answer the same "accepted" with the same id.
    else if (topups.has(reference)) {
        const prev = topups.get(reference);
        return res.status(202).json({ status: 'ACCEPTED', topupId: prev.topupId })
    }

    // New top-up: remember it as PENDING (the callback will make it SUCCESS or FAILED),
    // then answer "accepted" with a new id (the counter goes up by 1).
    const result = { status: 'PENDING', topupId: 'TU-' + nextTransactionNumber++ };
    topups.set(reference, result);

    // Unless a test switched callbacks off, plan the callback(s).
    if (!settings.noCallback) {
        // Copy the settings NOW, so changing them later does not affect this top-up.
        const delay = settings.callbackDelayMs;
        const times = settings.callbackTimes;

        // Decide the outcome now:
        //   finalStatus    = what GET /topups/:reference will show after the callback
        //   callbackStatus = the "status" written inside the callback body
        let finalStatus, callbackStatus, reasonCode;
        if (!subscribers.includes(phone)) {
            // Unknown phone: TopUpNet only finds out later, so it fails by callback.
            finalStatus = 'FAILED';
            callbackStatus = 'failed';
            reasonCode = 'INVALID_PHONE';
        } else if (settings.callbackResult === 'failed') {
            // A test asked for a failed result.
            finalStatus = 'FAILED';
            callbackStatus = 'failed';
            reasonCode = 'REFUSED';
        } else {
            // Normal case.
            finalStatus = 'SUCCESS';
            callbackStatus = 'success';
            reasonCode = null;
        }

        // Send the callback "times" times (2 = the same callback twice).
        // Each timer runs later, without anyone waiting for it.
        for (let i = 0; i < times; i++) {
            setTimeout(() => {
                result.status = finalStatus;     // the top-up becomes final
                sendCallback(callbackUrl, { reference, status: callbackStatus, reasonCode });
            }, delay);
        }
    }

    // Answer at once, before any timer fires. The real result comes by callback.
    res.status(202).json({ status: 'ACCEPTED', topupId: result.topupId });
});

// Status: GET /topups/T-1 -> what is the state of this top-up?
app.get('/topups/:reference', (req, res) => {
    const reference = req.params.reference;
    const topup = topups.get(reference);            // undefined if never seen
    if (topup) {
        return res.status(200).json({ status: topup.status });   // PENDING, SUCCESS or FAILED
    }
    return res.status(404).json({ status: 'NOT_FOUND' });
});

// Start waiting for requests.
app.listen(PORT,
    () => console.log(`mock-topupnet is listening on port ${PORT}`));