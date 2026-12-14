const fs = require('node:fs');
const path = require('node:path');

const reportPath = path.resolve(__dirname, '../coverage/coverage-summary.json');
if (!fs.existsSync(reportPath)) {
  const message = 'Coverage report was not produced. Check the test step for errors.\n';
  process.stderr.write(message);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, message);
  process.exit(1);
}

const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
const areas = [
  'accounts-wallet/domain',
  'accounts-wallet/application',
  'fees-commissions/domain',
  'fees-commissions/application',
];
const rows = areas.map(area => {
  const files = Object.entries(report).filter(([filename]) =>
    filename.replaceAll('\\', '/').includes('/src/modules/' + area + '/'));
  if (!files.length) throw new Error('Missing coverage for ' + area);
  const total = files.reduce((sum, [, file]) => sum + file.lines.total, 0);
  const covered = files.reduce((sum, [, file]) => sum + file.lines.covered, 0);
  const percent = total === 0 ? 100 : covered / total * 100;
  const displayed = (Math.floor(percent * 100) / 100).toFixed(2);
  return '| ' + area + ' | ' + covered + '/' + total + ' | ' + displayed +
    '% | ' + (percent >= 70 ? 'PASS' : 'FAIL') + ' | ' + (percent >= 80 ? 'Met' : 'Below target') + ' |';
});
const text = [
  '## M1 coverage',
  '',
  'All measured M1 files combined have ' + report.total.lines.pct + '% line coverage.',
  '',
  '| Area | Lines covered | Coverage | 70% gate | 80% target |',
  '|---|---|---|---|---|',
  ...rows,
  '',
  'Jest enforces the 70% line gate separately for each area. HTML, LCOV and JSON reports are in the coverage artifact.',
  '',
].join('\n');
process.stdout.write(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
