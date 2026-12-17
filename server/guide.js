import {memoryReading,memoryRecord} from './localMemory.js';
// Starting Ollama and checking hosted accounts are outside this guide.
// A download needs a fresh scan, separate review, and explicit permission.
import { randomUUID } from 'node:crypto';
import si from 'systeminformation';
import {localVersion,sameLocalVersion} from './pace.js';
import { fit, getSpecs, rules, systemFreeGB } from './system.js';
import { listLocalInventory, localTurn, validLocalModelName, downloadLocalModel, loadedMemory } from './ollamaRoom.js';
import { downloadable, watchTransfer, watchSpace } from './modelDownload.js';

const profiles = {
  projects: ['qwen3:8b','qwen3:4b','qwen3:1.7b','llama3.2:1b'],
  coding: ['qwen2.5-coder:7b','phi4-mini','qwen3:4b','qwen3:1.7b'],
  writing: ['gemma3:4b','llama3.2:3b','qwen3:4b','llama3.2:1b']
};
// Only fixed synthetic examples can reach this route. No custom prompts, project
// details or model replies are forwarded. These are small checks of ONE answer.
const samples = {
  quick:{prompt:'Reply with just the word READY.', answer:'READY'},
  projects:{prompt:'The launch needs a review. The review needs a draft. Nothing is done yet. Reply with only the name of the first task in lowercase.', answer:'draft'},
  coding:{prompt:'An event form accepts the first click and ignores extra clicks for 600 milliseconds. Clicks arrive at 0, 180 and 2000 milliseconds. How many are accepted? Reply with one digit.', answer:'2'},
  writing:{prompt:'Fix the spelling in “We met on Tusday.” Return only the corrected sentence, with its period and no quotation marks.', answer:'We met on Tuesday.'}
};
const down = n => Number.isFinite(n) && n >= 0 ? Math.floor(n * 10) / 10 : null;
export const available = async () => {
  const [specs, mem] = await Promise.all([getSpecs(true), si.mem()]);
  return { specs, availableGB: mem.available / (2 ** 30) };
};

// Report estimates only. Conservative limits leave 1 GB of live memory and
// 5 GB of system drive space aside. Installed copies need no download space.
function device({specs, availableGB}) {
  const free = down(availableGB);
  const drive = down(specs?.disk?.freeGB);
  const budget = down(specs?.budgetGB);
  const usable = free === null || budget === null ? null : down(Math.max(0, Math.min(free - 1, budget)));
  const system = { platform: ['win32','darwin'].includes(specs?.os?.platform) ? specs.os.platform : 'other',
    kind:['unified','cpu','gpu'].includes(specs?.kind) ? specs.kind : 'unknown',
    memoryGB: down(specs?.ramGB), availableGB: free, driveGB: drive, usableGB: usable };
  return system;
}

