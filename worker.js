require('dotenv').config();
const db = require('./db');
const roblox = require('./roblox');
const { detectCaptcha } = require('./captcha');

const POLL_INTERVAL = 10_000;
const REJOIN_COOLDOWN = 30_000;

const disconnectedAt = new Map();
const lastRejoin = new Map();

function logEvent(accountId, type, message) {
  db.prepare('INSERT INTO events (account_id, type, message) VALUES (?,?,?)')
    .run(accountId, type, message);
}

async function processAccount(acc) {
  // Kalau captcha pending — skip, tunggu user solve
  if (acc.captcha_pending) {
    db.prepare('UPDATE accounts SET status=?, last_update=CURRENT_TIMESTAMP WHERE id=?')
      .run('captcha', acc.id);
    return;
  }

  try {
    const p = await roblox.getPresence(acc.cookie, acc.roblox_user_id);
    const inGame = p && p.userPresenceType === 2 && p.gameId;

    if (inGame) {
      disconnectedAt.delete(acc.id);
      db.prepare(`UPDATE accounts SET
        last_place_id=?, last_job_id=?, status='in-game', last_error=NULL,
        captcha_pending=0, last_update=CURRENT_TIMESTAMP WHERE id=?`)
        .run(String(p.placeId), p.gameId, acc.id);
      return;
    }

    // Hitung delay disconnect
    if (!disconnectedAt.has(acc.id)) disconnectedAt.set(acc.id, Date.now());
    const wait = (acc.rejoin_delay || 15) * 1000;
    if (Date.now() - disconnectedAt.get(acc.id) < wait) {
      db.prepare('UPDATE accounts SET status=?, last_update=CURRENT_TIMESTAMP WHERE id=?')
        .run('disconnected', acc.id);
      return;
    }

    if (!acc.auto_rejoin || !acc.last_place_id) {
      db.prepare('UPDATE accounts SET status=?, last_update=CURRENT_TIMESTAMP WHERE id=?')
        .run('idle', acc.id);
      return;
    }

    const now = Date.now();
    if (now - (lastRejoin.get(acc.id) || 0) < REJOIN_COOLDOWN) {
      db.prepare('UPDATE accounts SET status=?, last_update=CURRENT_TIMESTAMP WHERE id=?')
        .run('cooldown', acc.id);
      return;
    }

    // Cek captcha sebelum rejoin
    const c = await detectCaptcha();
    if (c.detected) {
      db.prepare(`UPDATE accounts SET status='captcha', captcha_pending=1,
        captcha_at=CURRENT_TIMESTAMP, last_update=CURRENT_TIMESTAMP WHERE id=?`).run(acc.id);
      logEvent(acc.id, 'captcha', 'Captcha terdeteksi — perlu solve manual');
      console.log(`[${acc.roblox_username}] 🚨 CAPTCHA — perlu solve manual`);
      return;
    }

    // Rejoin
    await roblox.launchRoblox(acc.last_place_id, acc.last_job_id);
    lastRejoin.set(acc.id, now);
    db.prepare('UPDATE accounts SET status=?, last_update=CURRENT_TIMESTAMP WHERE id=?')
      .run('rejoining', acc.id);
    logEvent(acc.id, 'rejoin', `Rejoin ke place ${acc.last_place_id}`);
    console.log(`[${acc.roblox_username}] 🔁 Rejoin ke place ${acc.last_place_id}`);

  } catch (e) {
    console.error(`[${acc.roblox_username}] ❌ ${e.message}`);
    db.prepare(`UPDATE accounts SET status='error', last_error=?,
      last_update=CURRENT_TIMESTAMP WHERE id=?`).run(e.message, acc.id);
  }
}

async function loop() {
  const accounts = db.prepare('SELECT * FROM accounts WHERE enabled = 1').all();
  for (const acc of accounts) {
    await processAccount(acc);
    await new Promise(r => setTimeout(r, 300));
  }
}

console.log('👷 Worker aktif. Poll tiap', POLL_INTERVAL, 'ms');
loop();
setInterval(loop, POLL_INTERVAL);
