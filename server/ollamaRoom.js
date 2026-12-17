import {summarizeLoaded} from './localMemory.js';
// Runtime only. The caller enforces opt-in and freezes the selected name at approval.
// Nothing runs on import. Do not use OLLAMA_HOST, CLI credentials, tools or automatic downloads.
import {downloadable,requireUnused,readTransfer} from './modelDownload.js';
const base = 'http://127.0.0.1:11434/api/';
const invalid = 'Ollama returned an invalid reply. No further turns were started.';
const unavailable = 'Select an installed local chat model. Cloud models and remote aliases are unavailable.';
class LocalError extends Error {}
const identityError=(message,modelIssue='unverified')=>
  Object.assign(new LocalError(message),{modelIssue,fitNotice:message});
const changedVersion='The local model file changed or could not be confirmed. Preview the team again. No replacement was used.';
function refuse(message = invalid) { throw new LocalError(message); }
function check(signal) {
  if (signal.aborted) refuse(signal.reason?.name === 'TimeoutError'
    ? 'Ollama timed out. No retry was started.' : 'Local run stopped.');
}
async function bounded(parent, ms, task) {
  const controller = new AbortController();
  const deadline = AbortSignal.timeout(ms);
  const signal = AbortSignal.any([controller.signal, deadline, ...(parent ? [parent] : [])]);
  try {
    check(signal);
    const result = await task(signal);
    check(signal);
    return result;
  } catch (error) {
    check(signal);
    if (error instanceof LocalError) throw error;
    refuse('Cannot reach Ollama on this computer. Check that it is running.');
  } finally { controller.abort(); }
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function decode(line) {
  try { return JSON.parse(line); }
  catch { refuse(); }
}
async function* chunks(path, payload, signal, limit) {
  check(signal);
  // The runtime must not route loopback requests through an environment proxy.
  if (process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy') ||
      /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS || ''))
    refuse('Ollama needs a direct loopback connection. A proxy is active for this process.');
  const target = base + path;
  const response = await fetch(target, {
    redirect:'error', credentials:'omit', cache:'no-store', signal,
    ...(payload ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)} : {method:'GET'})
  });
  if (response.redirected || (response.url && response.url !== target)) refuse('Ollama redirected a local request. Stopped.');
  if (!response.ok) refuse('Ollama could not complete the local request. Check the model and available memory.');
  if (!response.body) refuse();
  let size = 0;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  for await (const block of response.body) {
    check(signal);
    size += block.byteLength;
    if (size > limit) refuse('The Ollama response was too large.');
    yield decoder.decode(block, {stream:true});
  }
  check(signal);
  const tail = decoder.decode();
  if (tail) yield tail;
}
async function metadata(path, payload, signal) {
  let body = '';
  for await (const chunk of chunks(path, payload, signal, 4 * 1024 * 1024)) body += chunk;
  const record = decode(body);
  if (!object(record) || record.error) refuse('Ollama could not verify the installed models.');
  return record;
}
const remoteName = /(?:cloud|remote|https?:\/\/|ollama\.com)/i;
const validName = name => typeof name === 'string' && name.length <= 180 &&
  /^[a-z\d][a-z\d._-]*(?:\/[a-z\d][a-z\d._-]*)*(?::[a-z\d][a-z\d._-]*)?$/i.test(name) &&
  !remoteName.test(name);
