// The YES Page retains its original JSON shapes. Only the isolated samples
// are available, and settings never start a background task or a model.
import express from 'express';
import { randomUUID } from 'node:crypto';
import { db, now, getSetting, setSetting, logActivity } from './db.js';
import { listFacts, deleteFact } from './harness.js';

const router = express.Router();
export default router;
const scope = (world, field) => 'yes:' + world + ':' + field;
const read = (world, field, fallback) => getSetting(scope(world, field), fallback);
const write = (world, field, value) => setSetting(scope(world, field), value);
const record = (world, text) => logActivity('yes:' + world, text);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function textValue(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) fail('Use 1 to 2,000 characters.');
  return value.trim();
}
function endpoint(path, get, post) {
  const serve = fn => async (req, res) => {
    try {
      const world = req.get('X-Yes-World') === 'demo' ? 'demo' : 'real';
      if (!fn) fail('This connection is off in sample mode.', 403);
      res.json(await fn(world, req.body || {}, req));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : 'Could not load the sample. Please try again.' });
    }
  };
  if (get) router.get(path, serve(get));
  router.post(path, serve(post));
}

const jobsByWorld = {
  real: [
    { id: 'dates', kind: 'date', name: 'Check due dates', about: 'Read sample bills and prepare calendar drafts for approval.', pinned: true },
    { id: 'copies', kind: 'move', name: 'Find duplicates', about: 'Find matching sample files and suggest which extra copy to set aside.', pinned: true }
  ],
  demo: [
    { id: 'double', kind: 'dispute', name: 'Check double charges', about: 'Compare charges against receipts.', pinned: true },
    { id: 'trials', kind: 'cancel', name: 'Check free trials', about: 'Inspect trial end dates and prices.', pinned: true },
    { id: 'dates', kind: 'renew', name: 'Check library due dates', about: 'Look for eligible renewals.', pinned: false }
  ]
};
export function getJobs(world = 'real') {
  const prefs = read(world, 'jobs', {});
  const jobs = jobsByWorld[world].map((job, order) => ({
    ...job, order, on: true, ...prefs[job.id],
    steps: [job.about, 'Show the source and ask for a decision.', 'Check the source again before applying a Yes.'].map(text => ({ by: 'code', text }))
  }));
  return { jobs, pins: jobs.filter(j => j.pinned).map(j => j.id) };
}
endpoint('/nightjobs', w => getJobs(w).jobs, (w, body) => {
  const job = getJobs(w).jobs.find(j => j.id === body.id);
  if (!job) fail('Unknown sample job.', 404);
  const field = 'pinned' in body ? 'pinned' : 'on';
  if (typeof body[field] !== 'boolean') fail('Choose on or off.');
  const prefs = read(w, 'jobs', {});
  prefs[job.id] = { ...prefs[job.id], [field]: body[field] };
  write(w, 'jobs', prefs);
  record(w, job.name + (field === 'pinned' ? (body.pinned ? ' pinned.' : ' unpinned.') : (body.on ? ' enabled.' : ' paused.')));
  return getJobs(w).jobs;
});

// Only an explicit No followed by "Never suggest this again" creates a
// suppression. A typed memory never becomes an instruction.
export function visibleJobs(jobs, jobId = null, world = 'real') {
  const choices = getJobs(world).jobs;
  if (jobId && !choices.some(j => j.id === jobId)) fail('Unknown sample job.', 404);
  const rules = memories(world).items.map(m => m.rule).filter(Boolean);
  return jobs.filter(line => {
    const job = choices.find(j => line.job_id ? j.id === line.job_id : j.kind === line.kind);
    if (jobId ? job?.id !== jobId : job?.on === false) return false;
    return !rules.some(r => r.kind === line.kind && r.key === (line.rule_key || line.id));
  });
}

export const getNotes = (world = 'real') => read(world, 'notes', []);
export function addNote(text, from = 'ask', kind = 'note', world = 'real') {
  const note = { id: randomUUID(), added: new Date().toISOString(), text: textValue(text), from, kind };
  write(world, 'notes', [...getNotes(world), note]);
  record(world, 'Queued a note for the next sample run.');
  return note;
}
endpoint('/notes', getNotes, (world, body) => {
  if ('delete' in body) {
    const notes = getNotes(world);
    const keep = notes.filter(n => n.id !== body.delete);
    if (notes.length === keep.length) fail('Note not found.', 404);
    write(world, 'notes', keep);
    record(world, 'Removed a queued note.');
  } else addNote(body.text, 'you', 'note', world);
  return getNotes(world);
});

