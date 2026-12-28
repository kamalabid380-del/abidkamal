const { Pool } = require('pg');
const crypto = require('crypto');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Add the Neon connection string to the Vercel project environment.');
}
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000
});
let ready;
async function initDb() {
  if (!ready) ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS portfolio_admins (
        id BIGSERIAL PRIMARY KEY, username VARCHAR(30) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS portfolio_projects (
        id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
        summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
        image TEXT NOT NULL DEFAULT '', skills TEXT[] NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS portfolio_posts (
        id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
        body TEXT NOT NULL DEFAULT '', linked_project_id BIGINT UNIQUE REFERENCES portfolio_projects(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  })().catch(err => { ready = null; throw err; });
  return ready;
}
const query = async (...args) => { await initDb(); return pool.query(...args); };
async function transaction(callback) {
  await initDb();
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
}
const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
module.exports = { pool, query, transaction, initDb, hashPassword };
