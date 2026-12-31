// Prarthana Bhavan members app (app.prarthanabhavan.com) on Cloudflare.
// The files in "public" are the app itself. This small worker adds church notifications:
//   /api/push-config   the app asks for the public Web Push key (VAPID_KEY setting in Cloudflare)
//   /api/subscribe     a phone that turned notifications on joins the list for its language
//   /api/unsubscribe   a phone that turned them off leaves the list
//   /api/send          only the owner (signed in on prarthanabhavan.com/admin) sends a message or cancels a meeting
//   every 15 minutes   Bible Quiz reminder: reads today's quizzes from the Bible Quiz app and reminds everyone
//                      at 6 pm (or 2 hours before, if the quiz starts earlier than 8 pm)
// Settings in Cloudflare (Worker "app", Settings, Variables and Secrets):
//   FIREBASE_SERVICE_ACCOUNT  (secret)  the whole key file from Firebase, Project settings, Service accounts
//   VAPID_KEY                 (text)    Firebase, Project settings, Cloud Messaging, Web Push certificates, Key pair
//   OWNER_EMAILS              (text, optional) who may send, comma separated. Default: the homepage owner.

const PROJECT = 'prarthana-bhavan', API_KEY = 'AIzaSyAEygarwzM_-wKenS5Ybmdu_QEgNSz_Hpw';
const QUIZ_DB = 'https://pb-quiz-2-default-rtdb.firebaseio.com';
const DEFAULT_OWNERS = 'matthewperike@gmail.com';
const LANGS = ['en', 'kn', 'hi', 'te'];
const topicOf = l => 'pb-' + (LANGS.includes(l) ? l : 'en');
const ALLOW_ORIGINS = ['https://prarthanabhavan.com', 'https://www.prarthanabhavan.com', 'https://app.prarthanabhavan.com'];

/* ---------- words used in automatic notifications ---------- */
const WORDS = {
  en: { quizT: 'Bible Quiz tonight', quizTday: 'Bible Quiz today', item: (t, at) => `${t} at ${at}`, join: 'Join from the app.',
        cancelT: (n, when) => `No ${n} ${when}`, tomorrow: 'tomorrow', today: 'today', on: d => 'on ' + d, off: 'is cancelled.' },
  kn: { quizT: 'ಇಂದು ರಾತ್ರಿ ಬೈಬಲ್ ಕ್ವಿಜ್', quizTday: 'ಇಂದು ಬೈಬಲ್ ಕ್ವಿಜ್', item: (t, at) => `${t}, ${at}ಕ್ಕೆ`, join: 'ಆ್ಯಪ್‌ನಿಂದ ಸೇರಿರಿ.',
        cancelT: (n, when) => `${when} ${n} ಇರುವುದಿಲ್ಲ`, tomorrow: 'ನಾಳೆ', today: 'ಇಂದು', on: d => d + 'ರಂದು', off: 'ರದ್ದಾಗಿದೆ.' },
  hi: { quizT: 'आज रात बाइबल क्विज़', quizTday: 'आज बाइबल क्विज़', item: (t, at) => `${t}, ${at} बजे`, join: 'ऐप से जुड़ें।',
        cancelT: (n, when) => `${when} ${n} नहीं होगी`, tomorrow: 'कल', today: 'आज', on: d => d + ' को', off: 'रद्द है।' },
  te: { quizT: 'ఈ రాత్రి బైబిల్ క్విజ్', quizTday: 'ఈ రోజు బైబిల్ క్విజ్', item: (t, at) => `${t}, ${at}కు`, join: 'యాప్ నుండి చేరండి.',
        cancelT: (n, when) => `${when} ${n} ఉండదు`, tomorrow: 'రేపు', today: 'ఈ రోజు', on: d => d + 'న', off: 'రద్దు చేయబడింది.' }
};
const LOCALE = { en: 'en-IN', kn: 'kn-IN', hi: 'hi-IN', te: 'te-IN' };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      const cors = corsFor(req);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      try { return await api(url, req, env, cors); }
      catch (e) { return json({ error: String(e && e.message || e) }, 500, cors); }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(quizReminders(env, new Date(event.scheduledTime || Date.now()))); }
};

function corsFor(req) {
  const o = req.headers.get('origin') || '';
  return ALLOW_ORIGINS.includes(o) ? { 'access-control-allow-origin': o, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'vary': 'origin' } : {};
}
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