// The guide and chat share one decision. For installed models use at least
// the catalog estimate and include larger variants reported by Ollama.
// A verified byte count also permits custom models without a catalog entry.
function inventory(models) {
  const rows = new Map();
  for(const item of models) {
    const name = typeof item === 'string' ? item : item?.name;
    if (!validLocalModelName(name)) continue;
    if (typeof item !== 'string' && (!Number.isSafeInteger(item?.size) || item.size <= 0)) continue;
    const size = typeof item === 'string' ? 0 : item.size / 1e9;
    rows.set(name, Math.max(rows.get(name) || 0, size));
  }
  return rows;
}
function estimateFit(system,specs,sizeGB) {
  const estimate = fit(sizeGB, specs || {}, {roundUp:true});
  const fits = sizeGB > 0 && system.usableGB !== null && estimate.level === 'great' &&
    estimate.needGB <= system.usableGB;
  return {fits, needGB:estimate.needGB};
}
export function eligibleModels(machine, models) {
  const system = device(machine);
  const catalog = rules().catalog;
  const names = [];
  const installed = inventory(models);
  for(const [name,size] of installed) {
    const entry = catalog.find(m=>m.tag === name || (!m.tag.includes(':') && m.tag+':latest' === name));
    if(estimateFit(system,machine.specs,Math.max(size,entry?.sizeGB || 0)).fits) names.push(name);
  }
  return {models:names, excluded:installed.size - names.length, unknown:system.usableGB===null};
}
export function assessGuide(machine, models = []) {
  const {specs} = machine;
  const system = device(machine);
  const {usableGB:usable, driveGB:drive} = system;
  const installed = inventory(models);
  const catalog = rules().catalog.map(({tag, name, sizeGB, good}) => {
    const local = installed.has(tag) ? tag : !tag.includes(':') && installed.has(tag + ':latest') ? tag + ':latest' : '';
    sizeGB = Math.max(sizeGB, installed.get(local) || 0);
    const {fits,needGB} = estimateFit(system,specs,sizeGB);
    return {tag:local || tag, catalogTag:tag, name, sizeGB:Math.ceil(sizeGB*10)/10, needGB, good, installed:!!local,
      fits, enoughSpace:!!local || (drive !== null && sizeGB + 5 <= drive)};
  });
  const suggestions = {}, alternatives = {};
  for (const [goal, order] of Object.entries(profiles)) {
    // Prefer a useful installed model. When the only installed choice is a
    // poor match, still offer a goal-specific download and a lighter option.
    const rank = m => (m.good.includes(goal) ? 0 : 100) +
      (order.includes(m.catalogTag) ? order.indexOf(m.catalogTag) : 10);
    const ranked = [...catalog].sort((a,b) => rank(a) - rank(b) || a.sizeGB - b.sizeGB);
    const options = ranked.filter(m => m.fits && m.enoughSpace);
    const present = options.filter(m => m.installed);
    const curated = options.filter(m => order.includes(m.catalogTag));
    const pick = present[0] || curated[0];
    alternatives[goal]=[];
    if (!pick) {
      const reason = usable === null ? 'unknown' : !ranked.some(m => m.fits && order.includes(m.catalogTag))
        ? 'memory' : drive === null ? 'storage-unknown' : 'storage';
      suggestions[goal] = { reason };
      continue;
    }
    const describe = ({tag,name,sizeGB,needGB,installed,good}) => ({
      tag,name,sizeGB,needGB,installed,matched:good.includes(goal),
      spareGB:down(Math.max(0,usable-needGB))
    });
    suggestions[goal] = describe(pick);
    const lighter = curated.filter(m=>m.needGB<pick.needGB).sort((a,b)=>a.needGB-b.needGB)[0];
    const preferred = curated.find(m=>m.good.includes(goal));
    const choices = new Set([!pick.good.includes(goal) && preferred, present[1], lighter, ...present.slice(2)]);
    alternatives[goal]=[...choices].filter(m=>m && m!==pick).slice(0,3).map(describe);
  }
  return {system,suggestions,alternatives,count:installed.size,
    unlisted:installed.size - catalog.filter(m=>m.installed).length};
}

const defaults = {
  prefs: async () => (await import('./db.js')).getSetting('personalSettings', {}),
  hardware: available, list:listLocalInventory, turn:localTurn, now: Date.now
};
function fail(message, status = 409) {
  throw Object.assign(new Error(message), {status});
}
const requireLocal = async deps => {
  const p = await deps.prefs();
  if (p?.localEnabled !== true || p.dynamic !== true || p.dynamicScope !== 'local')
    fail('Choose Run on this computer first. No online backup will be used.');
};
async function hardware(deps) {
  try { return await deps.hardware(); }
  catch { return {specs:{}, availableGB:null}; }
}

