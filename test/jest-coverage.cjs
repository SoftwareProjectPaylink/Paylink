const { jest: unit } = require('../package.json');

/** @type {import('jest').Config} */
module.exports = {
  ...unit,
  rootDir: '..',
  testRegex: 'src/.*\.(spec|int-spec)\.ts$',
  globalSetup: '<rootDir>/test/int-global-setup.ts',
  collectCoverage: true,
  collectCoverageFrom: [
    'src/modules/{accounts-wallet,fees-commissions,payment-processing,fraud-checks}/{domain,application}/**/*.ts',
    '!**/*.spec.ts',
    '!**/*.int-spec.ts',
    '!**/*.d.ts',
  ],
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'html', 'lcov', 'json', 'json-summary'],
  coverageThreshold: {
    './src/modules/accounts-wallet/domain/': { lines: 70 },
    './src/modules/accounts-wallet/application/': { lines: 70 },
    './src/modules/fees-commissions/domain/': { lines: 70 },
    './src/modules/fees-commissions/application/': { lines: 70 },
    './src/modules/payment-processing/domain/': { lines: 70 },
    './src/modules/payment-processing/application/': { lines: 70 },
    './src/modules/fraud-checks/domain/': { lines: 70 },
    './src/modules/fraud-checks/application/': { lines: 70 },
  },
};