// Keep all sixteen YES routine blueprints visible with their original IDs.
// Neither a web lookup nor a scheduled nudge can run in this build.
const blueprints = [
  ['morning', 'Morning summary', 'This sample page', 'A count of lines to review'],
  ['weekly', 'Weekly review', 'Sample receipts from the last seven days', 'A count of Yes and No decisions'],
  ['mail', 'Important mail', 'Mail', 'Replies you owe', 'Mail access is off.'],
  ['bills', 'Bills and renewals', 'Sample records', 'A due date to check', 'same'],
  ['remind', 'Custom reminder', 'Your notes', 'A note to review on the next run', 'same'],
  ['news', 'Topic news', 'The web', 'Recent headlines'],
  ['price', 'Price watch', 'The web', 'A listed price'],
  ['competitor', 'Company news', 'The web', 'A company update'],
  ['learn', 'One thing to learn', 'The web', 'A fact on a topic'],
  ['onthisday', 'On this day', 'The web', 'An event from history'],
  ['meal', 'Weekly meal plan', 'Nothing', 'A meal plan', 'A generated plan needs a model.'],
  ['workday', 'Workday start nudge', 'Nothing', 'A fixed reminder', 'Schedules are off.'],
  ['winddown', 'Evening wind-down', 'Nothing', 'A fixed reminder', 'Schedules are off.'],
  ['habit', 'Habit check-in', 'Nothing', 'A habit question', 'Scheduled questions are off.'],
  ['hydration', 'Water and movement', 'Nothing', 'A daytime nudge', 'Scheduled reminders are off.'],
  ['gratitude', 'Gratitude prompt', 'Nothing', 'A reflection question', 'Scheduled questions are off.']
];
function getCards(world) {
  const prefs = read(world, 'cards', {});
  return blueprints.map(([key, name, reads, suggests, why]) => {
    const id = 'bp-' + key;
    const kind = ['morning', 'weekly'].includes(key) ? 'job' : why === 'same' ? 'same' : 'nag';
    const same = key === 'remind' ? 'Notes' : (world === 'real' ? 'Check due dates' : 'Check free trials');
    return { id, name, reads, suggests, from: name, kind, same, why: why || 'Web access is off.', on: kind === 'job' && (prefs[id] ?? true) };
  });
}
endpoint('/cards', getCards, (world, body) => {
  const card = getCards(world).find(c => c.id === body.id);
  if (card?.kind !== 'job' || 'param' in body) fail('This routine is unavailable in sample mode.', 403);
  if (typeof body.on !== 'boolean') fail('Choose on or off.');
  write(world, 'cards', { ...read(world, 'cards', {}), [card.id]: body.on });
  record(world, card.name + (body.on ? ' enabled.' : ' paused.'));
  return getCards(world);
});

// Called only after a successful scan. Keep the original note and explicitly
// say when the sample doesn't answer it.
export function finishShift(page, world = 'real', history = []) {
  const jobs = page.jobs || [];
  const notes = getNotes(world);
  const done = notes.map(({ text }) => {
    const words = text.toLowerCase().match(/[a-z]{4,}/g) || [];
    const match = jobs.find(j => words.some(s => !['what','where','when','does','from','about','will','this','that','with'].includes(s) && j.title?.toLowerCase().includes(s)));
    return { what: text, changed: match ? 'Related sample line: ' + match.title : 'No matching line in this sample. No action taken.' };
  });
  const cards = getCards(world).filter(c => c.on);
  if (cards.some(c => c.id === 'bp-morning')) {
    done.push({ what: 'Morning summary', changed: jobs.length + (jobs.length === 1 ? ' line to review.' : ' lines to review.') });
  }
  if (cards.some(c => c.id === 'bp-weekly')) {
    let yes = 0, no = 0;
    const since = now() - 7 * 86400000;
    for (const entry of history) {
      const item = entry.receipt || entry;
      const sent = new Date(item.sent || item.created || item.date).getTime();
      if (!(sent >= since && sent <= now())) continue;
      const answers = Object.values(item.answers || {});
      yes += item.yes ?? answers.filter(a => a === 'yes').length;
      no += item.no ?? answers.filter(a => a === 'no').length;
    }
    done.push({ what: 'Weekly review', changed: 'Last seven days of sample receipts: ' + yes + ' Yes, ' + no + ' No.' });
  }
  if (notes.length) write(world, 'notes', []);
  write(world, 'lastRun', { jobs: { need_yes: jobs.length }, cost: 0 });
  const lines = jobs.length === 1 ? '1 line' : jobs.length + ' lines';
  const checked = notes.length === 1 ? '1 note' : notes.length + ' notes';
  record(world, 'Sample run finished. ' + lines + ' for review, ' + checked + ' checked.');
  return done;
}