function remote(record) {
  if (!object(record)) return false;
  return Object.entries(record).some(([key,value]) => {
    const field = key.toLowerCase().replace(/[^a-z]/g,'');
    if (/^(?:is)?(?:remote|cloud)/.test(field)) return Boolean(value);
    return /^(?:name|model|parentmodel|family|format|provider|source|type|host|url)$/.test(field)
      && typeof value === 'string' && remoteName.test(value);
  });
}
async function installed(signal) {
  const {models} = await metadata('tags', null, signal);
  if (!Array.isArray(models)) refuse('Ollama did not return its installed models.');
  const entries = new Map();
  for (const item of models) {
    const name = item?.name ?? item?.model;
    if (!validName(name)) continue;
    const ok = (!item.model || item.model === name) && Number.isSafeInteger(item.size) && item.size > 0 &&
      !remote(item) && !remote(item.details);
    // An ambiguous name cannot identify an approved model.
    entries.set(name,ok && !entries.has(name) ? item : null);
  }
  return entries;
}
// Discover supported values, never infer settings from a model's display name.
// Ollama silently falls back for unknown strings, so require an exact match.
// https://docs.ollama.com/capabilities/thinking
const levels=['low','medium','high'];
function reasoning(info) {
  const defaults={efforts:[]};
  const values=info.thinking?.values;
  // Older servers cannot attest which overrides a model accepts.
  if (values==null) return defaults;
  if (!Array.isArray(values)) return false;
  const families=[info.details.family,info.model_info['general.architecture']].filter(v=>typeof v==='string' && v.trim());
  if (families.length && info.capabilities.includes('thinking')) {
    if (values.length===2 && values.includes(true) && values.includes(false) &&
        !families.some(v=>/^gpt[-_]?oss$/i.test(v))) return {efforts:['off','on']};
    if (values.includes('low') && values.every(v=>levels.includes(v)))
      return {efforts:levels.filter(v=>values.includes(v))};
  }
  // Keep the old eligibility rule for models with no verified level controls.
  return values.includes(false) && defaults;
}
// Only a SHA-256 value from installed-model metadata can leave this adapter.
// A label is mutable. Bind the tag and byte count even on older runtimes.
function fingerprint(value){
  return typeof value==='string'&&/^(?:sha256:)?[0-9a-f]{64}$/i.test(value)?value.slice(-64).toLowerCase():null;
}
function version(entry,info){
  const digest=fingerprint(entry.digest)||fingerprint(info.digest);
  return digest?{digest}:{};
}
async function inspect(name, entry, signal) {
  if (!entry) return false;
  const info = await metadata('show',{model:name},signal);
  if ([info,info.details,info.model_info].some(remote)) return false;
  if ((info.name && info.name !== name) || (info.model && info.model !== name)) return false;
  if (info.digest && entry.digest && info.digest !== entry.digest &&
      (!fingerprint(info.digest)||fingerprint(info.digest)!==fingerprint(entry.digest))) return false;
  if (!Array.isArray(info.capabilities) || !info.capabilities.includes('completion')) return false;
  // Require positive evidence of local weights as well as no upstream host.
  const controls=['gguf','safetensors','mlx'].includes(String(info.details?.format || '').toLowerCase())
    && object(info.model_info) && Object.keys(info.model_info).length > 0 && reasoning(info);
  return controls&&{...controls,...version(entry,info)};
}
async function verify(name, signal) {
  if (!validName(name)) refuse(unavailable);
  const tags = await installed(signal);
  const controls=await inspect(name,tags.get(name),signal);
  if (!controls) refuse(unavailable);
  return {size:tags.get(name).size,...controls};
}
export async function listLocalModels(signal) {
  return (await listLocalInventory(signal)).map(row=>row.name);
}
export async function listLocalInventory(signal) {
  return bounded(signal,15000,async current=>{
    const entries = [...await installed(current)];
    const allowed = [];
    for (let i = 0; i < entries.length; i += 4) {
      const batch = entries.slice(i,i+4);
      const checks = await Promise.all(batch.map(([name,item])=>inspect(name,item,current)));
      batch.forEach(([name,item],index)=>{
        const controls=checks[index];
        if (controls) allowed.push({name,size:item.size,...(controls.digest?{digest:controls.digest}:{}),...(controls.efforts.length?{efforts:controls.efforts}:{})});
      });
    }
    return allowed;
  });
}
export async function localStatus(model,signal) {
  try {
    const checked=await bounded(signal,7000,s=>verify(model,s));
    return {ready:true, model,...checked,speeds:['standard'], detail:'Installed on this computer through Ollama.'};
  } catch (error) {
    return {ready:false,model:validName(model)?model:'',detail:error instanceof LocalError?error.message:unavailable};
  }
}
// An explicit computer check or an approved local turn can request a snapshot.
// There is no polling, model load, prompt or hosted fallback on this path.
export async function loadedMemory(signal){
  try{
    // Never make a valuable reply wait on a slow statistics service.
    // Two 200 ms deadlines per local turn. No retry or fallback.
    return await bounded(signal,200,async current=>summarizeLoaded(await metadata('ps',null,current)));
  }catch{
    if(signal)check(signal);
    return null;
  }
}
// Setup samples and project turns share one runtime on this computer.
let working=false;
// Round 79 r6: a refusal because another local task holds the runtime is
// marked, so a caller can wait and never blames the model for it.
const busy=message=>Object.assign(new LocalError(message),{busy:true});
export const localBusy=()=>working;
export async function localTurn(request) {
  if(working) throw busy('Wait for the local model to finish before starting another turn.');
  working=true;
  try {
    const measure=request.measureMemory===true;
    const before=measure?await loadedMemory(request.signal):null;
    // A tag can be reassigned while an answer is streaming. Recheck the
    // exact local inventory entry after the final sample, before handing
    // over text or awarding credit. Never include file IDs in the reply.
    const {answer,size,digest}=await sendLocal(request);
    const after=measure?await loadedMemory(request.signal):null;
    if(request.signal)check(request.signal);
    if(digest||request.expectedSize!==undefined){
      let current;
      try{current=await bounded(request.signal,7000,s=>verify(request.model,s))}
      catch{
        if(request.signal)check(request.signal);
        throw identityError('Flux could not confirm the local model after its reply. Check the installed model and preview the team again.');
      }
      if(current.size!==size||digest&&current.digest!==digest)
        throw identityError(changedVersion,current.size!==size||current.digest?'changed':'unverified');
    }
    return measure?{...answer,localMemory:{before,after}}:answer;
  }
  finally { working=false; }
}
async function sendLocal({model,expectedSize,expectedDigest,effort,speed='standard',fast=false,system,prompt,signal,onModel=()=>{},onDelta=()=>{}}) {
  if (speed!=='standard' || fast!==false)
    refuse('This local model supports only the Standard speed setting. Preview the team again.');
  if (![system,prompt].every(s=>typeof s==='string' && s.trim() && !s.includes('\0')) ||
      Buffer.byteLength(system)>24000 || Buffer.byteLength(prompt)>512*1024)
    refuse('Enter a shorter plain text request.');
  // Check again immediately before sending. Never substitute another model.
  const {size,efforts,digest}=await bounded(signal,7000,s=>verify(model,s));
  if(expectedDigest!==undefined && (!digest||digest!==expectedDigest)){
    throw identityError(changedVersion,digest?'changed':'unverified');
  }
  if(expectedSize!==undefined && expectedSize!==size) throw identityError('The local model size changed. Check it again.','changed');
  if (effort!==undefined && !efforts.includes(effort))
    refuse('The selected local setting is unavailable. Preview the team again.');
  // Preserve the existing no-thinking default. Named-only models need a level.
  const think=efforts.includes('on') ? effort==='on' : effort ?? (efforts.includes('low') ? 'low' : false);
  return bounded(signal,180000,async current=>{
    const body={model,stream:true,think,messages:[{role:'system',content:system},{role:'user',content:prompt}]};
    let pending='',output='',held='',finished=false,identified=false;
    function read(raw) {
      check(current);
      if (!raw.trim()) return;
      const item=decode(raw);
      if (finished || !object(item) || item.error || typeof item.done !== 'boolean') refuse();
      if (item.model !== model || remote(item))
        throw identityError('Ollama returned a different or remote model. Stopped.',
          validName(item.model)&&item.model!==model?'changed':'unverified');
      const msg=item.message;
      if (!object(msg) || msg.role!=='assistant' || typeof msg.content!=='string' ||
          (msg.tool_calls!=null && (!Array.isArray(msg.tool_calls) || msg.tool_calls.length)) ||
          msg.tool_call_id || msg.tool_name || msg.images?.length || item.tool_calls?.length) refuse();
      if (item.done && item.done_reason && item.done_reason!=='stop') refuse('Ollama stopped before finishing the answer.');
      if (!identified) { identified=true; onModel(model); }
      // Never surface the dedicated thinking field. Hold split reasoning tags
      // back as well, and fail closed if a model places them in public content.
      const content=held+msg.content;
      if (/<\s*\/?\s*(?:think(?:ing)?|analysis|reasoning)\b|<\|(?:channel|analysis|thinking)\|>/i.test(content))
        refuse('This model included hidden reasoning. Choose a different local model.');
      const start=content.lastIndexOf('<');
      held=(!item.done && start!==-1 && content.indexOf('>',start)===-1)?content.slice(start):'';
      const delta=content.slice(0,content.length-held.length);
      if (output.length+content.length>40000) refuse('The local reply was too long.');
      if (delta) { check(current); output+=delta; onDelta(delta); }
      finished=item.done;
    }
    for await (const part of chunks('chat',body,current,4*1024*1024)) {
      const lines=(pending+part).split('\n');
      pending=lines.pop();
      for(const line of lines) read(line);
      if (pending.length>512*1024) refuse();
    }
    if (pending.trim()) read(pending);
    if (!finished || !output.trim()) refuse('Ollama did not return a complete answer.');
    return {answer:{model,text:output.trim()},size,digest};
  });
}

