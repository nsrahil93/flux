// The first-use demo and the private file checks share this data-only rule.
const validDelay = delay => Number.isInteger(delay) && delay >= 0 && delay <= 60000;

// Times are elapsed milliseconds in click order. Ignored clicks never reset
// the timer. A click exactly at the end of the waiting period is accepted.
export function acceptedClicks(delay, times) {
  if (!validDelay(delay) || !Array.isArray(times)) return [];
  const saved = [];
  for (const [i,time] of times.entries()) {
    if (!Number.isFinite(time) || time < 0 || (i && time < times[i-1])) return [];
    if (!saved.length || time - saved.at(-1) >= delay) saved.push(time);
  }
  return saved;
}

export function registrationChecks(text) {
  let delay;
  try { delay = JSON.parse(text)?.doubleClickMs; } catch {}
  return [
    {kind:'sample',label:'Two clicks 180 ms apart save one entry',ok:acceptedClicks(delay,[0,180]).length === 1},
    {kind:'sample',label:'A second entry after 2 seconds still works',ok:acceptedClicks(delay,[0,2000]).length === 2}
  ];
}
