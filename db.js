const Database = require('@mmmbuto/better-sqlite3-termux');
const db = new Database('rejoin.db');

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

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
    captcha_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER,
    type TEXT,
    message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

module.exports = db;