export {validName as validLocalModelName};

// Only the explicit user-controlled setup route can invoke this. The old
// Studio download and delete endpoints remain disabled. Serialize with chat.
export async function downloadLocalModel({tag,sizeGB,signal,recheck,update,validateTime}){
  if(!downloadable(tag,sizeGB)||!signal||typeof recheck!=='function'||typeof update!=='function')
    refuse('Review an available model before downloading.');
  if(working)throw busy('Wait for the active local work to finish.');
  working=true;
  try{
    check(signal);
    // Existing tags can be aliases, non-chat models or too large to appear
    // in the guide. Do the full inventory check immediately before the pull.
    await recheck();
    check(signal);
    const raw=await bounded(signal,7000,s=>metadata('tags',null,s));
    requireUnused(tag,raw.models);
    // No asynchronous work between this final inventory/approval check
    // and starting the request. Ollama does not offer atomic create-only.
    validateTime?.();
    check(signal);
    // No redirects, proxy inheritance, explicit hosts or insecure transport.
    const stream=chunks('pull',{model:tag,stream:true,insecure:false},signal,128*1024*1024);
    await readTransfer(stream,signal,update);
    check(signal);
    update({phase:'checking'});
    // A success line alone proves nothing about a usable local chat model.
    const current=await bounded(signal,15000,async s=>{
      const inventory=await installed(s);
      const aliases=tag.includes(':')?[tag]:[tag,tag+':latest'];
      const matches=aliases.filter(name=>inventory.has(name));
      if(matches.length!==1)refuse();
      const model=matches[0],entry=inventory.get(model);
      const info=await inspect(model,entry,s);
      if(!info||!info.digest)refuse();
      // Read the installed tag a second time after its capabilities check.
      // Require the same reported identity and size, even when /show alone
      // provides a digest. This is stability, not publisher verification.
      const current=await installed(s),second=current.get(model);
      if(!second||aliases.some(name=>name!==model&&current.has(name))||
         entry.size!==second.size||fingerprint(entry.digest)!==fingerprint(second.digest))refuse();
      const latest=fingerprint(second.digest) || (await inspect(model,second,s))?.digest;
      if(!latest||latest!==info.digest)refuse();
      return {name:model,size:entry.size,digest:info.digest};
    });
    check(signal);
    return current;
  }finally{working=false}
}
