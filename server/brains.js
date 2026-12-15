// The two brains: Ollama on this computer, and OpenRouter in the cloud.
// Mode "local": Ollama only. Mode "cloud": OpenRouter first, Ollama if it fails.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getSetting } from './db.js';

const OLLAMA = process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
// Private Flux build lock. Neither settings, saved keys nor agent preferences can
// turn on a model, probe a service, or download files in the preview.
export const modelsEnabled = false;
function requireModels() {
  if (!modelsEnabled) throw Object.assign(new Error('Model connections are off in rehearsal.'), { status: 403 });
}

export async function ollamaStatus() {
  if (!modelsEnabled) return { running: false, installed: false, disabled: true };
  try {
    const r = await fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(2000) });
    const j = await r.json();
    return { running: true, version: j.version, installed: true };
  } catch {
    return { running: false, installed: !!findOllamaExe() };
  }
}

export function findOllamaExe() {
  if (!modelsEnabled) return null;
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe']
    : ['/usr/local/bin/ollama', '/opt/homebrew/bin/ollama', '/usr/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama'];
  return candidates.find(p => p && fs.existsSync(p)) || null;
}

export function startOllama() {
  const exe = findOllamaExe();
  if (!exe) return false;
  const child = spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return true;
}

export async function ollamaModels() {
  if (!modelsEnabled) return [];
  const r = await fetch(`${OLLAMA}/api/tags`);
  const j = await r.json();
  return (j.models || []).map(m => ({
    tag: m.name, digest: m.digest, sizeGB: Math.round((m.size / 2 ** 30) * 10) / 10,
    params: m.details?.parameter_size, quant: m.details?.quantization_level, family: m.details?.family,
    caps: m.capabilities || [],
    canChat: !(m.capabilities || []).length || (m.capabilities || []).includes('completion'),
    canEmbed: (m.capabilities || []).includes('embedding') || /embed|bge|minilm/i.test(m.name),
  }));
}

// Pull streams progress lines: { status, completed, total }.
export async function ollamaPull(tag, onProgress) {
  requireModels();
  const r = await fetch(`${OLLAMA}/api/pull`, { method: 'POST', body: JSON.stringify({ model: tag, stream: true }) });
  if (!r.ok) throw new Error(`Ollama said ${r.status}`);
  await readLines(r.body, line => onProgress(JSON.parse(line)));
}

export async function ollamaDelete(tag) {
  requireModels();
  await fetch(`${OLLAMA}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model: tag }) });
}

const thinkCache = new Map();
async function canThink(tag) {
  if (thinkCache.has(tag)) return thinkCache.get(tag);
  let yes = false;
  try {
    const r = await fetch(`${OLLAMA}/api/show`, { method: 'POST', body: JSON.stringify({ model: tag }) });
    const j = await r.json();
    yes = (j.capabilities || []).includes('thinking');
  } catch { /* unknown: leave thinking alone */ }
  thinkCache.set(tag, yes);
  return yes;
}

export async function embed(text) {
  if (!modelsEnabled) return null;
  const tag = getSetting('embedModel', 'nomic-embed-text');
  try {
    const r = await fetch(`${OLLAMA}/api/embed`, { method: 'POST', body: JSON.stringify({ model: tag, input: text }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j.embeddings?.[0] || null;
  } catch { return null; }
}

async function readLines(body, onLine) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  }
  if (buf.trim()) onLine(buf.trim());
}

// Strips <think>…</think> as it streams, so only the answer reaches the screen.
function thinkFilter(onToken) {
  let inThink = false, pending = '';
  return piece => {
    pending += piece;
    let out = '';
    while (pending) {
      if (inThink) {
        const end = pending.indexOf('</think>');
        if (end < 0) { pending = pending.slice(-8); return out && onToken(out); }
        pending = pending.slice(end + 8); inThink = false;
      } else {
        const start = pending.indexOf('<think>');
        if (start < 0) {
          const keep = pending.lastIndexOf('<');
          if (keep >= 0 && pending.length - keep < 8) { out += pending.slice(0, keep); pending = pending.slice(keep); break; }
          out += pending; pending = ''; break;
        }
        out += pending.slice(0, start); pending = pending.slice(start + 7); inThink = true;
      }
    }
    if (out) onToken(out);
  };
}

async function chatOllama(tag, messages, onToken) {
  const body = { model: tag, messages, stream: true };
  if (await canThink(tag)) body.think = false;
  const r = await fetch(`${OLLAMA}/api/chat`, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Local model failed: ${await r.text()}`);
  const emit = thinkFilter(onToken);
  await readLines(r.body, line => {
    const j = JSON.parse(line);
    if (j.error) throw new Error(j.error);
    if (j.message?.content) emit(j.message.content);
  });
}

async function chatOpenRouter(model, messages, onToken) {
  const key = getSetting('openrouterKey', '') || process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('No OpenRouter key set');
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Flux' },
    body: JSON.stringify({ model, messages, stream: true }),
  });
  if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const emit = thinkFilter(onToken);
  await readLines(r.body, line => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') return;
    const piece = JSON.parse(data).choices?.[0]?.delta?.content;
    if (piece) emit(piece);
  });
}

// Which brain an agent uses. "auto" follows the settings.
export function resolveBrain(agentModel) {
  if (!modelsEnabled) return { kind: 'rehearsal', model: '' };
  if (agentModel && agentModel !== 'auto') {
    const [kind, ...rest] = agentModel.split(':');
    return { kind, model: rest.join(':') };
  }
  const mode = getSetting('brainMode', 'local');
  if (mode === 'cloud') return { kind: 'openrouter', model: getSetting('openrouterModel', 'deepseek/deepseek-chat') };
  return { kind: 'ollama', model: getSetting('mainModel', '') };
}

// Talk to a brain. Cloud falls back to the local model if it fails.
export async function chat(agentModel, messages, onToken) {
  requireModels();
  const brain = resolveBrain(agentModel);
  if (brain.kind === 'openrouter') {
    try {
      await chatOpenRouter(brain.model, messages, onToken);
      return { used: `openrouter:${brain.model}` };
    } catch (err) {
      const local = getSetting('mainModel', '');
      if (!local) throw err;
      onToken(`_(Cloud didn't answer, so your local model took over.)_\n\n`);
      await chatOllama(local, messages, onToken);
      return { used: `ollama:${local}`, fellBack: err.message };
    }
  }
  if (!brain.model) throw new Error('No local model picked yet. Open Models and pull one.');
  await chatOllama(brain.model, messages, onToken);
  return { used: `ollama:${brain.model}` };
}

export async function chatOnce(agentModel, messages) {
  let text = '';
  const info = await chat(agentModel, messages, t => { text += t; });
  return { text, ...info };
}
