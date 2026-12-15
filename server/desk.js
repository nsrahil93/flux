// Run the original Python approval engine in a separate, sample-only process.
// The API accepts choices and receipt IDs. File paths come from the server.
import express from 'express';
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const router = express.Router();
const script = fileURLToPath(new URL('../desk/bridge.py', import.meta.url));
const actions = ['scan', 'change', 'apply', 'undo', 'reset'];
const failure = (message, status = 409) => Object.assign(new Error(message), { status });

export function deskRun(action = 'state', body = {}) {
  return new Promise((resolve, reject) => {
    if (action !== 'state' && !actions.includes(action)) return reject(failure('Unknown sample action.'));
    const request = JSON.stringify({ action, body });
    if (request.length > 4096) return reject(failure('Send just your sample choices.'));
    const base = path.resolve(process.env.HARNESS_DATA_DIR || path.join(path.dirname(script), '..', 'data'));
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const env = { PATH: process.env.PATH };
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
    const python = process.env.HARNESS_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const proc = execFile(python, ['-I', '-B', '-X', 'utf8', script, base],
      { env, timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, output) => {
        if (err) return reject(failure(err.code === 'ENOENT'
          ? 'The file rehearsal needs Python 3.9 or newer. Browser practice is still available.'
          : 'The sample files could not be checked. Reload the latest receipt before trying again.', 503));
        try {
          const state = JSON.parse(output);
          if (state.error) return reject(failure(state.error));
          resolve(state);
        } catch {
          reject(failure('The sample result was unreadable. Reload before trying again.', 503));
        }
      });
    proc.stdin.on('error', () => {}); // execFile reports missing Python or a failed worker above.
    proc.stdin.end(request);
  });
}

const handle = action => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const state = await deskRun(action, action === 'state' ? {} : req.body);
    await req.app.locals.onDeskState?.(state, action);
    res.json(state);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Refresh the latest sample before continuing.' });
  }
};
router.get('/', handle('state'));
for (const action of actions) router.post('/' + action, handle(action));
export default router;