// The Maple St workspace shares Studio's fact IDs. Sam's temporary exercise
// uses separate records so its answers cannot enter the Studio knowledge graph.
export const isLocked = id => Boolean(getSetting('yes-lock:' + id, false));
export const isLearningPaused = (world = 'real') => read(world, 'prefs', {}).learning_paused === true;
function memories(world) {
  const items = world === 'demo' ? read(world, 'memories', []) :
    listFacts().map(f => ({
      id: String(f.id), text: f.text, src: f.source, locked: isLocked(f.id),
      rule: getSetting('yes-rule:' + f.id)
    }));
  return { items, learning_paused: isLearningPaused(world) };
}
function teach(world, text, src, rule = null) {
  const { items } = memories(world);
  if (items.some(m => rule ? m.rule?.kind === rule.kind && m.rule.key === rule.key :
    !m.rule && m.text.toLowerCase() === text.toLowerCase())) return;
  if (world === 'demo') {
    write(world, 'memories', [{ id: randomUUID(), text, src, locked: false, rule }, ...items]);
  } else {
    // Write the same explicit plain fact as Studio without calling an embedder.
    const row = db.prepare("INSERT INTO facts (subject,predicate,object,text,source,created) VALUES ('','','',?,?,?)").run(text, src, now());
    if (rule) setSetting('yes-rule:' + row.lastInsertRowid, rule);
  }
  record(world, rule ? 'Saved a rule for future sample pages.' : 'Saved a fact you taught.');
}
endpoint('/memory', memories, (world, body) => {
  if ('text' in body) {
    teach(world, textValue(body.text), 'You');
  } else {
    const { items } = memories(world);
    const forget = 'forget' in body;
    const item = items.find(m => m.id === (forget ? body.forget : body.id));
    if (!item) fail('Memory not found.', 404);
    if (forget && item.locked) fail('Unlock this memory first.', 409);
    if (!forget && typeof body.locked !== 'boolean') fail('Choose lock or unlock.');
    if (world === 'demo') {
      if (!forget) item.locked = body.locked;
      write(world, 'memories', forget ? items.filter(m => m !== item) : items);
    } else if (forget) {
      deleteFact(Number(item.id));
      db.prepare('DELETE FROM settings WHERE key IN (?,?)').run('yes-rule:' + item.id, 'yes-lock:' + item.id);
    } else setSetting('yes-lock:' + item.id, body.locked);
    record(world, forget ? 'Forgot a memory.' : body.locked ? 'Locked a memory.' : 'Unlocked a memory.');
  }
  return memories(world);
});
endpoint('/rules', memories, async (world, body, req) => {
  const page = await req.app.locals.yesCurrentPage?.(req);
  const line = page?.jobs?.find(j => j.id === body.line);
  if (!line || (page.world && page.world !== world) || !page.sent || page.answers?.[line.id] !== 'no' ||
      (body.page && body.page !== page.id)) fail('Choose No on the current page first.', 409);
  teach(world, 'Never suggest “' + line.title + '” again.', 'Your No', { kind: line.kind, key: line.rule_key || line.id });
  return memories(world);
});

