const { exec } = require('child_process');
const { promisify } = require('util');
const os = require('os');
const execAsync = promisify(exec);

const ADB_TARGET = process.env.ADB_TARGET || '';

async function fetchUser(cookie) {
  const res = await fetch('https://users.roblox.com/v1/users/authenticated', {
    headers: { Cookie: `.ROBLOSECURITY=${cookie}` }
  });
  if (!res.ok) throw new Error('Cookie tidak valid atau expired');
  return res.json();
}

async function getPresence(cookie, userId) {
  const res = await fetch('https://presence.roblox.com/v1/presence/users', {
    method: 'POST',
    headers: { Cookie: `.ROBLOSECURITY=${cookie}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userIds: [userId] })
  });
  if (!res.ok) throw new Error('Presence API error: ' + res.status);
  const data = await res.json();
  return data.userPresences?.[0] || null;
}

// Android via ADB (Redfinger) — primary
async function launchRobloxAndroid(placeId, jobId) {
  let url = `roblox://placeId=${placeId}`;
  if (jobId) url += `&gameInstanceId=${jobId}`;
  const cmd = `adb -s ${ADB_TARGET} shell am start -a android.intent.action.VIEW -d "${url}"`;
  await execAsync(cmd, { timeout: 15000 });
}

// Desktop fallback
async function launchRobloxDesktop(placeId, jobId) {
  let url = `roblox://placeId=${placeId}`;
  if (jobId) url += `&gameInstanceId=${jobId}`;
  const platform = os.platform();
  let cmd, args;
  if (platform === 'win32') { cmd = 'cmd'; args = ['/c', 'start', '', url]; }
  else if (platform === 'darwin') { cmd = 'open'; args = [url]; }
  else { cmd = 'xdg-open'; args = [url]; }
  await execAsync(`${cmd} ${args.map(a => a ? `"${a}"` : '""').join(' ')}`, { timeout: 15000 });
}

async function launchRoblox(placeId, jobId) {
  if (ADB_TARGET) return launchRobloxAndroid(placeId, jobId);
  return launchRobloxDesktop(placeId, jobId);
}

module.exports = { fetchUser, getPresence, launchRoblox, launchRobloxAndroid };
