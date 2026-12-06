// Connects to the Postgres database (Neon) and creates the tables the first time.
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.error('Missing DATABASE_URL. Add it to your .env file (see Part 13).');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,                        // Neon's free plan is happy with a few connections
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000 // Neon can take a few seconds to wake up
});

pool.on('error', (err) => console.error('Database connection error:', err.message));

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            BIGSERIAL PRIMARY KEY,
      name          TEXT NOT NULL,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      lang          TEXT NOT NULL DEFAULT 'en',
      tz            TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_login    TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS devices (
      endpoint     TEXT PRIMARY KEY,
      user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subscription JSONB NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS devices_user_idx ON devices(user_id);

    CREATE TABLE IF NOT EXISTS reminders (
      id         UUID PRIMARY KEY,
      user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      medicine   TEXT NOT NULL,
      dose       TEXT NOT NULL DEFAULT '',
      times      TEXT[] NOT NULL,
      days       INT[] NOT NULL,
      start_date DATE NOT NULL,
      end_date   DATE,
      last_sent  JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS reminders_user_idx ON reminders(user_id);
  `);
}

module.exports = { pool, query: (text, params) => pool.query(text, params), init };
