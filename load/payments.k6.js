import http from 'k6/http';
import execution from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

if (!__ENV.PAYMENT_CONTRACT_JSON) {
  throw new Error('M2 contract unavailable. Supply PAYMENT_CONTRACT_FILE through npm run test:load.');
}
const contract = JSON.parse(__ENV.PAYMENT_CONTRACT_JSON);
const base = (__ENV.BASE_URL || 'http://app:3000').replace(/\/$/, '');
const runId = __ENV.LOAD_RUN_ID;
const walletCount = contract.walletCount || 500;
const requestCount = new Counter('payment_requests');
const successful = new Counter('payment_successes');
const failed = new Rate('payment_failures');
const serverErrors = new Counter('payment_5xx');

function scenario(startTime) {
  return { executor: 'constant-arrival-rate', rate: 100, timeUnit: '1s', duration: '60s',
    startTime, preAllocatedVUs: 100, maxVUs: 500, gracefulStop: '30s' };
}

const thresholds = { dropped_iterations: ['count==0'] };
for (const name of ['baseline', 'contention']) {
  thresholds['http_req_failed{phase:payment,scenario:' + name + '}'] = ['rate<0.01'];
  thresholds['http_req_duration{phase:payment,scenario:' + name + '}'] = ['p(95)<500'];
  thresholds['payment_5xx{scenario:' + name + '}'] = ['count==0'];
  thresholds['payment_failures{scenario:' + name + '}'] = ['rate<0.01'];
  thresholds['payment_requests{scenario:' + name + '}'] = ['count==6000'];
  thresholds['payment_successes{scenario:' + name + '}'] = ['count>5940'];
}

export const options = {
  scenarios: { baseline: scenario('0s'), contention: scenario('90s') },
  thresholds,
  setupTimeout: '10m',
  summaryTrendStats: ['avg', 'min', 'max', 'p(95)'],
};

function render(value, variables) {
  if (typeof value === 'string') return value.replace(/\{\{(accountId|walletId|paymentRef)\}\}/g,
    (_, name) => variables[name]);
  if (Array.isArray(value)) return value.map(item => render(item, variables));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, render(item, variables)]));
  }
  return value;
}

export function setup() {
  const health = http.get(base + '/health', { tags: { phase: 'setup', name: '/health' } });
  if (health.status !== 200) throw new Error('Application health check failed');
  const wallets = [];
  const phoneStart = Math.floor(Math.random() * (100000000 - walletCount));
  for (let first = 0; first < walletCount; first += 20) {
    const registrations = [];
    for (let index = first; index < Math.min(first + 20, walletCount); index++) {
      registrations.push({ method: 'POST', url: base + '/accounts',
        body: JSON.stringify({ name: 'Load ' + runId + ' ' + index,
          phone: '+2010' + String(phoneStart + index).padStart(8, '0') }),
        params: { headers: { 'Content-Type': 'application/json' },
          tags: { phase: 'setup', name: '/accounts' } } });
    }
    const created = http.batch(registrations).map(response => {
      if (response.status !== 201) throw new Error('Wallet fixture registration failed with HTTP ' + response.status);
      const account = response.json();
      if (!account.id || !account.walletId) throw new Error('Unexpected account fixture response');
      return { accountId: account.id, walletId: account.walletId };
    });
    const funding = created.map(wallet => ({ method: 'POST',
      url: base + '/wallets/' + wallet.walletId + '/topups',
      body: JSON.stringify({ method: 'CARD', amount: contract.prefundAmount,
        paymentRef: runId + '-fund-' + wallet.walletId }),
      params: { headers: { 'Content-Type': 'application/json', 'x-actor-id': wallet.accountId },
        tags: { phase: 'setup', name: '/wallets/:id/topups' } } }));
    for (const response of http.batch(funding)) {
      if (response.status !== 201) throw new Error('Wallet pre-funding failed with HTTP ' + response.status);
    }
    wallets.push(...created);
  }
  return { wallets };
}

