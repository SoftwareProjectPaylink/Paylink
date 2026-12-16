const { jest: unit } = require('../package.json');

/** @type {import('jest').Config} */
module.exports = {
  ...unit,
  rootDir: '..',
  testRegex: 'src/.*\.(spec|int-spec)\.ts$',
  globalSetup: '<rootDir>/test/int-global-setup.ts',
  collectCoverage: true,
  collectCoverageFrom: [
    'src/modules/**/{domain,application}/**/*.ts',
    '!**/*.spec.ts',
    '!**/*.int-spec.ts',
    '!**/*.module.ts',
    '!**/api/**',
    '!**/infrastructure/**',
    '!**/main.ts',
    '!**/*.d.ts',
  ],
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'html', 'lcov', 'json', 'json-summary'],
  coverageThreshold: unit.coverageThreshold,
};
