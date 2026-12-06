require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const webpush = require('web-push');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const { router: authRouter, requireAuth } = require('./auth');
const cache = require('./reminder-cache');
const { buildPayload, LANGS } = require('./messages');
const { dueTimes, markPastAsSent, todayIn, ALL_DAYS, addDays } = require('./scheduler');

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, SESSION_SECRET } = process.env;
const isProd = process.env.NODE_ENV === 'production';

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error('Missing VAPID keys. Run:  npm run keys');
  process.exit(1);
}
if (!SESSION_SECRET || SESSION_SECRET.length < 16) {
  console.error('Missing SESSION_SECRET (at least 16 characters). Run:  npm run keys');
  process.exit(1);
}
webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:you@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const app = express();
if (isProd) app.set('trust proxy', 1); // Render puts one proxy in front of the app

app.use(helmet({
  contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } } // keeps http://localhost working
}));
app.use(express.json({ limit: '100kb' }));

// Health check: used by the keep-awake pinger (Part 14).
// It deliberately does NOT ask the database, so pinging it never wakes the free Neon database.
app.get('/health', (req, res) => res.json({ ok: true }));

// The folder may be named "public" or "Public" (Windows does not care, Render's Linux does).
const PUBLIC_DIR = ['public', 'Public'].map((d) => path.join(__dirname, d)).find((d) => fs.existsSync(d)) || path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR));

// "Remember me": the login lasts 90 days and is renewed every time the app is used.
app.use(session({
  name: 'medremind.sid',
  secret: SESSION_SECRET,
  store: new PgSession({ pool: db.pool, tableName: 'user_sessions', createTableIfMissing: true, pruneSessionInterval: false }),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    maxAge: 90 * 24 * 60 * 60 * 1000,
    httpOnly: true,       // JavaScript on the page cannot read the cookie
    sameSite: 'lax',
    secure: isProd        // only sent over https when online
  }
}));

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------- push helpers ----------
// Sends one notification to every phone/browser this person has turned reminders on for.
async function pushToUser(userId, payload, onlyEndpoint = null) {
  const r = onlyEndpoint
    ? await db.query('SELECT endpoint, subscription FROM devices WHERE user_id = $1 AND endpoint = $2', [userId, onlyEndpoint])
    : await db.query('SELECT endpoint, subscription FROM devices WHERE user_id = $1', [userId]);
  let delivered = 0;
  for (const d of r.rows) {
    try {
      // TTL 3600 = if the phone is off, still deliver within 1 hour. urgency high = wake the phone.
      await webpush.sendNotification(d.subscription, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
      delivered++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        console.log('Subscription expired, removing device.');
        await db.query('DELETE FROM devices WHERE endpoint = $1', [d.endpoint]);
      } else {
        console.error('Push failed:', err.statusCode || '', err.body || err.message);
      }
    }
  }
  return delivered;
}

const asyncRoute = (fn) => (req, res, next) => fn(req, res, next).catch(next);

const rowToReminder = (r, today) => ({
  id: r.id,
  medicine: r.medicine,
  dose: r.dose,
  times: r.times,
  days: r.days,
  endDate: r.end_date || null,
  finished: Boolean(r.end_date && today > r.end_date)
});

// ---------- API ----------
app.get('/api/vapid-public-key', (req, res) => res.json({ key: VAPID_PUBLIC_KEY }));
app.use('/api', authRouter);

// Called when this phone/browser turns reminders on. Links the device to the logged-in person.
app.post('/api/subscribe', requireAuth, asyncRoute(async (req, res) => {
  const { subscription, tz } = req.body || {};
  if (!subscription || typeof subscription.endpoint !== 'string' || !subscription.keys) {
    return res.status(400).json({ code: 'bad_request', error: 'Bad subscription' });
  }
  await db.query(
    `INSERT INTO devices (endpoint, user_id, subscription) VALUES ($1, $2, $3)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, subscription = EXCLUDED.subscription`,
    [subscription.endpoint, req.userId, subscription]
  );
  if (typeof tz === 'string') {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      const r = await db.query('UPDATE users SET tz = $2 WHERE id = $1 AND tz <> $2', [req.userId, tz]);
      if (r.rowCount) cache.invalidate();
    } catch {}
  }
  res.json({ ok: true });
}));

app.post('/api/language', requireAuth, asyncRoute(async (req, res) => {
  if (!LANGS.includes(req.body.lang)) return res.status(400).json({ code: 'bad_request', error: 'Bad language' });
  await db.query('UPDATE users SET lang = $2 WHERE id = $1', [req.userId, req.body.lang]);
  cache.invalidate();
  res.json({ ok: true });
}));

app.get('/api/reminders', requireAuth, asyncRoute(async (req, res) => {
  const u = await db.query('SELECT tz FROM users WHERE id = $1', [req.userId]);
  const today = todayIn(u.rows[0].tz);
  const r = await db.query(
    `SELECT id, medicine, dose, times, days, to_char(end_date, 'YYYY-MM-DD') AS end_date
     FROM reminders WHERE user_id = $1 ORDER BY created_at`,
    [req.userId]
  );
  res.json(r.rows.map((row) => rowToReminder(row, today)));
}));

