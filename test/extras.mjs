// Exercise the Express router in-process. No sockets, models, or live services.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'yes-extras-'));
process.env.HARNESS_DATA_DIR = scratch;
process.env.HARNESS_ENABLE_MODELS = '0';
globalThis.fetch = () => { throw Error('Network is disabled during this test'); };
const { default: router, getJobs, visibleJobs, isLocked, finishShift, addNote, getNotes } = await import('../server/yesExtras.js');
const { db } = await import('../server/db.js');
test.after(() => { db.close(); fs.rmSync(scratch, { recursive: true, force: true }); });

const rows = [
  { kind: 'date', id: 'bill-1', title: 'Water bill' },
  { kind: 'move', id: 'copy-1', title: 'Receipt copy' }
];
const page = { id: 'p1', world: 'real', sent: new Date().toISOString(), jobs: rows, answers: { 'bill-1':'no', 'copy-1':'yes' } };
async function request(url, body, world = 'real', expected = 200) {
  const result = await new Promise((resolve, reject) => {
    const req = {
      url, method: body ? 'POST' : 'GET', body, get: name => name === 'X-Yes-World' && world,
      query: Object.fromEntries(new URLSearchParams(url.split('?')[1])),
      app: { locals: { yesCurrentPage: () => page } }
    };
    const res = { code: 200, status(n) { this.code = n; return this; }, json(data) { resolve({ code: this.code, data }); } };
    router.handle(req, res, err => reject(err || new Error('Unmatched route ' + url)));
  });
  assert.equal(result.code, expected, url + ' ' + JSON.stringify(result.data));
  return result.data;
}

test('Jobs, pins, manual runs and separate demo controls', async () => {
  assert.deepEqual(getJobs().pins, ['dates','copies']);
  assert.deepEqual(getJobs('demo').pins, ['double','trials']);
  await request('/nightjobs', {id:'dates',on:false});
  assert.deepEqual(visibleJobs(rows), [rows[1]]);
  assert.deepEqual(visibleJobs(rows, 'dates'), [rows[0]]);
  assert.equal(getJobs('demo').jobs.at(-1).on, true);
  await request('/nightjobs', {id:'dates',pinned:false});
  assert.deepEqual(getJobs().pins, ['copies']);
  await request('/nightjobs', {id:'dates',on:true});
  await request('/nightjobs', {id:'other',on:true}, 'real', 404);
});

test('A rule needs a real No, honors locks, and stops applying after Forget', async () => {
  await request('/rules', {line:'copy-1'}, 'real', 409);
  await request('/rules', {line:'bill-1'}, 'demo', 409);
  const { items: [rule] } = await request('/rules', {line:'bill-1'});
  assert.deepEqual(visibleJobs(rows), [rows[1]]);
  assert.equal(typeof rule.id, 'string');
  assert.equal((await request('/rules', {line:'bill-1'})).items.length, 1);
  await request('/memory', {id:rule.id,locked:true});
  assert.ok(isLocked(rule.id));
  await request('/memory', {forget:rule.id}, 'real', 409);
  await request('/memory', {id:rule.id,locked:false});
  await request('/memory', {forget:rule.id});
  assert.deepEqual(visibleJobs(rows), rows);
});

test('Manual memory is shared with Studio only in the Maple St workspace', async () => {
  const text = 'Use short summaries';
  await request('/memory', { text }, 'demo');
  assert.equal((await request('/memory')).items.length, 0);
  await request('/settings', { learning_paused:true });
  assert.equal((await request('/memory')).learning_paused, true);
  assert.equal((await request('/memory', undefined, 'demo')).learning_paused, false);
  const { items:[fact] } = await request('/memory', {text});
  assert.equal(db.prepare('SELECT text FROM facts WHERE id = ?').get(fact.id).text, text);
  await request('/memory', {forget:fact.id});
  assert.equal((await request('/memory', undefined, 'demo')).items[0].text, text);
});

test('Notes and the two active blueprints are consumed only on a scan', async () => {
  const [note] = await request('/notes', {text:'Review receipt'});
  await request('/notes', {delete:note.id});
  addNote('What is my water bill?');
  assert.equal(getNotes('demo').length, 0);
  const cards = await request('/cards');
  assert.equal(cards.length, 16);
  assert.equal(cards.filter(c => c.on).length, 2);
  const expired = { sent: Date.now() - 8*86400000, yes: 8, no: 6 };
  const results = finishShift({jobs: rows}, 'real', [page, expired]);
  assert.equal((await request('/models')).last_run.jobs.need_yes, 2);
  assert.match(results[0].changed, /Water bill/);
  assert.match(results.at(-1).changed, /1 Yes, 1 No/);
  assert.equal(getNotes().length, 0);
  await request('/cards', {id:'bp-morning',on:false});
  assert.equal(finishShift({jobs:rows}).length, 1);
  await request('/cards', {id:'bp-price',on:true}, 'real', 403);
});

test('No external connection can be enabled, and preferences cannot schedule work', async () => {
  for (const key of ['life','web','folders','schedule','models','alert','keys','slots','path']) {
    await request('/' + key, {on:true}, 'real', 403);
  }
  await request('/settings', { minutes:10, dollars:0, shift_time:'10:00 PM' });
  await request('/settings', {on:true}, 'real', 403);
  assert.equal((await request('/schedule')).on, false);
  assert.equal((await request('/models')).cards.length, 0);
  await request('/goal', {steps:55, minutes:3}, 'real', 400);
  assert.deepEqual(await request('/goal', {steps:5,minutes:4}), {steps:5,minutes:4});
});

test('Activity has stable incremental positions and separate sample feeds', async () => {
  const [shift] = await request('/shifts');
  const { run, next, lines } = await request('/activity');
  assert.equal(run, shift.id);
  assert.equal(next, lines.length);
  assert.ok(lines.some(l => l.text.includes('Sample run')));
  const demo = await request('/activity', undefined, 'demo');
  assert.ok(!demo.lines.some(l => l.text.includes('Sample run')));
  await request('/notes', {text:'Check this'});
  const added = await request('/activity?run=' + run + '&since=' + next);
  assert.equal(added.lines.length, 1);
});