async function api(url, req, env, cors) {
  const p = url.pathname;
  if (p === '/api/push-config') return json({ vapid: env.VAPID_KEY || '', ready: !!(env.VAPID_KEY && env.FIREBASE_SERVICE_ACCOUNT) }, 200, cors);
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, cors);
  const body = await req.json().catch(() => ({}));
  if (p === '/api/subscribe') {
    const token = cleanToken(body.token); if (!token) return json({ error: 'No phone token.' }, 400, cors);
    const lang = LANGS.includes(body.lang) ? body.lang : 'en';
    const at = await accessToken(env);
    await Promise.all(LANGS.filter(l => l !== lang).map(l => topics(at, 'batchRemove', topicOf(l), [token]).catch(() => {})));
    await topics(at, 'batchAdd', topicOf(lang), [token]);
    return json({ ok: true, lang }, 200, cors);
  }
  if (p === '/api/unsubscribe') {
    const token = cleanToken(body.token); if (!token) return json({ error: 'No phone token.' }, 400, cors);
    const at = await accessToken(env);
    await Promise.all(LANGS.map(l => topics(at, 'batchRemove', topicOf(l), [token]).catch(() => {})));
    return json({ ok: true }, 200, cors);
  }
  if (p === '/api/send') {
    const who = await ownerEmail(env, body.idToken);
    if (!who) return json({ error: 'Only the owner can send notifications.' }, 403, cors);
    let msgs;
    if (body.kind === 'cancel') msgs = cancelMessages(body, new Date());
    else {
      const title = clip(body.title || 'Prarthana Bhavan', 70), text = clip(body.body, 240);
      if (!text) return json({ error: 'Type a message first.' }, 400, cors);
      msgs = Object.fromEntries(LANGS.map(l => [l, { title, body: text }]));
    }
    const link = safeLink(body.link || (body.kind === 'cancel' ? '/?open=cal' : '/'));
    const sent = await sendAll(env, msgs, link, body.kind === 'cancel' ? 'cancel-' + body.key + '-' + body.date : 'msg-' + Date.now());
    return json({ ok: true, sent, by: who }, 200, cors);
  }
  return json({ error: 'Not found.' }, 404, cors);
}

const cleanToken = t => (typeof t === 'string' && /^[\w:.\-]{20,4096}$/.test(t)) ? t : '';
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const safeLink = l => (typeof l === 'string' && /^\/[\w\-/?=&.%]*$/.test(l)) ? l : '/';

async function ownerEmail(env, idToken) {
  if (typeof idToken !== 'string' || idToken.length < 100) return '';
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken }) });
  if (!r.ok) return '';
  const u = ((await r.json()).users || [])[0]; const em = String(u && u.email || '').toLowerCase();
  const owners = String(env.OWNER_EMAILS || DEFAULT_OWNERS).toLowerCase().split(/[\s,]+/).filter(Boolean);
  return em && owners.includes(em) ? em : '';
}

/* ---------- meeting cancelled: the words in each language ---------- */
export function cancelMessages(b, now) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : '';
  const d = new Date(date + 'T00:00:00Z'), istNow = new Date(now.getTime() + 330 * 60000);
  const todayK = istNow.toISOString().slice(0, 10), tomK = new Date(istNow.getTime() + 864e5).toISOString().slice(0, 10);
  const name = b.name || {}, note = b.note || {};
  return Object.fromEntries(LANGS.map(l => {
    const W = WORDS[l], nm = clip(name[l] || name.en || 'meeting', 60);
    const dayTxt = new Intl.DateTimeFormat(LOCALE[l], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
    const when = date === todayK ? W.today : date === tomK ? W.tomorrow : W.on(dayTxt);
    const nt = clip(note[l] || note.en || '', 160);
    return [l, { title: W.cancelT(nm, when), body: nm + ' (' + dayTxt + ') ' + W.off + (nt ? ' ' + nt : '') }];
  }));
}