app.post('/api/reminders', requireAuth, asyncRoute(async (req, res) => {
  const medicine = String(req.body.medicine || '').trim().slice(0, 100);
  const dose = String(req.body.dose || '').trim().slice(0, 50);
  const times = [...new Set(Array.isArray(req.body.times) ? req.body.times : [])].filter((t) => TIME_RE.test(t)).sort();
  // Days of the week: 0 = Sunday ... 6 = Saturday. If none are sent, it means every day.
  const days = req.body.days === undefined
    ? ALL_DAYS
    : [...new Set(Array.isArray(req.body.days) ? req.body.days : [])]
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  // Number of days the course lasts. Empty = no end date.
  const rawDuration = req.body.durationDays;
  const durationDays = rawDuration === undefined || rawDuration === null || rawDuration === '' ? null : Number(rawDuration);
  if (!medicine || times.length === 0 || times.length > 10) {
    return res.status(400).json({ code: 'bad_request', error: 'Enter a medicine name and 1 to 10 valid times.' });
  }
  if (days.length === 0) {
    return res.status(400).json({ code: 'bad_request', error: 'Choose at least one day of the week.' });
  }
  if (durationDays !== null && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365)) {
    return res.status(400).json({ code: 'bad_request', error: 'Number of days must be between 1 and 365.' });
  }
  const count = await db.query('SELECT count(*)::int AS n FROM reminders WHERE user_id = $1', [req.userId]);
  if (count.rows[0].n >= 100) {
    return res.status(400).json({ code: 'bad_request', error: 'You can save up to 100 reminders.' });
  }
  const u = await db.query('SELECT tz FROM users WHERE id = $1', [req.userId]);
  const tz = u.rows[0].tz;
  const startDate = todayIn(tz);
  const endDate = durationDays ? addDays(startDate, durationDays - 1) : null; // today counts as day 1
  const reminder = { id: crypto.randomUUID(), times, lastSent: {} };
  markPastAsSent(reminder, tz); // times that already passed today do not ring now
  await db.query(
    `INSERT INTO reminders (id, user_id, medicine, dose, times, days, start_date, end_date, last_sent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [reminder.id, req.userId, medicine, dose, times, days, startDate, endDate, reminder.lastSent]
  );
  cache.invalidate();
  res.json({ id: reminder.id, medicine, dose, times, days, endDate });
}));

app.delete('/api/reminders/:id', requireAuth, asyncRoute(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ code: 'bad_request', error: 'Bad id' });
  await db.query('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [req.params.id, req.userId]);
  cache.invalidate();
  res.json({ ok: true });
}));

app.post('/api/test', requireAuth, asyncRoute(async (req, res) => {
  const u = await db.query('SELECT lang FROM users WHERE id = $1', [req.userId]);
  const delivered = await pushToUser(req.userId, buildPayload(u.rows[0].lang, null), req.body.endpoint || null);
  res.json({ ok: delivered > 0 });
}));

// Anything unexpected: log it, and answer with a plain message (no secrets leak out).
app.use('/api', (req, res) => res.status(404).json({ code: 'bad_request', error: 'Not found' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('Server error:', err);
  res.status(500).json({ code: 'server', error: 'Something went wrong. Please try again.' });
});

// ---------- the scheduler: checks every 30 seconds ----------
async function loadSchedule() {
  const r = await db.query(
    `SELECT r.id, r.user_id, r.medicine, r.dose, r.times, r.days, r.last_sent,
            to_char(r.end_date, 'YYYY-MM-DD') AS end_date, u.lang, u.tz
     FROM reminders r JOIN users u ON u.id = r.user_id
     WHERE r.end_date IS NULL OR r.end_date >= (now() AT TIME ZONE 'UTC')::date - 2`
  );
  cache.set(r.rows.map((row) => ({
    userId: row.user_id, lang: row.lang, tz: row.tz,
    reminder: { id: row.id, medicine: row.medicine, dose: row.dose, times: row.times, days: row.days, endDate: row.end_date, lastSent: row.last_sent || {} }
  })));
}

let ticking = false;
async function tick(now = new Date()) {
  if (ticking) return;
  ticking = true;
  try {
    if (!cache.get()) await loadSchedule(); // only touches the database when something changed
    for (const { userId, lang, tz, reminder } of cache.get() || []) {
      const due = dueTimes(reminder, tz, now);
      if (due.length === 0) continue;
      const today = todayIn(tz, now);
      for (const t of due) reminder.lastSent[t] = today; // mark first so it never rings twice
      console.log(`[${now.toISOString()}] Sending "${reminder.medicine}" for ${due.join(', ')}`);
      try { await db.query('UPDATE reminders SET last_sent = $2 WHERE id = $1', [reminder.id, reminder.lastSent]); }
      catch (e) { console.error('Could not save last_sent:', e.message); }
      await pushToUser(userId, buildPayload(lang, reminder));
    }
  } finally {
    ticking = false;
  }
}

async function main() {
  await db.init();
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => console.log(`Medicine reminder running at http://localhost:${port}`));
  const run = () => tick().catch((e) => console.error('tick error', e.message));
  // DISABLE_SCHEDULER=1 (put it in your LOCAL .env once the app is online) stops this copy from
  // sending reminders, so the online copy and your laptop never send the same reminder twice.
  const schedulerOn = process.env.DISABLE_SCHEDULER !== '1';
  if (!schedulerOn) console.log('Reminder sending is OFF on this copy (DISABLE_SCHEDULER=1).');
  if (schedulerOn) run(); // check straight away, in case the server just woke up
  const timer = setInterval(() => { if (schedulerOn) run(); }, 30 * 1000);
  // Remove login sessions that have expired (once a day, so the database can sleep in between).
  const prune = () => db.query('DELETE FROM user_sessions WHERE expire < now()').catch(() => {});
  prune();
  const pruneTimer = setInterval(prune, 24 * 60 * 60 * 1000);
  const stop = () => { clearInterval(timer); clearInterval(pruneTimer); server.close(() => db.pool.end().finally(() => process.exit(0))); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) {
  main().catch((e) => { console.error('Could not start:', e.message); process.exit(1); });
}

module.exports = { app, tick, invalidateSchedule: cache.invalidate };
