const meters = { '1001': 250, '1002': 120.5, '1003': 1200 };
const payments = new Map();
let nextTransactionNumber = 1;
let settings = { delayMs: 0, refuseWith: null };

const express = require('express');
const app = express();
const PORT = process.env.PORT || 4001;

app.use(express.json());

app.use((req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/_control')) {
        return next();
    }
    setTimeout(next, settings.delayMs);
});

app.get('/_control', (req, res) => {
    return res.status(200).json(settings);
});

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

app.post('/_control/reset', (req, res) => {
    settings.delayMs = 0;
    settings.refuseWith = null;
    payments.clear();
    nextTransactionNumber = 1;
    res.status(200).json(settings);
});

app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', service: 'mock-electroco' });
});

app.get('/bills/:meterNumber', (req, res) => {
    const amount = meters[req.params.meterNumber];
    if (amount === undefined) {
        return res.status(404).json({ errorCode: 'METER_NOT_FOUND' });
    }
    res.status(200).json({ meterNumber: req.params.meterNumber, amount });
});

app.post('/payments', (req, res) => {
    const { reference, amount, meterNumber } = req.body || {};
    if (!reference) {
        return res.status(422).json({ status: 'REFUSED', errorCode: 'INVALID_REQUEST' });
    }
    else if (payments.has(reference)) {
        const previous = payments.get(reference);
        return res.status(previous.code).json(previous.body);
    }
    let result;
    if (settings.refuseWith) {
        result = { code: 422, body:{ status: 'REFUSED', errorCode: settings.refuseWith}};
    } else if (meters[meterNumber] === undefined) {
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'METER_NOT_FOUND' } };
    } else if (typeof amount !== 'number' || amount <= 0) {
        result = { code: 422, body: { status: 'REFUSED', errorCode: 'INVALID_AMOUNT' } };
    } else {
        result = { code: 200, body: { status: 'PAID', transactionId: 'EC-' + nextTransactionNumber++ } };
    }
    payments.set(reference, result);
    res.status(result.code).json(result.body);
});

app.get('/payments/:reference', (req, res) => {
    const reference = req.params.reference;
    const payment = payments.get(reference);
    if (payment) {
        return res.status(200).json({ status: payment.body.status });
    }
    return res.status(404).json({ status: 'NOT_FOUND' });
});

app.listen(PORT,
    () => console.log(`mock-electroco is listening on port ${PORT}`));


