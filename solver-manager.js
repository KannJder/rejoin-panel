const db = require('./db');

const nowSql = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function registerWorker({ name, group_name = 'CAPTCHA_V2', status = 'ONLINE', slots_total = 1 }) {
  const exist = db.prepare('SELECT name FROM solver_workers WHERE name=?').get(name);
  if (exist) {
    db.prepare(`UPDATE solver_workers SET
      group_name=COALESCE(?, group_name),
      status=COALESCE(?, status),
      slots_total=COALESCE(?, slots_total),
      last_heartbeat=? WHERE name=?`)
      .run(group_name ?? null, status ?? null, slots_total ?? null, nowSql(), name);
  } else {
    db.prepare(`INSERT INTO solver_workers (name, group_name, status, slots_total, slots_busy, last_heartbeat)
      VALUES (?,?,?,?,0,?)`).run(name, group_name, status, slots_total, nowSql());
  }
  return db.prepare('SELECT * FROM solver_workers WHERE name=?').get(name);
}

function enqueueJob({ account_id = null, place_id = null, job_id = null, blob = null }) {
  return db.prepare(`INSERT INTO solver_jobs (account_id, place_id, job_id, blob, status)
    VALUES (?,?,?,?,'waiting')`).run(account_id ?? null, place_id ?? null, job_id ?? null, blob ?? null).lastInsertRowid;
}

function claimJob(workerName) {
  const w = db.prepare('SELECT * FROM solver_workers WHERE name=?').get(workerName);
  if (!w || w.status !== 'ONLINE') return null;
  if (w.slots_busy >= w.slots_total) return null;
  const job = db.prepare(`SELECT * FROM solver_jobs WHERE status='waiting' ORDER BY id ASC LIMIT 1`).get();
  if (!job) return null;
  db.prepare(`UPDATE solver_jobs SET status='solving', worker_name=?, updated_at=? WHERE id=?`)
    .run(workerName, nowSql(), job.id);
  db.prepare('UPDATE solver_workers SET slots_busy = slots_busy + 1 WHERE name=?').run(workerName);
  return db.prepare('SELECT * FROM solver_jobs WHERE id=?').get(job.id);
}

function markJoining(jobId, workerName) {
  db.prepare(`UPDATE solver_jobs SET status='joining', worker_name=?, updated_at=? WHERE id=?`)
    .run(workerName, nowSql(), jobId);
}

function completeJob({ jobId, workerName, ok = true, token = null, error = null }) {
  const job = db.prepare('SELECT * FROM solver_jobs WHERE id=?').get(jobId);
  if (!job) return false;
  if (ok) {
    db.prepare(`UPDATE solver_jobs SET status='done', result_token=?, error=NULL,
      finished_at=?, updated_at=? WHERE id=?`)
      .run(token ?? null, nowSql(), nowSql(), jobId);
    db.prepare('INSERT INTO solver_solved_log (worker_name, job_id, solved_at) VALUES (?,?,?)')
      .run(workerName, jobId, nowSql());
    db.prepare('UPDATE solver_workers SET solved_all = solved_all + 1 WHERE name=?').run(workerName);
  } else {
    db.prepare(`UPDATE solver_jobs SET status='failed', error=?, finished_at=?, updated_at=? WHERE id=?`)
      .run(error || 'failed', nowSql(), nowSql(), jobId);
    db.prepare('UPDATE solver_workers SET failed_all = failed_all + 1 WHERE name=?').run(workerName);
  }
  db.prepare(`UPDATE solver_workers SET slots_busy =
    CASE WHEN slots_busy > 0 THEN slots_busy - 1 ELSE 0 END WHERE name=?`).run(workerName);
  return true;
}

function getOverview() {
  const workers = db.prepare('SELECT * FROM solver_workers ORDER BY group_name, name').all();
  const nodesTotal = workers.length;
  const nodesOnline = workers.filter(w => w.status === 'ONLINE').length;
  const slotsTotal = workers.reduce((a, w) => a + (w.slots_total || 0), 0);
  const slotsBusy = workers.reduce((a, w) => a + (w.slots_busy || 0), 0);
  const waiting = db.prepare(`SELECT COUNT(*) c FROM solver_jobs WHERE status='waiting'`).get().c;
  const solving = db.prepare(`SELECT COUNT(*) c FROM solver_jobs WHERE status='solving'`).get().c;
  const joining = db.prepare(`SELECT COUNT(*) c FROM solver_jobs WHERE status='joining'`).get().c;
  const solvedAll = db.prepare(`SELECT COUNT(*) c FROM solver_solved_log`).get().c;
  const failedAll = db.prepare(`SELECT COALESCE(SUM(failed_all),0) c FROM solver_workers`).get().c;
  const total = solvedAll + failedAll;
  const rate = total > 0 ? ((solvedAll / total) * 100).toFixed(1) : '100.0';
  const since24 = new Date(Date.now() - 864e5).toISOString().replace('T', ' ').slice(0, 19);
  const solved24 = db.prepare(`SELECT COUNT(*) c FROM solver_solved_log WHERE solved_at >= ?`).get(since24).c;
  const hourly = [];
  for (let i = 23; i >= 0; i--) {
    const start = new Date(Date.now() - i * 36e5);
    const end = new Date(start.getTime() + 36e5);
    const s = start.toISOString().replace('T', ' ').slice(0, 19);
    const e = end.toISOString().replace('T', ' ').slice(0, 19);
    const c = db.prepare(`SELECT COUNT(*) c FROM solver_solved_log WHERE solved_at >= ? AND solved_at < ?`).get(s, e).c;
    hourly.push({ hour: String(start.getHours()).padStart(2, '0') + ':00', count: c });
  }
  return {
    nodes: { total: nodesTotal, online: nodesOnline },
    slots: { total: slotsTotal, busy: slotsBusy },
    successRate: rate,
    queue: { waiting, solving, joining },
    workers, solved24, solvedAll, hourly
  };
}

module.exports = { registerWorker, enqueueJob, claimJob, markJoining, completeJob, getOverview };
