require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./db');
const roblox = require('./roblox');
const solver = require('./solver-manager');

const app = express();
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.PANEL_BOT_TOKEN || '';
const BOT_USER_ID = Number(process.env.PANEL_BOT_USER_ID || 1);
const PRICE = { v1: 500, v2: 250 };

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
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
};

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

app.get('/api/accounts', auth, (req, res) => {
  const rows = db.prepare(`SELECT id, label, roblox_user_id, roblox_username, last_place_id,
    last_job_id, status, last_error, enabled, auto_rejoin, auto_captcha, rejoin_delay,
    captcha_pending, captcha_at, last_update FROM accounts WHERE user_id=? ORDER BY id DESC`)
    .all(req.session.userId);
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
    label=COALESCE(?,label) WHERE id=?`).run(
      enabled ?? null, auto_rejoin ?? null, auto_captcha ?? null,
      rejoin_delay ?? null, label ?? null, acc.id
    );
  res.json({ ok: true });
});

app.delete('/api/accounts/:id', auth, (req, res) => {
  db.prepare('DELETE FROM accounts WHERE id=? AND user_id=?').run(req.params.id, req.session.userId);
  res.json({ ok: true });
});

app.post('/api/accounts/:id/rejoin', auth, async (req, res) => {
  const acc = db.prepare('SELECT * FROM accounts WHERE id=? AND user_id=?')
    .get(req.params.id, req.session.userId);
  if (!acc) return res.status(404).json({ error: 'Not found' });
  if (!acc.last_place_id) return res.status(400).json({ error: 'Place ID belum tercatat' });
  try {
    await roblox.launchRoblox(acc.last_place_id, acc.last_job_id);
    db.prepare(`UPDATE accounts SET status='rejoining', last_update=CURRENT_TIMESTAMP WHERE id=?`).run(acc.id);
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
  const rows = db.prepare('SELECT * FROM events WHERE account_id=? ORDER BY id DESC LIMIT 50')
    .all(req.params.accountId);
  res.json(rows);
});

app.get('/api/solver/overview', auth, (req, res) => res.json(solver.getOverview()));

app.post('/api/solver/register', (req, res) => {
  const { name, group_name, status, slots_total } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name wajib' });
  res.json({ ok: true, worker: solver.registerWorker({ name, group_name, status, slots_total }) });
});

app.post('/api/solver/enqueue', auth, (req, res) => {
  const { account_id, place_id, job_id, blob } = req.body || {};
  res.json({ ok: true, jobId: solver.enqueueJob({ account_id, place_id, job_id, blob }) });
});

app.post('/api/solver/claim', (req, res) => {
  const { worker } = req.body || {};
  if (!worker) return res.status(400).json({ error: 'worker wajib' });
  res.json({ ok: true, job: solver.claimJob(worker) });
});

app.post('/api/solver/joining', (req, res) => {
  const { jobId, worker } = req.body || {};
  if (jobId && worker) solver.markJoining(jobId, worker);
  res.json({ ok: true });
});

app.post('/api/solver/complete', (req, res) => {
  const { jobId, worker, ok = true, token = null, error = null } = req.body || {};
  if (!jobId || !worker) return res.status(400).json({ error: 'jobId & worker wajib' });
  solver.completeJob({ jobId, workerName: worker, ok, token, error });
  res.json({ ok: true });
});

app.post('/api/solver/worker-status', auth, (req, res) => {
  const { name, status } = req.body || {};
  if (!name || !status) return res.status(400).json({ error: 'name & status wajib' });
  db.prepare(`UPDATE solver_workers SET status=?, last_heartbeat=? WHERE name=?`)
    .run(status, new Date().toISOString().replace('T', ' ').slice(0, 19), name);
  res.json({ ok: true });
});

app.post('/api/captcha/submit', auth, (req, res) => {
  const { discord_user_id, cookie, place_id, captcha_type } = req.body || {};
  if (!cookie) return res.status(400).json({ error: 'cookie wajib' });
  const type = (captcha_type || 'v2').toLowerCase();
  if (!PRICE[type]) return res.status(400).json({ error: 'type harus v1 atau v2' });
  const uid = String(discord_user_id || 'web');
  const bal = db.prepare('SELECT * FROM user_balances WHERE discord_user_id=?').get(uid);
  if (!bal) db.prepare('INSERT INTO user_balances (discord_user_id, balance) VALUES (?, 0)').run(uid);
  const info = db.prepare(`INSERT INTO captcha_orders
    (discord_user_id, cookie, place_id, captcha_type, price, status)
    VALUES (?,?,?,?,?,'queued')`).run(uid, cookie.trim(), place_id || null, type, PRICE[type]);
  res.json({ ok: true, orderId: info.lastInsertRowid, price: PRICE[type], type });
});

app.get('/api/captcha/order/:id', auth, (req, res) => {
  const o = db.prepare(`SELECT id, captcha_type, price, status, charged, error, updated_at
    FROM captcha_orders WHERE id=?`).get(req.params.id);
  if (!o) return res.status(404).json({ error: 'Not found' });
  res.json(o);
});

app.post('/api/captcha/claim', (req, res) => {
  const { worker } = req.body || {};
  if (!worker) return res.status(400).json({ error: 'worker wajib' });
  const order = db.prepare(`SELECT * FROM captcha_orders WHERE status='queued' ORDER BY id ASC LIMIT 1`).get();
  if (!order) return res.json({ ok: true, order: null });
  const bal = db.prepare('SELECT balance FROM user_balances WHERE discord_user_id=?').get(order.discord_user_id);
  if (!bal || bal.balance < order.price) {
    db.prepare(`UPDATE captcha_orders SET status='failed', error='Saldo tidak cukup',
      updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(order.id);
    return res.json({ ok: true, order: null });
  }
  db.prepare(`UPDATE captcha_orders SET status='processing', worker_name=?,
    updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(worker, order.id);
  res.json({ ok: true, order: db.prepare('SELECT * FROM captcha_orders WHERE id=?').get(order.id) });
});

app.post('/api/captcha/report', (req, res) => {
  const { orderId, worker, success, error } = req.body || {};
  const order = db.prepare('SELECT * FROM captcha_orders WHERE id=?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (success) {
    db.prepare('UPDATE user_balances SET balance = balance - ? WHERE discord_user_id=?')
      .run(order.price, order.discord_user_id);
    db.prepare(`UPDATE captcha_orders SET status='success', charged=1,
      worker_name=COALESCE(?, worker_name), updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(worker ?? null, orderId);
    db.prepare(`UPDATE user_balances SET total_success = total_success + 1,
      updated_at=CURRENT_TIMESTAMP WHERE discord_user_id=?`).run(order.discord_user_id);
  } else {
    db.prepare(`UPDATE captcha_orders SET status='failed', charged=0, error=?,
      worker_name=COALESCE(?, worker_name), updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(error || 'failed', worker ?? null, orderId);
    db.prepare(`UPDATE user_balances SET total_failed = total_failed + 1,
      updated_at=CURRENT_TIMESTAMP WHERE discord_user_id=?`).run(order.discord_user_id);
  }
  res.json({ ok: true });
});

app.get('/api/captcha/balance/:discordId', auth, (req, res) => {
  const b = db.prepare('SELECT * FROM user_balances WHERE discord_user_id=?').get(req.params.discordId);
  res.json(b || { discord_user_id: req.params.discordId, balance: 0, total_success: 0, total_failed: 0 });
});

app.post('/api/captcha/topup', auth, (req, res) => {
  const { discord_user_id, amount } = req.body || {};
  if (!discord_user_id || !amount) return res.status(400).json({ error: 'isi lengkap' });
  const exist = db.prepare('SELECT * FROM user_balances WHERE discord_user_id=?').get(discord_user_id);
  if (!exist) {
    db.prepare('INSERT INTO user_balances (discord_user_id, balance) VALUES (?, ?)').run(discord_user_id, amount);
  } else {
    db.prepare('UPDATE user_balances SET balance = balance + ?, updated_at=CURRENT_TIMESTAMP WHERE discord_user_id=?')
      .run(amount, discord_user_id);
  }
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => console.log(`✅ Panel: http://localhost:${PORT}`));
