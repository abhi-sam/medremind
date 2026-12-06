// Decides which reminders are due right now, using the user's own time zone.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]; // 0 = Sunday ... 6 = Saturday
const GRACE_MINUTES = 10;

function localParts(now, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23'
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: WEEKDAYS.indexOf(get('weekday'))
  };
}

function safeLocal(now, tz) {
  try { return localParts(now, tz); } catch { return localParts(now, 'Asia/Kolkata'); }
}

// addDays('2026-11-22', 9) -> '2026-12-01'
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// Returns the times (like "08:00") of this reminder that should ring now.
// A time is due from its minute up to 10 minutes later (so a short server nap does not
// lose a reminder), only once per day,
// only on the chosen weekdays, and only until the course end date (if any).
function dueTimes(reminder, tz, now = new Date()) {
  const local = safeLocal(now, tz);
  const days = reminder.days && reminder.days.length ? reminder.days : ALL_DAYS;
  if (!days.includes(local.weekday)) return [];
  if (reminder.endDate && local.date > reminder.endDate) return [];
  return reminder.times.filter((t) => {
    const [h, m] = t.split(':').map(Number);
    const diff = local.minutes - (h * 60 + m);
    const alreadySent = reminder.lastSent && reminder.lastSent[t] === local.date;
    return diff >= 0 && diff <= GRACE_MINUTES && !alreadySent;
  });
}

// When a reminder is created, times that have already passed today are marked as
// "sent" so they do not ring immediately.
function markPastAsSent(reminder, tz, now = new Date()) {
  const local = safeLocal(now, tz);
  reminder.lastSent = reminder.lastSent || {};
  for (const t of reminder.times) {
    const [h, m] = t.split(':').map(Number);
    if (local.minutes - (h * 60 + m) >= 0) reminder.lastSent[t] = local.date;
  }
}

function todayIn(tz, now = new Date()) {
  return safeLocal(now, tz).date;
}

module.exports = { dueTimes, markPastAsSent, todayIn, ALL_DAYS, addDays };
