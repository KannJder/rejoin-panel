const { DatabaseSync } = require('node:sqlite');

// ⚡ CRITICAL: timeout 5 detik — kalau DB di-lock, tunggu dulu, jangan langsung throw
const db = new DatabaseSync('rejoin.db', { timeout: 5000 });

// ============================================================
//  SQLite Concurrency Fix — WAJIB untuk multi-process access
// ============================================================
// WAL mode: reader tidak block writer, writer tidak block reader
db.exec('PRAGMA journal_mode = WAL;');

// Busy timeout: kalau lock, tunggu 5000ms sebelum error
// (redundan dengan constructor option, tapi aman kalau versi Node beda)
db.exec('PRAGMA busy_timeout = 5000;');

// Synchronous NORMAL: lebih cepat + aman untuk WAL mode
db.exec('PRAGMA synchronous = NORMAL;');

// Foreign key enforcement (default OFF di SQLite)
db.exec('PRAGMA foreign_keys = ON;');
// ============================================================

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    label TEXT,
    cookie TEXT NOT NULL,
    roblox_user_id INTEGER,
    roblox_username TEXT,
    last_place_id TEXT,
    last_job_id TEXT,
    status TEXT DEFAULT 'idle',
    last_error TEXT,
    enabled INTEGER DEFAULT 1,
    auto_rejoin INTEGER DEFAULT 1,
    auto_captcha INTEGER DEFAULT 1,
    rejoin_delay INTEGER DEFAULT 15,
    last_update DATETIME,
    captcha_pending INTEGER DEFAULT 0,
    captcha_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    type TEXT,
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS solver_workers (
    name TEXT PRIMARY KEY,
    group_name TEXT DEFAULT 'CAPTCHA_V2',
    status TEXT DEFAULT 'ONLINE',
    slots_total INTEGER DEFAULT 1,
    slots_busy INTEGER DEFAULT 0,
    solved_all INTEGER DEFAULT 0,
    failed_all INTEGER DEFAULT 0,
    last_heartbeat DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS solver_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    place_id TEXT,
    job_id TEXT,
    blob TEXT,
    status TEXT DEFAULT 'waiting',
    worker_name TEXT,
    result_token TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS solver_solved_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_name TEXT,
    job_id INTEGER,
    solved_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_balances (
    discord_user_id TEXT PRIMARY KEY,
    balance INTEGER DEFAULT 0,
    total_success INTEGER DEFAULT 0,
    total_failed INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS captcha_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_user_id TEXT,
    cookie TEXT NOT NULL,
    place_id TEXT,
    captcha_type TEXT DEFAULT 'v2',
    price INTEGER DEFAULT 250,
    status TEXT DEFAULT 'queued',
    charged INTEGER DEFAULT 0,
    worker_name TEXT,
    error TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

const wc = db.prepare('SELECT COUNT(*) as c FROM solver_workers').get().c;
if (wc === 0) {
  db.prepare(`INSERT INTO solver_workers (name, group_name, status, slots_total, slots_busy)
    VALUES ('jikux', 'PUBLIC', 'MAINTENANCE', 1, 0)`).run();
  db.prepare(`INSERT INTO solver_workers (name, group_name, status, slots_total, slots_busy)
    VALUES ('press-v2-1', 'CAPTCHA_V2', 'ONLINE', 19, 0)`).run();
}

const wrap = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      get: (...p) => stmt.get(...p),
      all: (...p) => stmt.all(...p),
      run: (...p) => {
        const info = stmt.run(...p);
        return { lastInsertRowid: info.lastInsertRowid, changes: info.changes };
      }
    };
  },
  exec: (sql) => db.exec(sql)
};

module.exports = wrap;
