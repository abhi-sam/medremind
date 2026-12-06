const $ = (id) => document.getElementById(id);
let lang = localStorage.getItem('lang') || 'en';
let endpoint = null; // identifies this phone/browser to the server
let user = null;     // the logged-in person (null = logged out)
let authMode = 'login'; // 'login' or 'register'
const selectedDays = new Set([0, 1, 2, 3, 4, 5, 6]); // 0 = Sunday ... 6 = Saturday
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // show Monday first
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';

const t = (key) => (I18N[lang] && I18N[lang][key]) || I18N.en[key];

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 3500);
}

async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    const e = new Error('Network error');
    e.code = 'network';
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || 'Request failed');
    e.code = data.code || (res.status >= 500 ? 'server' : 'bad_request');
    // the login ran out (or was removed): go back to the login screen
    if (e.code === 'not_logged_in' && user) { user = null; endpoint = null; showAuth('login'); }
    throw e;
  }
  return data;
}

// Shows the error in the person's language when we know the code, else the server's text.
function errText(err) {
  return (err.code && (I18N[lang]['err_' + err.code] || I18N.en['err_' + err.code])) || err.message;
}

// ---------- language ----------
function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = t('title');
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $('lang').value = lang;
  renderDays();
  renderAuth();
  renderHello();
  renderStatus();
  if (user) loadReminders();
}

$('lang').addEventListener('change', async (e) => {
  lang = e.target.value;
  localStorage.setItem('lang', lang);
  applyLanguage();
  if (user) api('POST', '/api/language', { lang }).catch(() => {});
});

// ---------- days of the week ----------
function renderDays() {
  const box = $('days');
  box.innerHTML = '';
  for (const d of DAY_ORDER) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t('daysShort')[d];
    b.className = 'day' + (selectedDays.has(d) ? ' on' : '');
    b.setAttribute('aria-pressed', selectedDays.has(d));
    b.onclick = () => {
      if (selectedDays.has(d)) selectedDays.delete(d); else selectedDays.add(d);
      renderDays();
    };
    box.appendChild(b);
  }
}

// ---------- time inputs ----------
function addTimeRow(value = '08:00') {
  const row = document.createElement('div');
  row.className = 'time-row';
  const input = document.createElement('input');
  input.type = 'time';
  input.value = value;
  input.required = true;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '✕';
  remove.onclick = () => { if ($('times').children.length > 1) row.remove(); };
  row.append(input, remove);
  $('times').appendChild(row);
}
$('addTime').onclick = () => addTimeRow('20:00');

// ---------- push subscription ----------
function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function renderStatus() {
  const el = $('status');
  if (!pushSupported()) { el.textContent = t('unsupported'); el.className = 'status'; return; }
  if (endpoint) {
    el.textContent = '✔ ' + t('enabled');
    el.className = 'status on';
    $('enableBtn').classList.add('hidden');
    $('testBtn').classList.remove('hidden');
  } else {
    el.textContent = Notification.permission === 'denied' ? t('denied') : '';
    el.className = 'status';
    $('enableBtn').classList.remove('hidden');
    $('testBtn').classList.add('hidden');
  }
}

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('GET', '/api/vapid-public-key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key)
    });
  }
  await api('POST', '/api/subscribe', { subscription: sub.toJSON(), tz });
  endpoint = sub.endpoint;
}

$('enableBtn').onclick = async () => {
  if (!pushSupported()) return toast(t('unsupported'));
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') { renderStatus(); return toast(t('denied')); }
  try {
    await subscribe();
    renderStatus();
    loadReminders();
  } catch (err) {
    toast(errText(err));
  }
};

$('testBtn').onclick = async () => {
  try { await api('POST', '/api/test', { endpoint }); toast(t('testSent')); }
  catch (err) { toast(errText(err)); }
};

// ---------- reminders ----------
const LOCALES = { en: 'en-IN', kn: 'kn-IN', ta: 'ta-IN', te: 'te-IN' };
function formatDate(iso) { // '2026-12-01' -> '1 Dec' (in the chosen language)
  const [y, m, d] = iso.split('-').map(Number);
  try { return new Date(y, m - 1, d).toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'short' }); }
  catch { return iso; }
}

async function loadReminders() {
  const list = $('list');
  list.innerHTML = '';
  let items = [];
  if (user) {
    try { items = await api('GET', '/api/reminders'); } catch {}
  }
  $('empty').classList.toggle('hidden', items.length > 0);
  for (const r of items) {
    const li = document.createElement('li');
    const info = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = r.dose ? `${r.medicine} (${r.dose})` : r.medicine;
    const when = document.createElement('div');
    when.className = 'when';
    const days = r.days || [0, 1, 2, 3, 4, 5, 6];
    const dayText = days.length === 7
      ? t('everyDay')
      : DAY_ORDER.filter((d) => days.includes(d)).map((d) => t('daysShort')[d]).join(', ');
    let whenText = `${r.times.join(', ')} · ${dayText}`;
    if (r.endDate) {
      whenText += ' · ' + (r.finished ? t('finished') : t('until').replace('{date}', formatDate(r.endDate)));
    }
    when.textContent = whenText;
    info.append(name, when);
    const del = document.createElement('button');
    del.textContent = t('del');
    del.onclick = async () => {
      await api('DELETE', `/api/reminders/${r.id}`);
      loadReminders();
    };
    li.append(info, del);
    list.appendChild(li);
  }
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const times = [...$('times').querySelectorAll('input')].map((i) => i.value).filter(Boolean);
  if (selectedDays.size === 0) return toast(t('pickDay'));
  try {
    await api('POST', '/api/reminders', {
      medicine: $('medicine').value,
      dose: $('dose').value,
      times,
      days: [...selectedDays],
      durationDays: $('duration').value
    });
    $('medicine').value = '';
    $('dose').value = '';
    $('duration').value = '';
    toast(endpoint ? t('saved') : t('saved') + ' — ' + t('turnOnFirst'));
    loadReminders();
  } catch (err) {
    toast(errText(err));
  }
});

