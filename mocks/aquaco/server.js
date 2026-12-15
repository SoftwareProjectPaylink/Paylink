// AquaCo mock: a fake water company that speaks XML over HTTP (SOAP style).
// It follows the contract in docs/integration/mock-contracts.md (section 3).

// ---------------------------------------------------------------------------
// Pretend data and memory (everything is lost when the server restarts)
// ---------------------------------------------------------------------------

// Account number -> amount owed, in pounds.
const accountNumbers = { '2001': 250, '2002': 120.5, '2003': 1200 };

// Remembers every payment by its PaymentRef: PaymentRef -> { status, replyMsg }.
//   status:   'OK' (paid) or 'FAILED' (refused), used by GetPaymentStatus
//   replyMsg: the exact XML answer we gave, replayed if the same PaymentRef comes again
const payments = new Map();

// Counter used to build receipt numbers: AQ-1, AQ-2, ...
let nextTransactionNumber = 1;

// Failure injection settings, changed through /_control.
//   delayMs:    null = normal slow (random 2 to 4 seconds); a number = wait exactly that long
//   refuseWith: if set, every new payment is refused with this error code (for example E103)
let settings = { delayMs: null, refuseWith: null };

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const express = require('express');
const app = express();

// The port comes from configuration (Docker sets it); 4002 is the default.
const PORT = process.env.PORT || 4002;

// JSON bodies are only used by the /_control routes.
app.use(express.json());
// XML bodies arrive as plain text in req.body.
app.use(express.text({ type: ['text/xml', 'application/xml'] }));

// ---------------------------------------------------------------------------
// Small XML helpers (no XML library needed: the requests are tiny and under our control)
// ---------------------------------------------------------------------------

// Get the text inside <Tag>...</Tag>, or undefined if the tag is missing
function getTag(xml, tag) {
    const match = new RegExp('<' + tag + '>([^<]*)</' + tag + '>').exec(xml);
    return match ? match[1].trim() : undefined;
}

// The first element's name is the operation (GetBill, PayBill, GetPaymentStatus).
// An optional <?xml ...?> header line is ignored.
function getOperation(xml) {
    const withoutHeader = xml.replace(/<\?xml[^>]*\?>/, '');
    const match = /<([A-Za-z]\w*)[\s>]/.exec(withoutHeader);
    return match ? match[1] : undefined;
}

// Wrap content in the root element that every AquaCo answer has.
function reply(inner) {
    return '<AquaResponse>' + inner + '</AquaResponse>';
}

// ---------------------------------------------------------------------------
// Delay middleware
// ---------------------------------------------------------------------------

// Runs before every route written below it.
// It skips /health and /_control: the Docker healthcheck only waits 3 seconds,
// and we must always be able to check or reset the mock.
app.use((req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/_control')) {
        return next();                          // no delay, continue immediately
    }
    if(settings.delayMs === null){
        setTimeout(next, 2000 + Math.random() * 2001);   // normal AquaCo: 2000 to 4000 ms
    }else{
        setTimeout(next, settings.delayMs);              // delay chosen by a test
    }
});

// ---------------------------------------------------------------------------
// Failure injection routes (used by tests and the demo)
// ---------------------------------------------------------------------------

// Show the current settings.
app.get('/_control', (req, res) => {
    return res.status(200).json(settings);
});

// Change settings. Only the fields that were sent are updated.
// "!== undefined" means "was sent", so sending null switches a setting back off
// ({"delayMs": null} means normal slow again).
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
// and the receipt counter starts again at 1.
app.post('/_control/reset', (req, res) => {
    settings.delayMs = null;
    settings.refuseWith = null;
    payments.clear();
    nextTransactionNumber = 1;
    res.status(200).json(settings);
});


// ---------------------------------------------------------------------------
// AquaCo routes
// ---------------------------------------------------------------------------

// Health check: used by Docker and the pipeline to see that the mock started.
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', service: 'mock-aquaco' });
});

// The one AquaCo address. The first XML element says which operation is requested.
// Every answer has HTTP status 200: errors are reported inside the XML (SOAP style).
app.post('/service', (req, res) => {
    // Read the XML text (empty string if the caller sent no XML body).
    const text = typeof req.body === 'string' ? req.body : '';
    const operationName = getOperation(text);
    res.type('text/xml');

    // GetBill: how much does this account owe?
    if (operationName === 'GetBill') {
        const bill = accountNumbers[getTag(text, 'AccountNo')];     // undefined if unknown
        if (bill === undefined) {
            return res.status(200).send(reply('<ErrorCode>E101</ErrorCode>'));   // account not found
        }
        return res.status(200).send(reply('<BillAmount>' + bill.toFixed(2) + '</BillAmount>'));

    // PayBill: pay an amount for an account, identified by PaymentRef.
    } else if (operationName === 'PayBill') {
        const accountNumber = getTag(text, 'AccountNo');
        const bill = accountNumbers[accountNumber];
        const paymentAmount = Number(getTag(text, 'PaymentAmount'));   // XML gives text, so convert
        const paymentRef = getTag(text, 'PaymentRef');
        let result;

        if (accountNumber === undefined || paymentRef === undefined || Number.isNaN(paymentAmount) || paymentAmount <= 0) {
            // A required element is missing, or the amount is not a positive number (not remembered).
            return res.status(200).send(reply('<ErrorCode>E104</ErrorCode>'));
        } else if (payments.has(paymentRef)) {
            // Same PaymentRef as before: replay the stored answer, never pay twice.
            const prev = payments.get(paymentRef);
            return res.status(200).send(reply(prev.replyMsg));
        }else if(settings.refuseWith){
            // Failure injection: refuse with the configured error code.
            result = {status: 'FAILED', replyMsg: '<ErrorCode>'+settings.refuseWith+'</ErrorCode>'};
        }else if (bill === undefined) {
            // The account does not exist.
            result = { status: 'FAILED', replyMsg: '<ErrorCode>E101</ErrorCode>' };
        } else if (paymentAmount > bill) {
            // AquaCo rejects payments above the bill amount.
            result = { status: 'FAILED', replyMsg: '<ErrorCode>E102</ErrorCode>' };
        } else {
            // Everything is fine: pay, with a new receipt number.
            const msg = '<Result>OK</Result><ReceiptNo>AQ-' + (nextTransactionNumber++) + '</ReceiptNo>';
            result = { status: 'OK', replyMsg: msg };
        }

        // Remember the answer, then send exactly what we remembered.
        payments.set(paymentRef, result);
        return res.status(200).send(reply(result.replyMsg));

    // GetPaymentStatus: what happened to this PaymentRef?
    } else if (operationName === 'GetPaymentStatus') {
        const paymentRef = getTag(text, 'PaymentRef');
        if (paymentRef === undefined) {
            return res.status(200).send(reply('<ErrorCode>E104</ErrorCode>'));      // PaymentRef missing
        } else if (!payments.has(paymentRef)) {
            return res.status(200).send(reply('<Result>NOT_FOUND</Result>'));       // never seen
        } else {
            const prev = payments.get(paymentRef);
            return res.status(200).send(reply('<Result>' + prev.status + '</Result>'));   // OK or FAILED
        }
    }

    // The first element is not a known operation.
    return res.status(200).send(reply('<ErrorCode>E100</ErrorCode>'));
});

// Start waiting for requests.
app.listen(PORT,
    () => console.log(`mock-aquaco is listening on port ${PORT}`));