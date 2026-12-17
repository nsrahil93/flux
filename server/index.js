import {mountRoom} from './room.js';
import {mountYes} from './yes.js';
import yesOptions,{isLocked} from './yesExtras.js';
import { mountSample, projects, digest } from './sample.js';
import { modelsEnabled } from './brains.js';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getSetting, setSetting, db } from './db.js';
import { getSpecs, getLive, recommend, fit, rules } from './system.js';
import { ollamaStatus, ollamaModels, ollamaPull, ollamaDelete, startOllama } from './brains.js';
import * as H from './harness.js';

const workMode=process.env.FLUX_WORKSPACE==='1';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let PORT = Number(process.env.HARNESS_PORT || (workMode?4893:4891));
const app = express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
  const hosts = ['127.0.0.1:'+PORT,'localhost:'+PORT];
  if (process.env.HARNESS_DEV==='1') hosts.push('127.0.0.1:4892','localhost:4892');
  if(!hosts.includes(req.get('host')) || (req.get('origin') && req.get('origin')!=='http://'+req.get('host')) || req.get('sec-fetch-site')==='cross-site')
    return res.status(403).json({error:'Open the workspace on this computer.'});
  res.set('X-Content-Type-Options','nosniff');
  res.set('X-Frame-Options','SAMEORIGIN');
  res.set('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'"+(req.path==='/practice'?" 'unsafe-inline'":"")+"; img-src 'self' data:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'");
  if(req.path==='/team-practice.html') res.set('Content-Security-Policy',"default-src 'none'; script-src 'sha256-bnh6Dqt119f9ySbV9Z2PqMQqt17dUIQA7Cisg5EdpBg='; style-src 'sha256-Ft45lC0me3pRZMfqXN8UCw2rGrWIGPEcK0kB7cHa9zY='; connect-src 'none'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"); // offline practice
  if(req.path.startsWith('/api/')) res.set('Cache-Control','no-store');
  if(!['GET','HEAD'].includes(req.method) && !req.is('application/json') && (Number(req.get('content-length'))>0 || req.get('transfer-encoding')))
    return res.status(415).json({error:'Use JSON for workspace changes.'});
  next();
});
app.use(express.json({ limit: '2mb' }));

const wrap = fn => async (req, res) => {
  try { await fn(req, res); } catch (err) { if (!res.headersSent) res.status(err.status || 500).json({ error: err.message }); }
};
const sse = res => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  return ev => res.write(`data: ${JSON.stringify(ev)}\n\n`);
};

// ---- setup state ----
app.get('/api/state', wrap(async (req, res) => {
  res.json({
    modelsEnabled, sampleActive:getSetting("sampleActive",false),
    onboarded: getSetting('onboarded', false),
    uses: getSetting('uses', []),
    mainModel: getSetting('mainModel', ''),
    brainMode: modelsEnabled ? getSetting('brainMode', 'local') : 'practice',
    openrouterModel: getSetting('openrouterModel', 'deepseek/deepseek-chat'),
    hasOpenrouterKey: modelsEnabled && !!(getSetting('openrouterKey', '') || process.env.OPENROUTER_API_KEY),
    embedModel: getSetting('embedModel', 'nomic-embed-text'),
    userName: getSetting('userName', ''),
  });
}));

app.post('/api/settings', wrap(async (req, res) => {
  if (!modelsEnabled && Object.keys(req.body).some(k=>!['userName','uses','onboarded'].includes(k)))
    return res.status(403).json({error:'Model settings are locked in practice.'});
  const allowed = ['onboarded', 'uses', 'mainModel', 'brainMode', 'openrouterModel', 'openrouterKey', 'embedModel', 'userName'];
  for (const [k, v] of Object.entries(req.body)) if (allowed.includes(k)) setSetting(k, v);
  res.json({ ok: true });
}));

// Finish setup: save choices, build the team, start a first project.
app.post('/api/onboard', wrap(async (req, res) => {
  const { uses = [], mainModel = '', userName = '', brainMode = 'local' } = req.body;
  if (!Array.isArray(uses)||typeof userName!=='string') return res.status(400).json({error:'Check the name and team choices.'});
  setSetting('uses', uses);
  if (!workMode && req.body.sample === true) setSetting('sampleActive',true);
  setSetting('userName', userName);
  setSetting('brainMode', modelsEnabled?brainMode:'practice');
  if (modelsEnabled && mainModel) setSetting('mainModel', mainModel);
  // Memory search by meaning: use an embedding model already on this computer if there is one.
  if (modelsEnabled && (await ollamaStatus()).running) {
    const embedders = (await ollamaModels()).filter(m => m.canEmbed);
    const pick = embedders.find(m => m.tag.startsWith('nomic-embed-text')) || embedders[0];
    if (pick) setSetting('embedModel', pick.tag);
  }
  H.seedTeam(uses);
  if (!workMode && userName) await H.remember({ subject: 'User', predicate: 'is named', object: userName, source: 'setup' });
  const R = rules();
  for (const u of workMode || req.body.sample === true ? [] : uses) {
    const label = R.useCases.find(x => x.id === u)?.label;
    if (label) await H.remember({ subject: userName || 'User', predicate: 'wants help with', object: label.toLowerCase(), source: 'setup' });
  }
  setSetting('onboarded', true);
  setSetting('lastSeen', Date.now());
  res.json({ ok: true, agents: H.listAgents() });
}));

