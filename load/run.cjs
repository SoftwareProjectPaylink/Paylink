const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Decimal = require('decimal.js');

const root = path.resolve(__dirname, '..');
const results = path.join(__dirname, 'results');
const compose = ['compose', '-f', 'docker-compose.yml', '-f', 'compose.load.yml'];

function ledgerCheck() {
  const query = fs.readFileSync(path.join(__dirname, 'ledger-checks.sql'), 'utf8').trim().replace(/;$/, '');
  const sql = "SELECT COALESCE(json_agg(violations),'[]'::json)::text FROM (" + query + ') violations;';
  const child = spawnSync('docker', [...compose, 'exec', '-T', 'db', 'sh', '-c',
    'exec psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'], {
    cwd: root, encoding: 'utf8', input: sql,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || 'Database check failed');
  const violations = JSON.parse(child.stdout.trim());
  fs.mkdirSync(results, { recursive: true });
  fs.writeFileSync(path.join(results, 'ledger-checks.json'), JSON.stringify(violations, null, 2));
  const outcome = '\nDatabase post-check found ' + violations.length + ' violations.\n';
  fs.appendFileSync(path.join(results, 'summary.md'), outcome);
  process.stdout.write(outcome);
  return violations.length === 0;
}

function configuration(filename) {
  if (!filename) throw new Error('Load test is blocked until M2 supplies the POST /payments body, authentication and response contract. Set PAYMENT_CONTRACT_FILE when agreed.');
  const contract = JSON.parse(fs.readFileSync(path.resolve(filename), 'utf8'));
  const text = JSON.stringify(contract.bodyTemplate) + JSON.stringify(contract.headersTemplate);
  if (!contract.bodyTemplate || typeof contract.bodyTemplate !== 'object' || Array.isArray(contract.bodyTemplate) ||
      !contract.headersTemplate || typeof contract.headersTemplate !== 'object' || Array.isArray(contract.headersTemplate) ||
      !/\{\{(?:walletId|accountId)\}\}/.test(text)) {
    throw new Error('Contract needs bodyTemplate and headersTemplate identifying each fixture account/wallet.');
  }
  if (!Array.isArray(contract.successStatusCodes) || !contract.successStatusCodes.length ||
      contract.successStatusCodes.some(code => !Number.isInteger(code) || code < 200 || code >= 300)) {
    throw new Error('Contract must declare successful HTTP status codes.');
  }
  if (Object.keys(contract.headersTemplate).some(name => name.toLowerCase() === 'idempotency-key')) {
    throw new Error('Idempotency-Key is generated per iteration and must be omitted from headersTemplate');
  }
  if (!Array.isArray(contract.responseChecks) || contract.responseChecks.some(check =>
    !Array.isArray(check.path) || !check.path.length || !Array.isArray(check.values) || !check.values.length)) {
    throw new Error('Declare responseChecks as path/value arrays, or an explicit empty array for status-only semantics.');
  }
  const walletCount = contract.walletCount ?? 500;
  if (!Number.isSafeInteger(walletCount) || walletCount < 500 || walletCount >= 100000000) {
    throw new Error('walletCount must be at least 500 and fit the test phone-number namespace');
  }
  const monetary = value => {
    if (typeof value !== 'string' || !/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Use decimal strings for fixture funding and maximum debit.');
    const decimal = new Decimal(value);
    if (!decimal.gt(0) || decimal.gte('1000000000000')) throw new Error('Invalid fixture money amount');
    return decimal;
  };
  const funding = monetary(contract.prefundAmount);
  const maximum = monetary(contract.maximumDebitPerPayment);
  const hotRequests = 1200 + Math.ceil(6000 / walletCount);
  if (funding.lt(maximum.times(hotRequests))) throw new Error('Funding must cover the hot wallet across both scenarios, including fees.');
  return { ...contract, walletCount };
}

function main() {
  if (process.argv.includes('--check-ledger')) {
    if (!ledgerCheck()) process.exitCode = 1;
    return;
  }
  const contract = configuration(process.env.PAYMENT_CONTRACT_FILE);
  fs.mkdirSync(results, { recursive: true });
  for (const filename of ['summary.md', 'k6-summary.json', 'ledger-checks.json']) {
    fs.rmSync(path.join(results, filename), { force: true });
  }
  const runId = 'load-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  const child = spawnSync('docker', [...compose, 'run', '--rm', '--no-deps', '-T', 'k6'], {
    cwd: root, stdio: 'inherit', env: { ...process.env,
      PAYMENT_CONTRACT_JSON: JSON.stringify(contract), LOAD_RUN_ID: runId,
      K6_USER: process.env.K6_USER || (process.getuid ? process.getuid() + ':' + process.getgid() : '0:0') },
  });
  if (child.error) throw child.error;
  fs.appendFileSync(path.join(results, 'summary.md'), '\nk6 process exit code: ' + child.status + '\n');
  let validLedger = false;
  try { validLedger = ledgerCheck(); }
  catch (error) {
    fs.appendFileSync(path.join(results, 'summary.md'), '\nDatabase post-check failed: ' + error.message + '\n');
    process.stderr.write(error.message + '\n');
  }
  if (child.status !== 0 || !validLedger) process.exitCode = 1;
}

try { main(); } catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