export default function (data) {
  const iteration = execution.scenario.iterationInTest;
  const hot = execution.scenario.name === 'contention';
  // Exactly one in five contention requests uses wallet zero.
  let index = iteration % walletCount;
  if (hot) {
    if (iteration % 5 === 0) index = 0;
    else {
      const regularIteration = iteration - Math.floor(iteration / 5) - 1;
      index = 1 + regularIteration % (walletCount - 1);
    }
  }
  const variables = { ...data.wallets[index],
    paymentRef: runId + '-' + execution.scenario.name + '-' + iteration };
  const headers = render(contract.headersTemplate, variables);
  headers['Content-Type'] = 'application/json';
  headers['Idempotency-Key'] = variables.paymentRef;
  requestCount.add(1);
  const response = http.post(base + '/payments', JSON.stringify(render(contract.bodyTemplate, variables)), {
    headers, timeout: '10s', redirects: 0,
    responseCallback: http.expectedStatuses(...contract.successStatusCodes),
    tags: { phase: 'payment', name: '/payments', hot_wallet: hot && index === 0 ? 'true' : 'false' },
  });
  let valid = contract.successStatusCodes.includes(response.status);
  if (valid && contract.responseChecks.length) {
    try {
      const body = response.json();
      valid = contract.responseChecks.every(rule => {
        const actual = rule.path.reduce((value, key) => value === null || value === undefined ? undefined : value[key], body);
        return render(rule.values, variables).includes(actual);
      });
    } catch (_) { valid = false; }
  }
  failed.add(!valid);
  successful.add(valid ? 1 : 0);
  serverErrors.add(response.status >= 500 && response.status < 600 ? 1 : 0);
}

export function handleSummary(data) {
  const read = (metric, field) => {
    const item = data.metrics[metric];
    return item && item.values[field] !== undefined ? item.values[field] : null;
  };
  const rows = ['# Payment load report', '', 'Run ' + runId,
    '', 'Each scenario schedules 100 payment requests/s for 60 s. Contention directs 20% to one wallet.',
    'Fixture HTTP requests are excluded from payment thresholds. Throughput counts requests and declared successful responses.',
    '', '| Scenario | Attempted requests/s | Successful responses/s | p95 ms | HTTP error % | Semantic error % | 5xx |',
    '|---|---|---|---|---|---|---|'];
  for (const name of ['baseline', 'contention']) {
    const count = read('payment_requests{scenario:' + name + '}', 'count');
    const successes = read('payment_successes{scenario:' + name + '}', 'count');
    const duration = read('http_req_duration{phase:payment,scenario:' + name + '}', 'p(95)');
    const errors = read('http_req_failed{phase:payment,scenario:' + name + '}', 'rate');
    const semantic = read('payment_failures{scenario:' + name + '}', 'rate');
    rows.push('| ' + name + ' | ' + (count === null ? 'unavailable' : count / 60) + ' | ' +
      (successes === null ? 'unavailable' : successes / 60) + ' | ' + duration + ' | ' +
      (errors === null ? 'unavailable' : errors * 100) + ' | ' +
      (semantic === null ? 'unavailable' : semantic * 100) + ' | ' +
      read('payment_5xx{scenario:' + name + '}', 'count') + ' |');
  }
  const breached = Object.entries(data.metrics).flatMap(([name, metric]) =>
    Object.entries(metric.thresholds || {}).filter(([, threshold]) => !threshold.ok)
      .map(([threshold]) => name + ' ' + threshold));
  const complete = ['baseline', 'contention'].every(name =>
    read('payment_requests{scenario:' + name + '}', 'count') === 6000);
  rows.push('', 'Both 6000-request windows executed: ' + complete,
    'Observed failed thresholds: ' + (breached.length ? breached.join(', ') : 'none'),
    'Database post-check results are appended by the runner.', '');
  const text = rows.join('\n');
  return { stdout: text, '/results/summary.md': text, '/results/k6-summary.json': JSON.stringify(data, null, 2) };
}
