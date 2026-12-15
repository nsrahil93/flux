// Sam's original demo checkers run read-only. A Yes saves a sample draft in
// SQLite. No access to the file rehearsal, mail, calendar or model is needed.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify, isDeepStrictEqual } from 'node:util';
import { db, getSetting, setSetting, logActivity } from './db.js';
import { visibleJobs, finishShift } from './yesExtras.js';

const key = 'yes:demo:shift';
const script = fileURLToPath(new URL('../desk/sam.py', import.meta.url));
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };

async function checkRecords() {
  const env = { PATH: process.env.PATH };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const python = process.env.HARNESS_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  try {
    const { stdout } = await promisify(execFile)(python, ['-I', '-B', '-X', 'utf8', script],
      { env, timeout: 15000, windowsHide: true, maxBuffer: 512 * 1024 });
    return JSON.parse(stdout);
  } catch (err) {
    fail(err.code === 'ENOENT' ? 'Sam’s demo needs Python 3.9 or newer.'
      : 'Could not verify Sam’s example records. No changes made.', 503);
  }
}

// Derive the status from the saved content, including after a reload.
function view(state) {
  const { page, history, drafts } = state;
  for (const receipt of history) {
    for (const line of receipt.lines) {
      const saved = drafts[line.id];
      line.verifiedNow = line.status === 'done' && saved?.receipt_id === receipt.receipt_id &&
        saved.text === line.draft;
      line.undo = line.canUndo = line.verifiedNow;
      if (line.status === 'done' && !line.verifiedNow) {
        line.status = 'failed';
        line.result = 'Could not verify this draft in Sam’s demo.';
      }
    }
  }
  return { sample: true, page, history, receipt: history.find(r => r.page === page.id) || {},
    drafts: Object.values(drafts).map(d => d.title), coming: [] };
}

function apply(state, body, records) {
  const { page, history, drafts } = state;
  if (body.page_id !== page.id || page.sent) fail('That page is closed or has changed. Reload and review the latest page.');
  const answers = body.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers) ||
      !Object.keys(answers).length || Object.entries(answers).some(([id, answer]) =>
        !['yes', 'no'].includes(answer) || !page.jobs.some(row => row.id === id))) {
    fail('Choose Yes or No on at least one line of the current page.', 400);
  }
  page.answers = { ...answers };
  page.sent = new Date().toISOString();
  const yes = page.jobs.filter(row => answers[row.id] === 'yes');
  const no = page.jobs.filter(row => answers[row.id] === 'no').length;
  const receipt_id = randomUUID();
  const lines = yes.map(row => {
    const { id, kind, title, doing, done } = row;
    const current = records.jobs.find(job => job.id === id);
    if (drafts[id] || !isDeepStrictEqual(current, row)) {
      return { id, kind, title, doing, done, status: 'failed', reason: 'source_changed',
        result: 'This sample changed. Nothing saved. Run another shift to review the new version.' };
    }
    drafts[id] = { receipt_id, title, text: row.detail, source_sha: row.source_sha };
    return { id, kind, title, doing, done, draft: row.detail, status: 'done',
      result: 'Saved in Sam’s demo. ' + row.detail };
  });
  history.unshift({ receipt_id, page: page.id, sent: page.sent, finished: true, lines,
    yes: yes.length, no, blank: page.jobs.length - yes.length - no });
  logActivity('yes:demo', 'Sam’s page closed. Saved ' + lines.filter(l => l.status === 'done').length + ' sample drafts.');
}

function undo(state, body) {
  const receipt = state.history.find(r => r.receipt_id === body.receipt_id);
  const line = receipt?.lines.find(l => l.id === body.id);
  const draft = line && state.drafts[line.id];
  if (!draft || line.status !== 'done' || draft.receipt_id !== receipt.receipt_id || draft.text !== line.draft)
    fail('This draft has changed or was already undone. Check the latest receipt.');
  delete state.drafts[line.id];
  line.status = 'undone';
  line.result = 'Removed from Sam’s demo. The sample records are unchanged.';
  logActivity('yes:demo', 'Undid a sample draft in Sam’s demo.');
}

export async function samRun(action = 'state', body = {}) {
  if (!['state', 'scan', 'reset', 'apply', 'undo'].includes(action) ||
      !body || typeof body !== 'object' || Array.isArray(body)) fail('Unknown demo request.', 400);
  const cached = getSetting(key);
  if (action === 'state' && cached) return view(cached);
  const records = action === 'undo' ? null : await checkRecords();

  // Re-read after awaiting the worker. A competing tab can close or replace
  // a page during the check. Never replay its previous approval.
  db.exec('BEGIN IMMEDIATE');
  try {
    let state = getSetting(key);
    if (action === 'apply' || action === 'undo') {
      if (!state) fail('Open Sam’s demo before sending a choice.');
      if (action === 'apply') apply(state, body, records);
      else undo(state, body);
    } else if (!state || action !== 'state') {
      if (action === 'reset' && state) {
        setSetting(key + ':archive:' + randomUUID(), state);
        state = null;
      }
      state ??= { drafts: {}, history: [] };
      const selected = action === 'scan' ? body.job ?? null : null;
      const jobs = visibleJobs(records.jobs, selected, 'demo').filter(j => !state.drafts[j.id]);
      const page = { id: randomUUID(), date: records.date, world: 'demo', source: 'rules',
        written: new Date().toISOString(), sent: null, answers: {}, jobs, counts: {},
        note: 'Sam’s records are from December 10, 2026. Drafts stay in this demo.',
        done: [], unfinished: records.unfinished.filter(item => !selected || item.job_id === selected) };
      if (action === 'scan') page.done = finishShift(page, 'demo', state.history);
      state.page = page;
    }
    setSetting(key, state);
    const result = view(getSetting(key));
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
