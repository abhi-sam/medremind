// Register, log in, log out, "who am I?" and the requireAuth guard.
const bcrypt = require('bcryptjs');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { query } = require('./db');
const { LANGS } = require('./messages');
const cache = require('./reminder-cache');

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// A fake hash, so a wrong email takes as long to answer as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

// At most 30 login/register tries per 15 minutes from one address.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT || 30),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ code: 'rate_limited', error: 'Too many tries. Please wait a few minutes.' })
});

const fail = (res, status, code, error) => res.status(status).json({ code, error });

const publicUser = (u) => ({ id: Number(u.id), name: u.name, email: u.email, lang: u.lang, tz: u.tz });

function validTz(tz) {
  if (typeof tz !== 'string') return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return null; }
}

// Starts a fresh session for this user (a new session id prevents "session fixation").
function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save((err2) => (err2 ? reject(err2) : resolve()));
    });
  });
}

router.post('/register', limiter, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 60);
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 200);
    const password = String(req.body.password || '');
    const lang = LANGS.includes(req.body.lang) ? req.body.lang : 'en';
    const tz = validTz(req.body.tz) || 'Asia/Kolkata';

    if (!name) return fail(res, 400, 'bad_name', 'Please enter your name.');
    if (!EMAIL_RE.test(email)) return fail(res, 400, 'bad_email', 'Please enter a valid email.');
    if (password.length < 8 || password.length > 72) {
      return fail(res, 400, 'weak_password', 'Password must be 8 to 72 characters.');
    }

    const hash = await bcrypt.hash(password, 10);
    let user;
    try {
      const r = await query(
        `INSERT INTO users (name, email, password_hash, lang, tz, last_login)
         VALUES ($1, $2, $3, $4, $5, now()) RETURNING *`,
        [name, email, hash, lang, tz]
      );
      user = r.rows[0];
    } catch (err) {
      if (err.code === '23505') return fail(res, 409, 'email_taken', 'This email is already registered. Please log in.');
      throw err;
    }
    await startSession(req, user.id);
    res.json({ user: publicUser(user) });
  } catch (err) { next(err); }
});

router.post('/login', limiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const r = await query('SELECT * FROM users WHERE email = $1', [email]);
    const user = r.rows[0];
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) return fail(res, 401, 'bad_login', 'Wrong email or password.');
    const tz = validTz(req.body.tz);
    const upd = await query(
      'UPDATE users SET last_login = now(), tz = COALESCE($2, tz) WHERE id = $1 RETURNING *',
      [user.id, tz]
    );
    if (upd.rows[0].tz !== user.tz) cache.invalidate(); // the reminder times follow the person's time zone
    await startSession(req, user.id);
    res.json({ user: publicUser(upd.rows[0]) });
  } catch (err) { next(err); }
});

// Logging out also forgets THIS phone, so it stops getting this person's reminders.
router.post('/logout', async (req, res, next) => {
  try {
    const endpoint = req.body && req.body.endpoint;
    if (req.session && req.session.userId && typeof endpoint === 'string') {
      await query('DELETE FROM devices WHERE endpoint = $1 AND user_id = $2', [endpoint, req.session.userId]);
    }
    req.session.destroy(() => {
      res.clearCookie('medremind.sid');
      res.json({ ok: true });
    });
  } catch (err) { next(err); }
});

router.get('/me', async (req, res, next) => {
  try {
    if (!req.session || !req.session.userId) return res.json({ user: null });
    const r = await query('SELECT * FROM users WHERE id = $1', [req.session.userId]);
    if (!r.rows[0]) return req.session.destroy(() => res.json({ user: null }));
    res.json({ user: publicUser(r.rows[0]) });
  } catch (err) { next(err); }
});

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) return fail(res, 401, 'not_logged_in', 'Please log in.');
  req.userId = req.session.userId;
  next();
}

module.exports = { router, requireAuth };