app.post('/api/reset', wrap(async (req, res) => {
  setSetting('onboarded', false);
  res.json({ ok: true });
}));

// ---- step zero: the machine ----
app.get('/api/system', wrap(async (req, res) => res.json(await getSpecs(req.query.fresh === '1'))));
app.get('/api/system/live', wrap(async (req, res) => res.json(await getLive())));
app.get('/api/recommend', wrap(async (req, res) => {
  const specs = await getSpecs();
  const uses = (req.query.uses || '').split(',').filter(Boolean);
  res.json({ specs, ...recommend(specs, uses), useCases: rules().useCases });
}));

if(workMode) {
  app.use('/api/room',(req,res,next)=>{
    if (req.method==='POST'&&(!req.is('application/json')||req.get('X-Flux')!=='workspace'||req.get('origin')!=='http://'+req.get('host')))return res.status(403).json({error:'Open Flux on this computer to continue.'});
    next();
  });
  mountRoom(app,wrap);
  // No sample, download, or server-control routes in this private workspace.
  app.get('/',(_,res)=>res.sendFile(path.join(root,'web/local.html')));
  app.get('/api/room/setup',wrap(async(_,res)=>{
    const enabled=()=>getSetting('personalSettings',{}).localEnabled===true;
    if(!enabled())return res.status(409).json({error:'Turn on local access to see your models.'});
    const info=await (await import('./lmStudio.js')).setup();
    if(!enabled())return res.status(409).json({error:'Local access is off.'});
    res.json(info);
  }));
  (await import('./workbench.js')).mountWorkbench(app,wrap);
  app.use('/api/yes',yesOptions);
} else {
  mountSample(app,wrap);
  mountYes(app,wrap);
}
if(!workMode)app.get('/practice',(_,res)=>res.sendFile(path.join(root,'desk/web/today.html')));
app.get('/api/health',(_,res)=>res.json({workspace:workMode?'flux-workspace':'flux-preview',modelsEnabled,pid:process.pid,preview:process.env.FLUX_PRIVATE_COPY}));
app.use(['/api/engine','/api/models','/api/cloud','/api/embed','/api/chat'],(req,res,next)=>{
  if(!modelsEnabled) return res.status(403).json({error:'Model connections are locked in practice.'});
  next();
});
// ---- engine (Ollama) ----
app.get('/api/engine', wrap(async (req, res) => res.json(await ollamaStatus())));
app.post('/api/engine/start', wrap(async (req, res) => {
  const started = startOllama();
  for (let i = 0; started && i < 20; i++) {
    if ((await ollamaStatus()).running) break;
    await new Promise(r => setTimeout(r, 500));
  }
  res.json({ started, ...(await ollamaStatus()) });
}));
app.get('/api/models', wrap(async (req, res) => {
  const specs = await getSpecs();
  const st = await ollamaStatus();
  const installed = st.running ? (await ollamaModels()).map(m => ({ ...m, fit: fit(m.sizeGB, specs) })) : [];
  res.json({ engine: st, installed });
}));
app.post('/api/models/pull', wrap(async (req, res) => {
  const send = sse(res);
  try {
    const tag=String(req.body.tag || '');
    const existed=(await ollamaModels()).some(m=>m.tag===tag);
    await ollamaPull(req.body.tag, p => send({ type: 'progress', ...p }));
    const pulled=(await ollamaModels()).find(m=>m.tag===tag);
    if(!existed && pulled?.digest) setSetting('installed:'+tag,pulled.digest);
    send({ type: 'done' });
  } catch (err) { send({ type: 'error', error: err.message }); }
  res.end();
}));
app.post('/api/models/delete', wrap(async (req, res) => { const tag=String(req.body.tag || '');
  const owned=getSetting('installed:'+tag);
  if (!owned || !(await ollamaModels()).some(m=>m.tag===tag && m.digest===owned))
    return res.status(403).json({error:'Only unchanged models installed by this workspace can be removed.'});
  await ollamaDelete(tag); setSetting('installed:'+tag,null); res.json({ ok: true }); }));

