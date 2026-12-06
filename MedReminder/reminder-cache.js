// Keeps all reminders in memory so the 30-second check does NOT have to ask the database.
// Why: the free Neon database goes to sleep after 5 minutes without activity, and its free
// plan only has about 400 "awake hours" a month. Asking it every 30 seconds would keep it
// awake all month and use the whole allowance. Instead we load once, and reload only when
// something changes (a reminder added/deleted, a language or time zone changed).
let cached = null;

module.exports = {
  get: () => cached,
  set: (rows) => { cached = rows; },
  invalidate: () => { cached = null; }
};