// ---------- login, register, log out ----------
function showAuth(mode) {
  authMode = mode;
  $('authCard').classList.remove('hidden');
  $('appView').classList.add('hidden');
  $('userBar').classList.add('hidden');
  $('authError').classList.add('hidden');
  renderAuth();
}

function renderAuth() {
  const reg = authMode === 'register';
  $('authTitle').textContent = t(reg ? 'registerTitle' : 'loginTitle');
  $('authSubmit').textContent = t(reg ? 'registerBtn' : 'loginBtn');
  $('authToggle').textContent = t(reg ? 'toLogin' : 'toRegister');
  $('nameRow').classList.toggle('hidden', !reg);
  $('passwordHint').classList.toggle('hidden', !reg);
  $('password').autocomplete = reg ? 'new-password' : 'current-password';
}

function renderHello() {
  if (user) $('helloText').textContent = t('hello').replace('{name}', user.name);
}

$('authToggle').onclick = () => showAuth(authMode === 'login' ? 'register' : 'login');

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const reg = authMode === 'register';
  const email = $('email').value.trim();
  const password = $('password').value;
  const name = $('name').value.trim();
  const showError = (msg) => { $('authError').textContent = msg; $('authError').classList.remove('hidden'); };
  if (!email || !password || (reg && !name)) return showError(t('fillAll'));
  $('authError').classList.add('hidden');
  $('authSubmit').disabled = true;
  try {
    const body = reg ? { name, email, password, lang, tz } : { email, password, tz };
    const data = await api('POST', reg ? '/api/register' : '/api/login', body);
    $('password').value = '';
    await enterApp(data.user);
  } catch (err) {
    showError(errText(err));
  } finally {
    $('authSubmit').disabled = false;
  }
});

$('logoutBtn').onclick = async () => {
  try { await api('POST', '/api/logout', { endpoint }); } catch {}
  user = null;
  endpoint = null;
  $('list').innerHTML = '';
  showAuth('login');
};

// Shows the app for a logged-in person (also used when they come back later: "remember me").
async function enterApp(u) {
  user = u;
  if (I18N[u.lang] && u.lang !== lang) { lang = u.lang; localStorage.setItem('lang', lang); }
  $('authCard').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('userBar').classList.remove('hidden');
  applyLanguage();
  // If this device already allowed notifications, connect it to this account silently.
  if (pushSupported() && Notification.permission === 'granted') {
    try { await subscribe(); } catch {}
  }
  renderStatus();
  loadReminders();
}

// ---------- speaking aloud ----------
const SPEECH_LANG = { en: 'en-IN', kn: 'kn-IN', ta: 'ta-IN', te: 'te-IN' };

function getVoices() {
  return new Promise((resolve) => {
    const have = speechSynthesis.getVoices();
    if (have.length) return resolve(have);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500); // some phones never fire the event
  });
}

// Reads the text aloud. Returns false if this phone has no voice for the language.
async function speak(text, code) {
  if (!('speechSynthesis' in window) || !text) return false;
  const voices = await getVoices();
  const wanted = code.toLowerCase();
  const base = wanted.split('-')[0];
  const voice =
    voices.find((v) => v.lang.replace('_', '-').toLowerCase() === wanted) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base));
  if (!voice && voices.length > 0 && base !== 'en') return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice ? voice.lang : code;
  if (voice) u.voice = voice;
  u.rate = 0.9;
  speechSynthesis.speak(u);
  return true;
}

// Shows the reminder on screen with a Listen button, and tries to read it aloud.
function showSpeak(text, langKey) {
  if (!text) return;
  const code = SPEECH_LANG[langKey] || 'en-IN';
  $('speakText').textContent = text;
  $('speakCard').classList.remove('hidden');
  const say = async () => {
    const ok = await speak(text, code);
    $('speakNote').textContent = ok ? '' : t('noVoice');
  };
  $('speakBtn').onclick = say;
  say(); // tries automatically; if the phone blocks it, the Listen button works
}

$('voiceBtn').onclick = () => showSpeak(t('voiceDemo'), lang);

// The service worker tells an already-open app to speak when a notification is tapped.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'speak') showSpeak(e.data.text, e.data.lang);
  });
}

// ---------- start ----------
(async function init() {
  addTimeRow('08:00');
  applyLanguage();
  // Opened by tapping a notification while the app was closed: speak the reminder.
  const params = new URLSearchParams(location.search);
  if (params.get('speak')) {
    showSpeak(params.get('speak'), params.get('lang'));
    history.replaceState({}, '', '/');
  }
  if (pushSupported()) {
    try {
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
    } catch {}
  }
  // Is somebody already logged in on this device? (the login cookie is remembered)
  try {
    const { user: me } = await api('GET', '/api/me');
    if (me) await enterApp(me); else showAuth('login');
  } catch (err) {
    showAuth('login');
    $('authError').textContent = errText(err);
    $('authError').classList.remove('hidden');
  }
})();