// ---- agents and talk ----
app.get('/api/agents', wrap(async (req, res) => res.json(H.listAgents())));
app.post('/api/agents', wrap(async (req, res) => res.json(H.createAgent(req.body))));
app.put('/api/agents/:id', wrap(async (req, res) => res.json(H.updateAgent(Number(req.params.id), req.body))));
app.delete('/api/agents/:id', wrap(async (req, res) => res.json({ ok: H.deleteAgent(Number(req.params.id)) })));
app.get('/api/agents/:id/messages', wrap(async (req, res) => res.json(H.history(Number(req.params.id), 200))));
app.delete('/api/agents/:id/messages', wrap(async (req, res) => {
  db.prepare('DELETE FROM messages WHERE agent_id = ?').run(Number(req.params.id));
  res.json({ ok: true });
}));
app.post('/api/agents/:id/chat', wrap(async (req, res) => {
  const send = sse(res);
  try { await H.talk(Number(req.params.id), String(req.body.text || ''), send); }
  catch (err) { send({ type: 'error', error: err.message }); }
  res.end();
}));

// ---- projects ----
app.get('/api/projects', wrap(async (req, res) => res.json(workMode?H.listProjects():projects())));
app.post('/api/projects', wrap(async (req, res) => res.json({ id: H.createProject(req.body) })));
app.put('/api/projects/:id', wrap(async (req, res) => { H.updateProject(Number(req.params.id), req.body); res.json({ ok: true }); }));
app.delete('/api/projects/:id', wrap(async (req, res) => { H.deleteProject(Number(req.params.id)); res.json({ ok: true }); }));
// Preview continuity: the project brief, read and edited by the user only.
app.get('/api/projects/:id/brief', wrap(async (req, res) => { const b = H.getProjectBrief(Number(req.params.id)); if (!b) return res.status(404).json({ error: 'Project unavailable.' }); res.json({ ...b, text: H.projectBriefText(b.project_id) }); }));
app.put('/api/projects/:id/brief', wrap(async (req,res)=>{
  if(!workMode||req.get('X-Flux')!=='workspace'||req.get('origin')!=='http://'+req.get('host'))
    return res.status(403).json({error:'Edit your brief in this workspace.'});
  if(app.locals.roomBusy?.())return res.status(409).json({error:'Stop or finish the current task before editing its context.'});
  const brief=H.updateProjectBrief(Number(req.params.id),req.body||{});
  res.json({...brief,text:H.projectBriefText(brief.project_id)});
}));
app.post('/api/projects/:id/steps', wrap(async (req, res) => { H.addStep(Number(req.params.id), req.body.text); res.json({ ok: true }); }));
app.put('/api/steps/:id', wrap(async (req, res) => { H.setStep(Number(req.params.id), req.body); res.json({ ok: true }); }));
app.delete('/api/steps/:id', wrap(async (req, res) => { H.deleteStep(Number(req.params.id)); res.json({ ok: true }); }));

// ---- decisions ----
app.get('/api/receipts',wrap(async (req,res)=>res.json(H.listDecisionReceipts())));
app.get('/api/decisions', wrap(async (req, res) => res.json(H.listDecisions(req.query.all === '1'))));
app.post('/api/decisions', wrap(async (req, res) => { H.createDecision(req.body); res.json({ ok: true }); }));
app.post('/api/decisions/:id/answer', wrap(async (req, res) => res.json(H.answerDecision(Number(req.params.id), req.body.answer,req.body.version))));
app.post('/api/decisions/:id/explain', wrap(async (req, res) => res.json({ text: await H.explainDecision(Number(req.params.id)) })));

// ---- memory ----
app.get('/api/memory', wrap(async (req, res) => res.json(H.listFacts(req.query.q || '').map(f=>({...f,locked:isLocked(f.id)})))));
app.get('/api/memory/graph', wrap(async (req, res) => res.json(H.memoryGraph())));
app.post('/api/memory', wrap(async (req, res) => { await H.remember({ ...req.body, source: 'you' }); res.json({ ok: true }); }));
app.delete('/api/memory/:id', wrap(async (req, res) => { if(isLocked(Number(req.params.id))) return res.status(409).json({error:'Unlock this memory first.'}); H.deleteFact(Number(req.params.id)); res.json({ ok: true }); }));

// ---- brief ----
app.get('/api/brief', wrap(async (req, res) => res.json(workMode?H.brief():digest())));
app.post('/api/seen', wrap(async (req, res) => { setSetting('lastSeen', Date.now()); res.json({ ok: true }); }));

app.use('/api',(_,res)=>res.status(404).json({error:'Unknown workspace action.'}));
app.use((err,req,res,next)=>{if(!res.headersSent) res.status(err.status||500).json({error:err.status===400?'Invalid request.':'Flux could not finish that action.'});});
// Built app, when there is one.
const dist = path.join(root, 'dist');
app.use(express.static(path.join(root,'web')));
if (fs.existsSync(dist)) app.use(express.static(dist));

export const server=app.listen(PORT, '127.0.0.1', () => {
  PORT=server.address().port;
  console.log(`Flux on http://127.0.0.1:${PORT}`);
});
