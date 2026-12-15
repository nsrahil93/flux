// Exercise both worlds through the same routes the YES page uses.
// This process only contacts its own temporary loopback preview.
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-qa-'));
process.env.HARNESS_DATA_DIR = scratch;
process.env.HARNESS_PORT = '0';
process.env.HARNESS_ENABLE_MODELS = '0';
const loopback = globalThis.fetch;
const unexpected = [];
function refuse(action) {
  unexpected.push(action);
  throw new Error('Unexpected ' + action);
}
globalThis.fetch = () => refuse('outgoing fetch');
const bridge = fileURLToPath(new URL('../desk/bridge.py', import.meta.url));
const sam = fileURLToPath(new URL('../desk/sam.py', import.meta.url));
const python = process.env.HARNESS_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const guard = run => (cmd, args, ...rest) => {
  const approved = args[4] === bridge && args[5] === scratch && args.length === 6 ||
    args[4] === sam && args.length === 5;
  if (cmd !== python || args.slice(0, 4).join(' ') !== '-I -B -X utf8' || !approved) refuse('child process');
  return run(cmd, args, ...rest);
};
const original = cp.execFile;
cp.execFile = guard(original);
// sam.js uses the promise form, which must still return { stdout, stderr }.
cp.execFile[promisify.custom] = guard(original[promisify.custom]);
for (const key of ['exec', 'spawn', 'execSync', 'execFileSync', 'spawnSync', 'fork']) cp[key] = () => refuse(key);
syncBuiltinESMExports();

let server, root;
async function api(route, body, expected = 200, world = 'real', method = body === undefined ? 'GET' : 'POST') {
  const response = await loopback(root + '/api/' + route, {
    method, redirect: 'error', body: JSON.stringify(body),
    headers: { origin: root, 'Content-Type': 'application/json', 'X-Yes-World': world }
  });
  const text = await response.text();
  assert.equal(response.status, expected, world + ' ' + route + ' ' + text.slice(0, 200));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return JSON.parse(text);
}
const yes = (route, body, status) => api('yes/' + route, body, status);
const demo = (route, body, status) => api('yes/' + route, body, status, 'demo');
const review = state => ({ page_id: state.page.id, version: state.version });
const approve = (state, line) => ({ page_id: state.page.id, answers: { [line.id]: 'yes' } });
const undo = (state, line) => ({ receipt_id: state.receipt.receipt_id, id: line.id });
const byKind = (state, kind) => state.page.jobs.find(j => j.kind === kind);

