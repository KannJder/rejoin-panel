else if (cmd.command === 'open_captcha' || cmd.command === 'rejoin') {
  const placeId = payload.placeId || '';
  const jobId = payload.jobId || '';
  let url = `roblox://placeId=${placeId}`;
  if (jobId) url += `&gameInstanceId=${jobId}`;
  exec(`adb -s ${ADB_TARGET} shell am start -a android.intent.action.VIEW -d "${url}"`, (e) => {
    if (e) console.error(e.message);
  });
  result = 'roblox opened';
}
