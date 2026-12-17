// One SQLite file holds everything: agents, projects, decisions, chat, memory.
// Memory is the three kinds Travis described in one store:
//   facts table  = SQL rows you can query exactly
//   subject/predicate/object columns = a node graph (who/what is linked to what)
//   embedding column = meaning vectors for "find things like this"
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const dataDir = path.resolve(process.env.HARNESS_DATA_DIR || path.join(root, 'data'));
// Preview continuity (round 79): this preview copy keeps all of its
// data inside its own folder and can never open build 55's live workspace
// (the installed Flux data folder). Checked on the resolved path and,
// where they exist, on its real path and every parent's, before any folder
// or database is created.
export function previewDataRefusal(dir, home = process.env.HOME || '') {
  const live = path.resolve(home, 'Library', 'Application Support', 'FluxM1');
  const under = (p, q) => { const r = path.relative(q, p); return r === '' || (!!r && !r.startsWith('..') && !path.isAbsolute(r)); };
  const names = [path.resolve(dir)];
  for (let p = path.resolve(dir); ; p = path.dirname(p)) {
    try { names.push(fs.realpathSync(p)); } catch {}
    if (path.dirname(p) === p) break;
  }
  const liveReal = (() => { try { return fs.realpathSync(live); } catch { return live; } })();
  if (names.some(n => under(n, live) || under(n, liveReal))) return 'This preview never opens the installed Flux data folder (' + live + ').';
  return null;
}
// Both the HOME variable and the account's own home folder are checked.
// The preview's launchers (launch.py, start.mjs) default to folders inside
// this copy; tests may still name their own scratch folders.
{
  const refusal = previewDataRefusal(dataDir) || previewDataRefusal(dataDir, os.homedir());
  if (refusal) throw new Error(refusal);
}
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

export const db = new DatabaseSync(path.join(dataDir, 'harness.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 3000;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE, name TEXT, role TEXT, persona TEXT, color TEXT,
  model TEXT DEFAULT 'auto', is_orchestrator INTEGER DEFAULT 0,
  created INTEGER, last_active INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER, who TEXT, text TEXT, meta TEXT, created INTEGER
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, goal TEXT, status TEXT DEFAULT 'active', left_off TEXT,
  agent_id INTEGER, created INTEGER, updated INTEGER
);
CREATE TABLE IF NOT EXISTS steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER, text TEXT, done INTEGER DEFAULT 0, position INTEGER, created INTEGER, done_at INTEGER
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT, context TEXT, agent_id INTEGER, project_id INTEGER,
  status TEXT DEFAULT 'open', answer TEXT, snooze_until INTEGER, created INTEGER, answered INTEGER
);
CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT, predicate TEXT, object TEXT, text TEXT,
  embedding TEXT, source TEXT, agent_id INTEGER, created INTEGER
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, text TEXT, created INTEGER
);
CREATE TABLE IF NOT EXISTS project_briefs (
  project_id INTEGER PRIMARY KEY, corrections TEXT, decisions TEXT, scope TEXT, updated INTEGER
);
CREATE TABLE IF NOT EXISTS decision_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, decision_id INTEGER, question TEXT, context TEXT,
  version TEXT UNIQUE, answer TEXT, result TEXT, created INTEGER
);
`);

// Existing Studio workspaces may have decisions with no attached action.
if (!db.prepare('PRAGMA table_info(decisions)').all().some(c => c.name === 'proposal')) {
  db.exec('ALTER TABLE decisions ADD COLUMN proposal TEXT');
}

export const now = () => Date.now();

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}
export function logActivity(kind, text) {
  db.prepare('INSERT INTO activity (kind, text, created) VALUES (?, ?, ?)').run(kind, text, now());
}