export function mountGuide(app, wrap, overrides = {}) {
  const deps = {...defaults, ...overrides};
  const grants = new Map();
  // Practice has no downloader. A test fixture can inject a simulated one.
  const download=overrides.download??(process.env.FLUX_WORKSPACE==='1'&&!Object.keys(overrides).length?downloadLocalModel:null);
  const memory=overrides.memory??(process.env.FLUX_WORKSPACE==='1'&&!Object.keys(overrides).length?loadedMemory:null);
  const offers=new Map(),reviews=new Map();
  let testing=false,transferring=false,transferRevision=0;
  // Round 79 r6: samples, downloads and project runs share one local runtime.
  // While a project run is active, setup work waits. It never makes a run fail.
  const runActive=overrides.busy??(()=>app.locals?.roomBusy?.()===true);
  const quiet=()=>{if(runActive())fail('A Flux task is running on this computer. Wait for it to finish, then try this setup step again.')};
  const put=(store,value)=>{
    const id=randomUUID(),now=deps.now();
    for(const [key,entry] of store)if(entry.expires<=now)store.delete(key);
    if(store.size>=32)store.delete(store.keys().next().value);
    store.set(id,{...value,expires:now+180000});
    return id;
  };
  let access = new AbortController();
  // The workspace invokes this on a routing change, including switching local
  // access off and back on before a previously opened guide finishes its scan.
  if (app.locals) app.locals.invalidateGuide = () => {
    grants.clear();offers.clear();reviews.clear();
    const prior=access;
    access=new AbortController();
    prior.abort();
  };
  const fresh = signal => {
    if (signal.aborted) fail('Settings changed or the check timed out. Check this computer again.');
  };
  const post = (path, consent, handler, streaming=false) => app.post('/api/room/guide/' + path, wrap(async (req,res) => {
    if (req.get('X-Flux') !== 'workspace' || !req.is('application/json') ||
        req.get('origin') !== 'http://' + req.get('host') || req.body?.consent !== consent)
      fail('Confirm this step in Flux first.',403);
    const closed = new AbortController();
    res.once('close', () => closed.abort());
    const signal=AbortSignal.any([AbortSignal.timeout(streaming?4*60*60*1000:45000),closed.signal,access.signal]);
    await requireLocal(deps);
    fresh(signal);
    if(streaming)return handler(req.body,signal,res);
    const data = await handler(req.body, signal);
    fresh(signal);
    if (!res.destroyed) res.json(data);
  }));
  post('scan','check-this-computer',async (body,signal) => {
    // A transfer in another window may finish during any of these reads.
    const transferAtScan=transferring?null:transferRevision;
    const machine = await hardware(deps);
    await requireLocal(deps);
    fresh(signal);
    let models = [], connected = true;
    try { models = await deps.list(signal); } catch { connected = false; }
    await requireLocal(deps);
    fresh(signal);
    const report = assessGuide(machine, models);
    if(connected&&memory){
      let snapshot=null;
      try{snapshot=memoryReading(await memory(signal))}catch{}
      await requireLocal(deps);
      fresh(signal);
      report.system.loaded=snapshot;
    }
    const prefs=await deps.prefs();
    fresh(signal);
    if(transferring||transferAtScan!==transferRevision)
      return {connected,ticket:null,downloadBlocked:true};
    const allowed = new Map();
    for (const [goal,pick] of Object.entries(report.suggestions)) {
      for(const m of [pick,...report.alternatives[goal]]) if(m.installed) {
        if(!allowed.has(m.tag)) allowed.set(m.tag,new Set(['quick']));
        allowed.get(m.tag).add(goal);
      }
    }
    const ticket = allowed.size ? randomUUID() : null;
    for (const [key,value] of grants) if (value.expires <= deps.now()) grants.delete(key);
    if (ticket) {
      if (grants.size >= 16) grants.delete(grants.keys().next().value);
      const versions=new Map(models.filter(m=>allowed.has(m?.name)).map(m=>[m.name,localVersion(m)]));
      grants.set(ticket, {allowed, versions, expires:deps.now()+180000});
    }
    // A scan can only offer a review. No scan token permits a transfer.
    const downloads=[];
    if(download&&connected&&!transferring&&['approved','trusted'].includes(prefs?.internet)){
      fresh(signal);
      for(const [goal,pick] of Object.entries(report.suggestions)){
        for(const m of [pick,...report.alternatives[goal]]){
          if(m.installed||!downloadable(m.tag,m.sizeGB)||downloads.some(d=>d.tag===m.tag))continue;
          const offer=put(offers,{goal,tag:m.tag,name:m.name,sizeGB:m.sizeGB,internet:prefs.internet});
          downloads.push({tag:m.tag,offer});
        }
      }
    }
    return {...report, connected, ticket,...(downloads.length?{downloads}:{}),examples:Object.fromEntries(
      Object.entries(samples).map(([id,{prompt}])=>[id,prompt]))};
  });
  const validFields=(body,fields)=>Object.keys(body).length===fields.length&&fields.every(f=>Object.hasOwn(body,f));
  const permission=async(grant,signal)=>{
    await requireLocal(deps);
    const p=await deps.prefs();
    fresh(signal);
    if(!download||!grant||!['approved','trusted'].includes(p?.internet)||grant.internet!==p.internet||
       grant.expires<=deps.now()||!downloadable(grant.tag,grant.sizeGB))
      fail('Check this computer again and review the download. Nothing new was requested.');
  };
  async function eligible(grant,signal){
    await permission(grant,signal);
    let installed;
    try{installed=await deps.list(signal)}catch{fail('Open Ollama and check this computer again.')}
    const machine=await hardware(deps);
    await permission(grant,signal);
    const report=assessGuide(machine,installed);
    const pick=[report.suggestions[grant.goal],...report.alternatives[grant.goal]].find(m=>m.tag===grant.tag);
    if(!pick||pick.installed||pick.name!==grant.name||pick.sizeGB!==grant.sizeGB)
      fail('The installed models, free space or memory changed. Check this computer again.');
    return {tag:pick.tag,name:pick.name,sizeGB:pick.sizeGB,needGB:pick.needGB,driveGB:report.system.driveGB};
  }
  post('review-download','review-one-model',async(body,signal)=>{
    if(!validFields(body,['consent','offer','tag']))fail('Review an available model first.',403);
    const offer=offers.get(body.offer);
    if(!offer||offer.tag!==body.tag||testing||transferring)fail('Check this computer again before reviewing a download.');
    const item=await eligible(offer,signal);
    // Do not grant an approval across a simultaneous scan or settings change.
    fresh(signal);
    if(transferring||testing||offers.get(body.offer)!==offer)fail('Recheck your computer after this local work finishes.');
    // Cancelling and opening the same offer again supersedes the earlier review.
    for(const [id,old] of reviews)if(old.offer===body.offer)reviews.delete(id);
    const ticket=put(reviews,{...offer,offer:body.offer});
    return {...item,ticket};
  });
  post('download','download-one-model',async(body,signal,res)=>{
    if(!validFields(body,['consent','ticket','tag','sizeGB','confirm'])||body.confirm!==true)
      fail('Confirm one model download in Flux.',403);
    const grant=reviews.get(body.ticket);
    if(!grant||grant.tag!==body.tag||grant.sizeGB!==body.sizeGB)fail('Review the exact model and size again.',403);
    if(transferring||testing)fail('Wait for the current local work to finish.');
    quiet();
    // Reserve synchronously before any device read. Other tabs must rescan.
    transferring=true;transferRevision++;reviews.clear();offers.clear();
    const clock=watchTransfer(signal);
    const readDrive=overrides.hardware?async()=>device(await hardware(deps)).driveGB:systemFreeGB;
    const storage=watchSpace(clock.signal,readDrive);
    signal=storage.signal;
    let sent=false;
    const emit=value=>{
      fresh(signal);
      if(res.destroyed||res.writableEnded)fail('The download window closed.');
      if(!sent){
        res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
        sent=true;
      }
      res.write(JSON.stringify(value)+'\n');
    };
    try{
      const item=await eligible(grant,signal);
      fresh(signal);
      let last=-Infinity;
      const update=e=>{
        clock.progress();
        if(e.phase==='part'){
          if(deps.now()-last<250&&e.bytes!==e.total)return;
          last=deps.now();
          emit({phase:'part',bytes:e.bytes,total:e.total});
        }else if(['checking','contacting','verifying'].includes(e.phase))emit({phase:e.phase});
      };
      quiet();
      emit({phase:'starting'});
      const row=await download({tag:grant.tag,sizeGB:grant.sizeGB,signal,
        recheck:()=>permission(grant,signal),validateTime:()=>{
          if(grant.expires<=deps.now())fail('The download approval expired. Review again.');
        },update});
      fresh(signal);
      const version=localVersion(row);
      const named=row?.name===grant.tag||(!grant.tag.includes(':')&&row?.name===grant.tag+':latest');
      if(!version?.digest||!named)fail('The installed model could not be verified.');
      const machine=await hardware(deps);
      fresh(signal);
      const free=device(machine).driveGB;
      if(free===null||free<5){
        // The name and digest have been checked. Never tell someone that a
        // completed download was interrupted or prompt them to download twice.
        res.end(JSON.stringify({phase:'stopped',reason:free===null?'installed-unknown':'installed-low'})+'\n');
        return;
      }
      const fits=eligibleModels(machine,[row]).models.includes(row.name);
      emit({phase:'installed',tag:item.tag,model:row.name,bytes:version.size,fits});
      res.end();
    }catch(error){
      if(!sent)throw error;
      if(!res.destroyed&&!res.writableEnded){
        // Do not forward runtime errors, filenames or URLs. A cancelled
        // request does not imply that downloaded files were removed.
        const reason=storage.reason()||(clock.stalled()?'stalled':signal.aborted?'interrupted':error?.alreadyPresent?'exists':'incomplete');
        res.end(JSON.stringify({phase:'stopped',reason})+'\n');
      }
    }finally{storage.close();clock.close();transferring=false}
  },true);
  post('test','run-one-sample', async ({ticket,model,example='quick'}, signal) => {
    const grant = grants.get(ticket);
    if (!grant || grant.expires <= deps.now() || !grant.allowed.get(model)?.has(example))
      fail('Check this computer again before testing the suggested model.');
    if (transferring)fail('Wait for the current model download to finish.');
    if (testing) fail('Wait for the previous sample to finish first.');
    quiet();
    grants.delete(ticket);
    testing = true;
    try {
      const current = assessGuide(await hardware(deps), [model]);
      if (!Object.values(current.suggestions).some(s => s.installed && s.tag === model))
        fail('The available memory changed. Check this computer again.');
      await requireLocal(deps);
      fresh(signal);
      let installed;
      try { installed = await deps.list(signal); } catch { fail('Open Ollama and check this computer again.'); }
      await requireLocal(deps);
      const row=installed.find(m=>(m?.name ?? m)===model);
      if(!row) fail('That model is no longer available. Check again to see other choices.');
      if (!sameLocalVersion(grant.versions.get(model),row))
        fail('The available memory or model size changed, or this is a different model file. Check this computer again.');
      if (!eligibleModels(await hardware(deps),[row]).models.includes(model))
        fail('The available memory or model size changed. Check this computer again.');
      await requireLocal(deps);
      fresh(signal);
      if (signal.aborted || grant.expires <= deps.now()) fail('This check expired. Check this computer again.');
      const start = deps.now();
      const {prompt,answer}=samples[example];
      let reply;
      quiet();
      try {
        reply = await deps.turn({model,...(memory?{measureMemory:true}:{}), expectedSize:row?.size, expectedDigest:localVersion(row)?.digest, signal, system:'Follow the one instruction in the sample. No tools.',prompt});
      } catch {
        fresh(signal);
        fail('The sample could not finish. Make sure Ollama is open, then check again.');
      }
      await requireLocal(deps);
      fresh(signal);
      if (reply?.model !== model || reply?.text !== answer)
        fail('The reply did not match the exact answer. Check again and try a different model or a simpler test.');
      return {model,...(memory?{localMemory:memoryRecord(reply.localMemory)}:{}), elapsedMs:Math.max(0, deps.now()-start),...(example==='quick'?{}:{example,answer})};
    } finally { testing = false; }
  });
}