try {
  ({ server } = await import('../server/preview.js'));
  if (!server.listening) await once(server, 'listening');
  root = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await api('state')).modelsEnabled, false);
  await api('models', undefined, 403);
  for (const route of ['web','life','schedule','folders','alert','keys','slots','path','models']) {
    await yes(route, { on: true }, 403);
  }
  assert.deepEqual((await yes('models')).cards, []);
  const first = await yes('snapshot');
  assert.equal(first.world, 'real');
  assert.equal(first.status.need_yes, 2);
  assert.equal(first.bill.amount, '$42');
  assert.equal(first.bill.date, '2026-12-15');
  assert.equal((await api('agents')).length, 4);
  const bill = byKind(first, 'date'), copy = byKind(first, 'move');
  const old = { page_id: first.page.id, answers: { [bill.id]: 'yes', [copy.id]: 'yes' } };
  await yes('send', { ...old, answers: { bad: 'yes' } }, 400);
  await yes('run', { job: 'unknown' }, 400);
  const changed = await yes('change', review(first));
  assert.equal(changed.bill.changed, true);
  assert.equal(changed.bill.amount, '$68');
  assert.equal(changed.bill.date, '2026-12-17');
  assert.equal((await api('desk/remember', review(first), 409)).code, 'source_changed');
  const blocked = await yes('send', old);
  const failure = blocked.receipt.lines.find(l => l.id === bill.id);
  assert.equal(failure.status, 'failed');
  assert.equal(failure.reason, 'source_changed');
  assert.equal(failure.undo, false);
  assert.ok(blocked.page.unfinished.some(item => item.why === failure.result));
  assert.ok(blocked.receipt.lines.find(l => l.id === copy.id).undo);
  assert.equal((await api('projects'))[0].doneCount, 1);
  assert.deepEqual((await api('desk')).drafts, []);
  assert.deepEqual((await yes('memory')).items, []);
  await yes('send', old, 409);
  console.log('PASS. The stale $42 bill was blocked in files and memory. Only the independent copy moved.');

  const input = 'What happened to the water bill?\nNote: Check water bill';
  const asked = await yes('drop', { text: input });
  assert.deepEqual(asked.message.sorted.map(row => row.kind), ['now','tonight']);
  assert.match(asked.message.sorted[0].where, /\$68/);
  assert.equal((await yes('notes'))[0].text, 'Check water bill');
  assert.equal((await yes('chats'))[0].id, asked.cid);
  assert.deepEqual(await yes('ask?cid=' + asked.cid), asked.history);
  assert.deepEqual(await demo('ask?cid=' + asked.cid), []);
  assert.deepEqual(await demo('notes'), []);
  await yes('drop', { text: '   ' }, 400);
  await yes('drop', { text: Array(13).fill('Note: Extra').join('\n') }, 400);
  assert.equal((await yes('notes')).length, 1);
  const scan = await yes('run', {});
  assert.notEqual(scan.page.id, first.page.id);
  assert.ok(scan.page.done.some(d => d.what === 'Check water bill'));
  assert.deepEqual(await yes('notes'), []);
  assert.equal(scan.page.jobs.length, 1);
  const revised = byKind(scan, 'date');
  assert.equal(revised.coming.amount, '$68');
  assert.equal(revised.sourceSha, scan.bill.sha);
  await yes('send', old, 409);
  const approved = await yes('send', approve(scan, revised));
  assert.ok(approved.receipt.lines[0].verifiedNow);
  assert.match(approved.receipt.lines[0].draft, /SUMMARY:Water bill due \(\$68\)/);
  assert.match(approved.receipt.lines[0].draft, /DTSTART;VALUE=DATE:20261217/);
  assert.doesNotMatch(approved.receipt.lines[0].draft, /\$42/);
  assert.equal((await api('brief')).projects[0].progress, 1);
  assert.equal((await yes('snapshot')).receipt.lines[0].undo, true);
  await api('desk/remember', review(scan));
  await api('desk/remember', review(scan), 409);
  assert.equal((await yes('snapshot')).saved, true);
  const [fact] = (await yes('memory')).items;
  assert.match(fact.text, /\$68 due 2026-12-17/);
  await yes('memory', { id: fact.id, locked: true });
  await api('memory/' + fact.id, undefined, 409, 'real', 'DELETE');
  await yes('memory', { forget: fact.id }, 409);
  await yes('memory', { id: fact.id, locked: false });
  await yes('memory', { forget: fact.id });
  assert.equal((await yes('snapshot')).saved, false);
  assert.deepEqual(await api('memory'), []);
  console.log('PASS. Chief, queued notes, corrected draft, project and locked shared memory agree.');

  const proposal = await yes('drop', { cid: asked.cid, text: 'Remember that my tea is green' });
  assert.equal(proposal.cid, asked.cid);
  assert.equal(proposal.message.sorted[0].kind, 'yes');
  assert.deepEqual((await yes('memory')).items, []);
  const [decision] = await api('decisions');
  const answer = 'decisions/' + decision.id + '/answer';
  await api(answer, { answer: 'yes' }, 409);
  await api(answer, { answer: 'yes', version: decision.version });
  await api(answer, { answer: 'yes', version: decision.version }, 409);
  assert.match((await yes('memory')).items[0].text, /tea is green/);
  assert.equal((await yes('snapshot')).status.teamCount, 0);

  const sample = await demo('snapshot');
  assert.equal(sample.world, 'demo');
  assert.deepEqual(sample.page.jobs.map(j => j.job_id), ['double', 'trials', 'dates']);
  assert.deepEqual((await demo('memory')).items, []);
  assert.deepEqual(await demo('chats'), []);
  const [charge, trial] = sample.page.jobs;
  await demo('change', review(sample), 400);
  await demo('send', approve(scan, revised), 409);
  await demo('undo', undo(approved, revised), 409);
  const question = await demo('drop', { text: 'What about FitBox?\nTonight: Check FitBox', cid: asked.cid });
  assert.notEqual(question.cid, asked.cid);
  assert.match(question.message.sorted[0].where, /FitBox/i);
  assert.deepEqual(await yes('ask?cid=' + question.cid), []);
  assert.deepEqual(await yes('notes'), []);
  const sent = await demo('send', { page_id: sample.page.id, answers: { [charge.id]: 'yes', [trial.id]: 'no' } });
  assert.deepEqual([sent.receipt.yes, sent.receipt.no, sent.receipt.blank], [1, 1, 1]);
  assert.equal(sent.receipt.lines[0].draft, charge.detail);
  assert.equal(sent.receipt.lines[0].undo, true);
  await demo('rules', { line: charge.id }, 409);
  const [rule] = (await demo('rules', { line: trial.id })).items;
  assert.equal(rule.rule.kind, trial.kind);
  const demoScan = await demo('run', {});
  assert.ok(demoScan.page.done.some(d => d.what === 'Check FitBox'));
  assert.deepEqual(demoScan.page.jobs.map(j => j.job_id), ['dates']);
  await demo('memory', { forget: rule.id });
  await demo('undo', undo(sent, charge));
  await demo('undo', undo(sent, charge), 409);
  assert.equal((await demo('run', {})).page.jobs.length, 3);
  assert.equal((await demo('reset', {})).history.length, 0);
  assert.equal((await yes('snapshot')).page.id, approved.page.id);
  assert.equal((await api('projects'))[0].doneCount, 2);
  assert.equal((await yes('memory')).items.length, 1);
  console.log('PASS. Sam’s decisions, rules, reset, notes and chats stay separate from Maple St and Studio.');

  await yes('undo', undo(approved, revised));
  await yes('undo', undo(approved, revised), 409);
  const reopened = await yes('undo', undo(blocked, copy));
  assert.equal(reopened.page.jobs.length, 2);
  assert.equal((await api('projects'))[0].doneCount, 0);
  assert.equal((await api('brief')).projects[0].progress, 0);
  await yes('nightjobs', { id: 'dates', on: false });
  const one = await yes('run', {});
  assert.deepEqual(one.page.jobs.map(j => j.kind), ['move']);
  await yes('send', approve(one, byKind(reopened, 'date')), 400);
  const direct = await yes('run', { job: 'dates' });
  assert.deepEqual(direct.page.jobs.map(j => j.kind), ['date']);
  await yes('nightjobs', { id: 'dates', on: true });
  const reset = await yes('reset', {});
  assert.equal(reset.bill.amount, '$42');
  assert.equal(reset.history.length, 0);
  await yes('send', approve(direct, byKind(direct, 'date')), 409);
  assert.equal((await api('state')).modelsEnabled, false);
  assert.deepEqual(unexpected, []);
  console.log('PASS. Both file actions reverse independently. Paused jobs, manual runs and page expiry enforced. No model or external requests.');
} finally {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (server) (await import('../server/db.js')).db.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