const folders = () => ({ folders: [], skipped_plain: ['Only the built-in samples are available.'] });
const getSettings = world => ({
  world, learning_paused: false, shift_time: '1:00 AM', limits: { minutes: 10, dollars: 0 },
  holding_folder: 'Sample holding folder', demo_folder: 'Sam’s demo', outbox_folder: 'Sample outbox',
  ...folders(), ...read(world, 'prefs', {})
});
const bounded = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
endpoint('/settings', getSettings, (world, body) => {
  const prefs = read(world, 'prefs', {});
  if (Object.keys(body).some(k => !['learning_paused','shift_time','minutes','dollars'].includes(k))) fail('That setting is off in sample mode.', 403);
  if ('learning_paused' in body) {
    if (typeof body.learning_paused !== 'boolean') fail('Choose whether to pause learning.');
    prefs.learning_paused = body.learning_paused;
  }
  if ('shift_time' in body) {
    if (!['10:00 PM','11:00 PM','12:00 AM','1:00 AM','2:00 AM','3:00 AM','4:00 AM','5:00 AM'].includes(body.shift_time)) fail('Choose a time from the list.');
    prefs.shift_time = body.shift_time;
  }
  if ('minutes' in body || 'dollars' in body) {
    const { limits } = getSettings(world);
    const minutes = 'minutes' in body ? body.minutes : limits.minutes;
    const dollars = 'dollars' in body ? body.dollars : limits.dollars;
    if (!bounded(minutes, 600) || !Number.isFinite(dollars) || dollars < 0 || dollars > 100) fail('Check the time and cost limits.');
    prefs.limits = { minutes, dollars };
  }
  write(world, 'prefs', prefs);
  record(world, 'Saved practice preferences. Scheduling and spending remain off.');
  return getSettings(world);
});
const goal = world => read(world, 'goal', { minutes: 10, steps: 5 });
endpoint('/goal', goal, (world, { minutes, steps }) => {
  if (!bounded(minutes, 120) || !bounded(steps, 40)) fail('Choose 1 to 120 minutes and 1 to 40 steps.');
  write(world, 'goal', { minutes, steps });
  return goal(world);
});
endpoint('/folders', folders);
endpoint('/schedule', w => ({ on: false, time: getSettings(w).shift_time }));
endpoint('/web', () => ({ allowed: false, usage: { lookups: 0, sites: [] } }));
endpoint('/alert', () => ({ on: false, usage: { sent: 0 } }));
endpoint('/life', () => ({
  available: false, accounts: [], allowed: {}, never: { senders: [], mailboxes: [], calendars: [] },
  real_drafts: false, mail_days: 0, cal_days: 0, counts: {}
}));
endpoint('/models', w => ({
  engine: { note: 'No models are connected. Sample checks use built-in rules.' },
  cards: [], image_models: [], slots: { thinking: 'Rules', chores: 'Code', eyes: 'none', backup: 'Off' },
  last_run: read(w, 'lastRun', {}),
  paths: { night: 'none', rows: getJobs(w).jobs.map(j => ({ what: j.name, how: j.about, via: 'code' })) },
  may_alone: ['Read sample records', 'Prepare a proposal and show the source'],
  needs_yes: ['Apply a change inside the sample']
}));
for (const path of ['/keys','/slots','/path']) endpoint(path);

// Group the append-only feed by calendar day. Each entry retains its original
// timestamp, and the UI requests just the additional lines for the selected day.
function activity(world) {
  const rows = db.prepare("SELECT text, created FROM activity WHERE kind = ? OR (? = 'real' AND kind NOT LIKE 'yes:%') ORDER BY id").all('yes:' + world, world);
  const days = new Map();
  for (const { text, created } of rows) {
    const date = new Date(created);
    const run = [date.getFullYear(), date.getMonth()+1, date.getDate()].join('-');
    if (!days.has(run)) days.set(run, []);
    days.get(run).push({ run, text, t: created });
  }
  return days;
}
endpoint('/shifts', world => [...activity(world)].reverse().map(([id, lines]) => ({
  id, title: world === 'demo' ? 'Sam’s demo' : 'Maple St & Studio',
  start: lines[0].t, end: lines.at(-1).t, n: lines.length,
  summary: lines.length + (lines.length === 1 ? ' event' : ' events')
})));
endpoint('/activity', (world, body, req) => {
  const days = activity(world);
  const run = req.query.run || [...days.keys()].at(-1) || '';
  const lines = days.get(run) || [];
  const since = Number(req.query.since || 0);
  if (!Number.isSafeInteger(since) || since < 0) fail('Invalid activity position.');
  return { run, lines: lines.slice(since), next: lines.length };
});
