import { Pool } from 'pg';
import { resetTestSchema, testDatabaseUrl } from '../src/common/db/test-database';

export default async function setup() {
  // Never inherit the application's URL. Jest passes this to every suite.
  const connectionString = testDatabaseUrl(process.env.TEST_DATABASE_URL);
  process.env.DATABASE_URL = connectionString;
  process.env.NODE_ENV = 'test';
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    const client = await pool.connect().catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNREFUSED' && !process.env.TEST_DATABASE_URL) {
        throw new Error('paylink_test is offline. Start Docker Desktop and run npm run test:int:docker.', { cause: error });
      }
      throw error;
    });
    try {
      await resetTestSchema(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
