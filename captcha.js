const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

const API_KEY = process.env.CAPTCHA_API_KEY || '';
const SITEKEY = process.env.ROBLOX_FUNCAPTCHA_SITEKEY || '476068BF-9607-4799-B53D-966BE98E2B81';
const SUBDOMAIN = process.env.ROBLOX_FUNCAPTCHA_SUBDOMAIN || 'roblox-api.arkoselabs.com';
const PROXY = process.env.CAPTCHA_PROXY || '';
const ADB_TARGET = process.env.ADB_TARGET || '';
const PROVIDER = process.env.CAPTCHA_PROVIDER || 'none';

const ANTI_API = 'https://api.anti-captcha.com';

async function detectCaptcha() {
  if (!ADB_TARGET) return { detected: false };
  try {
    const { stdout } = await execAsync(
      `adb -s ${ADB_TARGET} shell "uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && cat /sdcard/ui.xml"`,
      { timeout: 8000, maxBuffer: 10 * 1024 * 1024 }
    );
    const isCaptcha = /captcha|arkose|funcaptcha|verify.*human|puzzle|arkoselabs/i.test(stdout);
    return { detected: isCaptcha };
  } catch (e) {
    return { detected: false, error: e.message };
  }
}

async function createTask({ blob, pageUrl, userAgent }) {
  if (PROVIDER !== 'anticaptcha' || !API_KEY) return { ok: false, error: 'Provider tidak aktif' };

  const task = {
    type: 'FunCaptchaTaskProxyless',
    websiteURL: pageUrl || 'https://www.roblox.com/login',
    websitePublicKey: SITEKEY,
    funcaptchaApiJSSubdomain: SUBDOMAIN,
    data: JSON.stringify({ blob: blob || '' }),
    userAgent: userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
  };

  if (PROXY) {
    const u = new URL(PROXY);
    task.type = 'FunCaptchaTask';
    task.proxyType = 'http';
    task.proxyAddress = u.hostname;
    task.proxyPort = Number(u.port);
    if (u.username) { task.proxyLogin = u.username; task.proxyPassword = u.password; }
  }

  try {
    const res = await fetch(`${ANTI_API}/createTask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientKey: API_KEY, task })
    }).then(r => r.json());
    if (res.errorId) return { ok: false, error: res.errorCode || res.errorDescription };
    return { ok: true, taskId: res.taskId };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function getTaskResult(taskId, timeoutMs = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise(r => setTimeout(r, 5000));
    try {
      const res = await fetch(`${ANTI_API}/getTaskResult`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientKey: API_KEY, taskId })
      }).then(r => r.json());
      if (res.errorId) return { ok: false, error: res.errorCode || res.errorDescription };
      if (res.status === 'ready') return { ok: true, token: res.solution?.token, taskId };
    } catch (e) { /* retry */ }
  }
  return { ok: false, error: 'Timeout' };
}

async function solveFunCaptcha({ blob, pageUrl, userAgent }) {
  const created = await createTask({ blob, pageUrl, userAgent });
  if (!created.ok) return created;
  return await getTaskResult(created.taskId);
}

async function reportIncorrectTask(taskId) {
  if (PROVIDER !== 'anticaptcha' || !API_KEY) return { ok: false };
  try {
    const res = await fetch(`${ANTI_API}/reportIncorrectTask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientKey: API_KEY, taskId })
    }).then(r => r.json());
    return res.errorId ? { ok: false, error: res.errorCode } : { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = { detectCaptcha, solveFunCaptcha, reportIncorrectTask, PROVIDER };
