// Sam's read-only demo. Keep every test record and draft in a fresh database.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = mkdtempSync(path.join(os.tmpdir(), 'harness-sam-'));
process.env.HARNESS_DATA_DIR = base;
process.env.HARNESS_ENABLE_MODELS = '0';
const { samRun } = await import('../server/sam.js');
const { getSetting, setSetting, db } = await import('../server/db.js');
const { addNote } = await import('../server/yesExtras.js');

const first = await samRun();
assert.deepEqual(first.page.jobs.map(j => j.job_id), ['double', 'trials', 'dates']);
assert.equal(first.page.source, 'rules');
assert.ok(first.page.jobs.every(j => j.facts.length && j.source_sha[0].length === 64));
assert.ok(!JSON.stringify(first).includes(base));
const [parking, trial, books] = first.page.jobs;
assert.match(parking.title, /18.40/);
assert.match(trial.detail, /39.00/);
assert.match(books.detail, /Overstory/);
const request = { page_id: first.page.id, answers: { [parking.id]: 'yes', [trial.id]: 'no' } };
for (const answers of [[], {}, { bad: 'yes' }, { [books.id]: true }]) {
  await assert.rejects(samRun('apply', { ...request, answers }), { status: 400 });
}
await assert.rejects(samRun('apply', { answers: request.answers }), { status: 409 });
assert.deepEqual(await samRun(), first);
console.log('PASS Verified sample proof, choices and page ID.');

const race = await Promise.allSettled([samRun('apply', request), samRun('apply', request)]);
assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
const sent = await samRun();
assert.deepEqual([sent.receipt.yes, sent.receipt.no, sent.receipt.blank], [1, 1, 1]);
assert.equal(sent.receipt.lines[0].draft, parking.detail);
assert.equal(sent.receipt.lines[0].verifiedNow, true);
assert.equal(sent.drafts.length, 1);
const undo = { receipt_id: sent.receipt.receipt_id, id: parking.id };
await assert.rejects(samRun('undo', { ...undo, receipt_id: 'bad' }), { status: 409 });
assert.equal((await samRun('scan', { job: 'double' })).page.jobs.length, 0);
const after = await samRun('undo', undo);
assert.equal(after.history[0].lines[0].status, 'undone');
assert.equal(after.drafts.length, 0);
await assert.rejects(samRun('undo', undo), { status: 409 });
console.log('PASS Simultaneous choices, single-use receipt and reversible drafts.');

addNote('Review FitBox', 'ask', 'note', 'demo');
const check = await samRun('scan', { job: 'trials' });
assert.deepEqual(check.page.jobs, [trial]);
assert.ok(check.page.done.some(item => item.what === 'Review FitBox'));
// Simulate the page having been issued for an earlier version of the record.
const state = getSetting('yes:demo:shift');
state.page.jobs[0].source_sha[0] = '0'.repeat(64);
setSetting('yes:demo:shift', state);
const blocked = await samRun('apply', { page_id: check.page.id, answers: { [trial.id]: 'yes' } });
assert.equal(blocked.receipt.lines[0].reason, 'source_changed');
assert.equal(blocked.drafts.length, 0);
const fresh = await samRun('reset');
assert.equal(fresh.history.length, 0);
assert.deepEqual(fresh.page.jobs, first.page.jobs);
await assert.rejects(samRun('apply', request), { status: 409 });
assert.deepEqual(await samRun(), fresh);
console.log('PASS Single-job run, note matching, changed source held and sample reset.');
db.close();