/* ---------- Bible Quiz reminders ---------- */
const REMIND_AT = 18 * 60;   // 6 pm
export function reminderMinute(quizMin) { return quizMin >= REMIND_AT + 120 ? REMIND_AT : Math.max(7 * 60, quizMin - 120); }
export function quizMinute(t) {
  const m = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i.exec(String(t || '').trim()); if (!m) return null;
  let h = +m[1]; const ap = (m[3] || '').toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
  return h * 60 + +m[2];
}
const PERIOD = { kn: ['ಬೆಳಿಗ್ಗೆ', 'ಮಧ್ಯಾಹ್ನ', 'ಸಂಜೆ', 'ರಾತ್ರಿ'], hi: ['सुबह', 'दोपहर', 'शाम', 'रात'], te: ['ఉదయం', 'మధ్యాహ్నం', 'సాయంత్రం', 'రాత్రి'] };
export function clock(min, l) {
  const h = Math.floor(min / 60), hm = (h % 12 || 12) + ':' + String(min % 60).padStart(2, '0');
  if (!PERIOD[l]) return hm + (h < 12 ? ' am' : ' pm');
  return PERIOD[l][h < 12 ? 0 : h < 16 ? 1 : h < 19 ? 2 : 3] + ' ' + hm;
}

// the quizzes whose reminder falls in this 15-minute slot
export function dueQuizzes(schedule, now) {
  const ist = new Date(now.getTime() + 330 * 60000), k = ist.toISOString().slice(0, 10);
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes(), slot = Math.floor(nowMin / 15);
  return Object.entries(schedule || {}).map(([id, e]) => ({ id, ...(e || {}) }))
    .filter(e => e.date === k && !e.cancelled && !e.skipped)
    .map(e => ({ ...e, min: quizMinute(e.time || e.startTime) })).filter(e => e.min != null)
    .filter(e => Math.floor(reminderMinute(e.min) / 15) === slot && e.min > nowMin)
    .sort((a, b) => a.min - b.min);
}
export function quizMessages(due) {
  return Object.fromEntries(LANGS.map(l => {
    const W = WORDS[l], list = due.map(e => W.item(clip(e.title || e.bookName || 'Bible Quiz', 60), clock(e.min, l))).join(' · ');
    return [l, { title: due[0].min >= 17 * 60 ? W.quizT : W.quizTday, body: list + (l === 'hi' ? '। ' : '. ') + W.join }];
  }));
}
async function quizReminders(env, now) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return;
  const r = await fetch(QUIZ_DB + '/schedule.json'); if (!r.ok) return;
  const due = dueQuizzes(await r.json(), now); if (!due.length) return;
  await sendAll(env, quizMessages(due), '/?open=quiz', 'quiz-' + due[0].date);
}

/* ---------- sending through Firebase Cloud Messaging ---------- */
async function sendAll(env, msgs, link, tag) {
  const at = await accessToken(env);
  const res = await Promise.all(LANGS.map(async l => {
    const m = msgs[l] || msgs.en;
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`, {
      method: 'POST', headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { topic: topicOf(l), data: { title: m.title, body: m.body, link, tag: String(tag).slice(0, 60) }, webpush: { headers: { Urgency: 'high', TTL: '43200' } } } })
    });
    return r.ok;
  }));
  return res.filter(Boolean).length;
}
async function topics(at, action, topic, tokens) {
  const r = await fetch('https://iid.googleapis.com/iid/v1:' + action, {
    method: 'POST', headers: { authorization: 'Bearer ' + at, access_token_auth: 'true', 'content-type': 'application/json' },
    body: JSON.stringify({ to: '/topics/' + topic, registration_tokens: tokens })
  });
  if (!r.ok) throw new Error('Could not ' + (action === 'batchAdd' ? 'add' : 'remove') + ' this phone (' + r.status + ').');
  return r.json();
}

// a Google access token from the service account key, kept for 50 minutes
let TOKEN = { v: '', exp: 0 };
async function accessToken(env) {
  if (TOKEN.v && Date.now() < TOKEN.exp) return TOKEN.v;
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error('Notifications are not set up yet: FIREBASE_SERVICE_ACCOUNT is missing in Cloudflare.');
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), iat = Math.floor(Date.now() / 1000);
  const b64 = o => btoa(typeof o === 'string' ? o : String.fromCharCode(...new Uint8Array(o))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64(unescape(encodeURIComponent(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }))));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + head + '.' + claim + '.' + sig });
  const j = await r.json(); if (!j.access_token) throw new Error('Google did not accept the service account key.');
  TOKEN = { v: j.access_token, exp: Date.now() + 50 * 60000 };
  return TOKEN.v;
}
