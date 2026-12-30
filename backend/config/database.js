/**
 * ============================================
 * DATABASE CONFIGURATION (PostgreSQL Pool)
 * ============================================
 */

const { Pool, types } = require('pg');

// Return PostgreSQL DATE (OID 1082) as raw 'YYYY-MM-DD' strings to prevent
// local-timezone JS Date midnight shifts across non-UTC server environments.
if (types && typeof types.setTypeParser === 'function') {
  types.setTypeParser(1082, (val) => val);
}

/**
 * Resolves PostgreSQL SSL configuration based on DB_SSL env var,
 * connection string hints, or NODE_ENV.
 */
const resolveSslConfig = (connectionString = '', env = process.env) => {
  if (env.DB_SSL === 'false') {
    return false;
  }

  if (
    env.DB_SSL === 'true' ||
    /sslmode=require|neon\.tech|render\.com/i.test(connectionString || '') ||
    env.NODE_ENV === 'production'
  ) {
    return { rejectUnauthorized: false };
  }

  return false;
};

if (!process.env.DATABASE_URL && process.env.NODE_ENV !== 'test') {
  throw new Error('DATABASE_URL environment variable is required');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: resolveSslConfig(process.env.DATABASE_URL, process.env),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

const query = async (text, params) => {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.NODE_ENV !== 'test') {
      console.log(`Query executed in ${duration}ms: ${text.substring(0, 60).replace(/\s+/g, ' ')}...`);
    }
    return res;
  } catch (error) {
    console.error('Database query error:', error.message);
    throw error;
  }
};

const transaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  query,
  transaction,
  pool,
  resolveSslConfig,
  connect: () => pool.connect(),
  getClient: () => pool.connect(),
  end: () => pool.end()
};
