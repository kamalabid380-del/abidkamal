
const crypto = require('crypto');
const express = require('express');
const { Pool } = require('pg');

const router = express.Router();

router.use(express.urlencoded({ extended: false }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const SECRET = process.env.SESSION_SECRET;

const hash = (password, salt) =>
  crypto.scryptSync(password, salt, 64).toString('hex');

const sign = value =>
  crypto.createHmac('sha256', SECRET).update(value).digest('hex');

const cookie = (res, value, age) => {
  res.setHeader(
    'Set-Cookie',
    `session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}; Secure`
  );
};

const login = (res, username) => {
  const value = Buffer.from(username).toString('hex');
  cookie(res, `${value}.${sign(value)}`, 604800);
  res.redirect(String(username).toLowerCase() === 'abid125' ? '/admin/' : '/');
};

let tableReady;

async function ensureTable() {
  if (!tableReady) {
    tableReady = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          email TEXT,
          contact TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS contact TEXT');
      await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()');

      await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx
        ON users (LOWER(username))
      `);
    })();
  }
  return tableReady;
}

router.use((req, res, next) => {
  const match = /session=([0-9a-f]+)\.([0-9a-f]+)/.exec(
    req.headers.cookie || ''
  );

  if (match && SECRET) {
    const expected = sign(match[1]);
    const actual = match[2];

    if (
      actual.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
    ) {
      try {
        res.locals.user = Buffer.from(match[1], 'hex').toString('utf8');
      } catch {}
    }
  }

  next();
});

router.get('/login/', (req, res) =>
  res.render('auth.html', { mode: 'Login' })
);

router.get('/register/', (req, res) =>
  res.render('auth.html', { mode: 'Register' })
);

router.post('/register/', async (req, res) => {
  const name = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const email = String(req.body.email || '').trim();
  const contact = String(req.body.contact || '').trim();

  const fail = error =>
    res.status(400).render('auth.html', {
      mode: 'Register',
      error
    });

  if (name.length < 3 || name.length > 30 || password.length < 8) {
    return fail('Username needs 3 to 30 characters and password at least 8.');
  }

  if (!process.env.DATABASE_URL || !SECRET) {
    return res.status(500).send('DATABASE_URL or SESSION_SECRET is missing in Vercel.');
  }

  try {
    await ensureTable();

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hash(password, salt);

    await pool.query(
      'INSERT INTO users (username, salt, password_hash, email, contact) VALUES ($1, $2, $3, $4, $5)',
      [name, salt, passwordHash, email || null, contact || null]
    );

    login(res, name);
  } catch (error) {
    if (error.code === '23505') {
      return fail('This username is already taken.');
    }

    console.error('Registration error:', error.message);
    return res.status(500).send('Registration failed. Please check database settings.');
  }
});

router.post('/login/', async (req, res) => {
  const name = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  if (!process.env.DATABASE_URL || !SECRET) {
    return res.status(500).send('DATABASE_URL or SESSION_SECRET is missing in Vercel.');
  }

  try {
    await ensureTable();

    const result = await pool.query(
      'SELECT username, salt, password_hash FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [name]
    );

    const user = result.rows[0];

    if (!user || hash(password, user.salt) !== user.password_hash) {
      return res.status(401).render('auth.html', {
        mode: 'Login',
        error: 'Wrong username or password.'
      });
    }

    login(res, user.username);
  } catch (error) {
    console.error('Login error:', error.message);
    return res.status(500).send('Login failed. Please check database settings.');
  }
});

router.post('/logout/', (req, res) => {
  cookie(res, '', 0);
  res.redirect('/');
});

module.exports = router;
