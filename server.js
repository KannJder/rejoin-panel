require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./db');
const roblox = require('./roblox');

const app = express();
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.PANEL_BOT_TOKEN || '';
const BOT_USER_ID = Number(process.env.PANEL_BOT_USER_ID || 1);

app.use(express.json({ limit: '2mb' }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'ganti-ini',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const auth = (req, res, next) => {
  if (req.session.userId) return next();
  if (BOT_TOKEN && req.headers.authorization === `Bearer ${BOT_TOKEN}`) {
    req.session.userId = BOT_USER_ID;
    req.isBot = true;
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
};

// === AUTH ===
app.post('/api/register', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Isi lengkap' });
  if (password.length < 6) return res.status(400).json({ error: 'Password min 6 karakter' });
  try {
    const hash = await bcrypt.hash(password, 10);
    const info = db.prepare('INSERT INTO users (username, password) VALUES (?,?)').run(username, hash);
    req.session.userId = info.lastInsertRowid;
    res.json({ ok: true });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(400).json({ error: 'Username sudah dipakai' });
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!user || !(await bcrypt.compare(password, user.password)))
    return res.status(401).json({ error: 'Username/password salah' });
  req.session.userId = user.id;
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => { req.session.destroy(); res.json({ ok: true }); });

app.get('/api/me', auth, (req, res) => {
  const u = db.prepare('SELECT id, username FROM users WHERE id=?').get(req.session.userId);
  res.json(u || { id: req.session.userId, username: 'bot' });
});

// === ACCOUNTS ===
app.get('/api/accounts', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT id, label, roblox_user_id, roblox_username, last_place_id, last_job_id,
           status, last_error, enabled, auto_rejoin, auto_captcha, rejoin_delay,
           captcha_pending, captcha_at, last_update
    FROM accounts WHERE user_id=? ORDER BY id DESC`).all(req.session.userId);
  res.json(rows);
});

app.post('/api/accounts', auth, async (req, res) => {
  const { cookie, label } = req.body || {};
  if (!cookie) return res.status(400).json({ error: 'Cookie wajib diisi' });
  try {
    const user = await roblox.fetchUser(cookie.trim());
    const info = db.prepare(
      'INSERT INTO accounts (user_id, label, cookie, roblox_user_id, roblox_username) VALUES (?,?,?,?,?)'
    ).run(req.session.userId, label || user.name, cookie.trim(), user.id, user.name);
    res.json({ ok: true, id: info.lastInsertRowid });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.patch('/api/accounts/:id', auth, (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id=? AND user_id=?')
    .get(req.params.id, req.session.userId);
  if (!acc) return res.status(404).json({ error: 'Not found' });
  const { enabled, auto_rejoin, auto_captcha, rejoin_delay, label } = req.body || {};
  db.prepare(`UPDATE accounts SET
    enabled=COALESCE(?,enabled),
    auto_rejoin=COALESCE(?,auto_rejoin),
    auto_captcha=COALESCE(?,auto_captcha),
    rejoin_delay=COALESCE(?,rejoin_delay),
    label=COALESCE(?,label)
    WHERE id=?`).run(
      enabled ?? null, auto_rejoin ?? null, auto_captcha ?? null,
      rejoin_delay ?? null, label ?? null, acc.id
    );
  res.json({ ok: true });
});

app.delete('/api/accounts/:id', auth, (req, res) => {
  db.prepare('DELETE FROM accounts WHERE id=? AND user_id=?')
    .run(req.params.id, req.session.userId);
  res.json({ ok: true });
});

app.post('/api/accounts/:id/rejoin', auth, async (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id=? AND user_id=?')
    .get(req.params.id, req.session.userId);
  if (!acc) return res.status(404).json({ error: 'Not found' });
  if (!acc.last_place_id) return res.status(400).json({ error: 'Place ID belum tercatat' });
  try {
    await roblox.launchRoblox(acc.last_place_id, acc.last_job_id);
    db.prepare(`UPDATE accounts SET status='rejoining', last_update=CURRENT_TIMESTAMP WHERE id=?`)
      .run(acc.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/accounts/:id/captcha-solve', auth, (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id=? AND user_id=?')
    .get(req.params.id, req.session.userId);
  if (!acc) return res.status(404).json({ error: 'Not found' });
  db.prepare(`UPDATE accounts SET captcha_pending=0, status='idle',
    last_update=CURRENT_TIMESTAMP WHERE id=?`).run(acc.id);
  res.json({ ok: true });
});

app.get('/api/events/:accountId', auth, (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM events WHERE account_id=? ORDER BY id DESC LIMIT 50'
  ).all(req.params.accountId);
  res.json(rows);
});

app.listen(PORT, '0.0.0.0', () => console.log(`✅ Panel: http://localhost:${PORT}`));
