const { execSync } = require('node:child_process');

module.exports = async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set to run integration tests');
  }
  execSync('npx node-pg-migrate up -m migrations', {
    stdio: 'inherit',
    env: process.env,
  });
};