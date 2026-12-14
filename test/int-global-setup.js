const { execSync } = require('node:child_process');
const pg = require('pg');

module.exports = async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set to run integration tests');
  }
  // Clean the schema completely so leftover functions/triggers don't block
  // subsequent local test runs. node-pg-migrate tracks runs in pgmigrations,
  // but if the globalSetup is rerun without a DROP, duplicate CREATE FUNCTION
  // will fail (code 42723: "function already exists with same argument types").
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await pool.query('GRANT ALL ON SCHEMA public TO PUBLIC');
  await pool.end();

  execSync('npx node-pg-migrate up -m migrations', {
    stdio: 'inherit',
    env: process.env,
  });
};