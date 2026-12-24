require('dotenv').config();
const { solveFunCaptcha, PROVIDER } = require('./captcha');
const roblox = require('./roblox');

const NAME = process.env.SOLVER_WORKER_NAME || 'press-v2-1';
const GROUP = process.env.SOLVER_GROUP || 'CAPTCHA_V2';
const SLOTS = Number(process.env.SOLVER_SLOTS || 19);
const POLL = Number(process.env.SOLVER_POLL_MS || 3000);
const PANEL = process.env.PANEL_URL || 'http://localhost:3000';
const TOKEN = process.env.PANEL_BOT_TOKEN || '';

async function api(path, body) {
  const res = await fetch(PANEL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${TOKEN}` },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'API error');
  return data;
}

async function register() {
  await api('/api/solver/register', {
    name: NAME, group_name: GROUP, status: 'ONLINE', slots_total: SLOTS
  });
  console.log(`🛠 Worker ${NAME} terdaftar (${GROUP}, ${SLOTS} slot)`);
}

async function runJob(job) {
  console.log(`📥 Job #${job.id} diambil`);
  try {
    if (job.blob && PROVIDER !== 'none') {
      const solved = await solveFunCaptcha({
        blob: job.blob,
        pageUrl: 'https://www.roblox.com/login'
      });
      if (!solved.ok) throw new Error('Solver gagal: ' + solved.error);
      await api('/api/solver/complete', {
        jobId: job.id, worker: NAME, ok: true, token: solved.token
      });
      console.log(`✅ Job #${job.id} solved`);
      return;
    }
    if (job.place_id) {
      await api('/api/solver/joining', { jobId: job.id, worker: NAME });
      await roblox.launchRoblox(job.place_id, job.job_id || null);
      await api('/api/solver/complete', {
        jobId: job.id, worker: NAME, ok: true, token: null
      });
      console.log(`🚀 Job #${job.id} join dikirim`);
      return;
    }
    throw new Error('Job tidak punya blob/place_id');
  } catch (e) {
    console.error(`❌ Job #${job.id} gagal:`, e.message);
    await api('/api/solver/complete', {
      jobId: job.id, worker: NAME, ok: false, error: e.message
    }).catch(() => {});
  }
}

async function loopCaptchaOrder() {
  try {
    const r = await api('/api/captcha/claim', { worker: NAME });
    const order = r.order;
    if (!order) return;
    console.log(`🧩 Order #${order.id} (${order.captcha_type}) diproses`);
    let success = false;
    let errorMsg = 'Belum terintegrasi solver in-game';
    if (order.place_id && process.env.ADB_TARGET) {
      try {
        await roblox.launchRoblox(order.place_id, null);
        success = true;
        errorMsg = null;
      } catch (e) { errorMsg = e.message; }
    }
    await api('/api/captcha/report', {
      orderId: order.id, worker: NAME, success, error: errorMsg
    });
    console.log(`📋 Order #${order.id} → ${success ? 'SUCCESS' : 'FAILED'}`);
  } catch (e) {
    console.error('Captcha order loop:', e.message);
  }
}

async function loopSolverJob() {
  try {
    while (true) {
      const r = await api('/api/solver/claim', { worker: NAME });
      const job = r.job;
      if (!job) break;
      runJob(job);
    }
  } catch (e) { console.error('Solver loop:', e.message); }
}

(async () => {
  await register();
  setInterval(loopSolverJob, POLL);
  setInterval(loopCaptchaOrder, POLL);
  loopSolverJob();
  loopCaptchaOrder();
  console.log(`🔁 Solver worker poll tiap ${POLL} ms`);
})();
