// Private Mac preview. Discovery is read-only. Only localTurn can request a load.
import http from 'node:http';
import {homedir, totalmem, freemem} from 'node:os';
import {join} from 'node:path';
import {accessSync, constants} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID, createHash} from 'node:crypto';
import si from 'systeminformation';

const GiB=1024**3;
const profiles=new Map([
  ['qwen/qwen3-coder-next',{context:65536,ttl:14400,extra:6}],
  ['qwen/qwen3.6-35b-a3b',{context:262144,ttl:1800,extra:12}]
]);
const lms=join(homedir(),'.lmstudio','bin','lms');
export const validLocalModelName=name=>profiles.has(name);
const issue=message=>Object.assign(new Error(message),{status:409,fitNotice:message});
const unavailable='Open LM Studio and check its local server on port 1234. Flux needs its local model list. Nothing was sent online.';
const badList='LM Studio did not report clear model sizes and loaded copies. Refresh setup before starting.';
const changed='The selected model changed. Review a new plan before continuing.';
const positive=v=>Number.isSafeInteger(v)&&v>0;
const display=n=>Math.round(10*n/GiB)/10;
const fingerprint=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');

function request(path,body,signal,ms=8000){
  const deadline=AbortSignal.timeout(ms);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  const data=body&&Buffer.from(JSON.stringify(body));
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(issue(signal?.aborted?'Stopped.':deadline.aborted?
      'LM Studio took too long. Nothing was retried.':body?'LM Studio could not finish this step. Check the selected model and review again.':unavailable));
    const req=http.request({hostname:'127.0.0.1',port:1234,path,agent:false,signal:stop,
      method:data?'POST':'GET',headers:data?{'Content-Type':'application/json','Content-Length':data.length}:{}},res=>{
      if(res.statusCode!==200){res.destroy();fail();return}
      const chunks=[];
      let length=0;
      res.on('error',fail);
      res.on('data',chunk=>{
        if((length+=chunk.length)>4*1024*1024){res.destroy();fail();return}
        chunks.push(chunk);
      });
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString()))}catch{fail()}});
    });
    req.on('error',fail);
    req.end(data);
  });
}

export async function hardware(){
  const mem=await si.mem().catch(()=>null);
  const total=totalmem(),free=freemem(),available=mem?.available,swap=mem?.swapused;
  if(!positive(total)||!positive(available)||available>total||!Number.isFinite(free)||free<0||
     !Number.isFinite(swap)||swap<0)throw issue('Flux cannot read available Mac memory. Close unused apps and refresh setup.');
  return {total,free,available,swap,budget:Math.floor(total*.65)};
}

async function inventory(signal){
  const raw=await request('/api/v1/models',null,signal);
  if(!Array.isArray(raw?.models))throw issue(badList);
  const instances=new Set(),rows=[];
  let resident=0,loadedBytes=0,otherLoads=0,canLoad=true;
  try{accessSync(lms,constants.X_OK)}catch{canLoad=false}
  for(const m of raw.models){
    if(!Array.isArray(m?.loaded_instances))throw issue(badList);
    const loaded=m.loaded_instances;
    for(const instance of loaded){
      if(!positive(m.size_bytes)||typeof instance?.id!=='string'||!instance.id||instances.has(instance.id))throw issue(badList);
      instances.add(instance.id);
      loadedBytes+=m.size_bytes;
      resident+=Math.ceil(m.size_bytes*1.15+.6*GiB)+(profiles.get(m.key)?.extra||0)*GiB;
      if(m.type!=='embedding'||m.size_bytes>GiB)otherLoads++;
    }
    if(m.type!=='llm'||!profiles.has(m.key)||m.remote||m.is_remote||m.host||m.server_id||
      !['gguf','mlx'].includes(String(m.format).toLowerCase()))continue;
    if(!positive(m.size_bytes)||rows.some(r=>r.name===m.key))throw issue(badList);
    const profile=profiles.get(m.key);
    const context=loaded.length?loaded[0].config?.context_length:profile.context;
    const size=m.size_bytes;
    // This describes the installed variant only. It is never a binary digest or independent review credit.
    const descriptor=fingerprint([m.key,size,m.format,m.architecture,m.params_string,m.quantization?.name,m.quantization?.bits_per_weight]);
    rows.push({name:m.key,size,descriptor,instance:loaded[0]?.id,context,count:loaded.length,
      need:Math.ceil(size*1.15+(.6+profile.extra)*GiB),canLoad});
  }
  return {rows,resident,otherLoads,reading:{count:instances.size,bytes:loadedBytes}};
}

async function snapshot(signal){
  const {rows,resident,otherLoads,reading}=await inventory(signal);
  const machine=await hardware();
  const {total,available,swap,budget}=machine;
  const reserve=Math.max(3*GiB,total*.04);
  for(const r of rows){
    const extra=r.instance?0:r.need;
    r.hold=otherLoads>1?'Multiple models are loaded. Leave only one large model in LM Studio.':
      r.count>1?'Several copies are loaded. Keep one copy.':
      !r.instance&&otherLoads?'Another model is loaded. Flux leaves it in place.':
      !r.instance&&!r.canLoad?'Load this model in LM Studio first. Its local loader is unavailable.':
      !positive(r.context)||r.context<4096||r.context>profiles.get(r.name).context?'Check the loaded context size in LM Studio.':
      swap>20*GiB?'Mac swap use is high. Close unused apps and refresh.':
      resident+extra>budget?'The estimated model memory exceeds the 65% limit.':
      available<extra+reserve?'There is too little available memory. Close unused apps and refresh.':'';
  }
  return {rows,machine,resident,otherLoads,reading};
}

export function fit(rows){
  const models=rows.filter(r=>r.hold==='').map(r=>r.name);
  const held=rows.filter(r=>r.hold);
  return {models,excluded:held.length,notice:!rows.length?
    'Neither supported Qwen model was found in LM Studio on this Mac. No downloads were started.':
    models.length?'':held.find(r=>r.instance)?.hold||held[0]?.hold||badList};
}
export async function listLocalInventory(signal){return (await snapshot(signal)).rows}
export async function setup(signal){
  // A closed LM Studio server should not hide what the Mac can support.
  const describe=({total,free,available,budget,swap})=>({total:display(total),free:display(free),
    available:display(available),budget:display(budget),swap:display(swap)});
  let data;
  try{data=await snapshot(signal)}
  catch(e){
    if(signal?.aborted)throw e;
    return {models:[],choices:[],notice:e.fitNotice||unavailable,memory:describe(await hardware())};
  }
  const {rows,machine,resident,otherLoads}=data;
  return {...fit(rows),memory:{...describe(machine),resident:display(resident),loads:otherLoads},
    choices:rows.map(r=>({model:r.name,loaded:!!r.instance,estimate:display(r.need),hold:r.hold}))};
}
export async function localStatus(model,signal){
  const {rows,reading}=await snapshot(signal);
  const row=rows.find(r=>r.name===model);
  if(!row||row.hold)throw issue(row?.hold||changed);
  return {...row,reading,ready:true,model,detail:row.instance?'Already loaded on this Mac.':'Loads only after approval.',efforts:[]};
}

// Use an unpredictable identifier and an idle timer. Never evict a shared model.
// A missing loader never leads to running an installer or trying another server.
async function load(model,id,signal){
  const p=profiles.get(model);
  const args=['load',model,'--identifier',id,'--context-length',String(p.context),'--ttl',String(p.ttl)];
  try{
    await promisify(execFile)(lms,args,{signal,timeout:150000,maxBuffer:1024*1024,
      env:{HOME:homedir(),PATH:'/usr/bin:/bin:/usr/sbin:/sbin'},cwd:homedir(),shell:false});
  }catch{throw issue('LM Studio could not load this model. Check it in LM Studio before previewing again.')}
}
async function release(model,id){
  const {rows}=await inventory();
  if(rows.some(r=>r.name===model&&r.instance===id&&r.count===1)){
    const result=await request('/api/v1/models/unload',{instance_id:id},undefined,30000);
    if(result?.instance_id!==id)throw issue('Flux could not confirm that its temporary model closed. Refresh setup.');
  }
}

let busy=false;
export async function localTurn({model,system,prompt,expectedSize,expectedDescriptor,signal,guard,onModel,onDelta}){
  if(busy)throw Object.assign(new Error('Another local step is running.'),{busy:true});
  busy=true;
  let owned=null;
  try{
    const current=async()=>{
      const row=await localStatus(model,signal);
      if(row.size!==expectedSize||!expectedDescriptor||row.descriptor!==expectedDescriptor)throw issue(changed);
      signal.throwIfAborted();
      guard();
      return row;
    };
    let row=await current();
    if(!row.instance){
      owned='flux-'+randomUUID();
      await load(model,owned,signal);
      row=await current();
      if(row.instance!==owned)throw issue(changed);
    }
    const instance=row.instance;
    if(Buffer.byteLength(system)+Buffer.byteLength(prompt)+2560>row.context)
      throw issue('This request may exceed the loaded model’s context. Shorten the task or turn history off.');
    onModel(model);
    guard();
    const response=await request('/v1/chat/completions',{model:instance,stream:false,max_tokens:2048,
      messages:[{role:'system',content:system},{role:'user',content:prompt}]},signal,240000);
    const choice=response?.choices?.[0];
    const after=await current();
    if(![instance,model].includes(response?.model)||after.instance!==instance)throw issue(changed);
    if(choice?.finish_reason!=='stop'||choice.message?.tool_calls?.length||
       typeof choice.message?.content!=='string'||!choice.message.content.trim()||choice.message.content.length>40000)
      throw issue('The reply was incomplete. Try a shorter request. Nothing was saved as a finished answer.');
    const text=choice.message.content;
    // Publish only after cleanup and a final permission check. Stop or a
    // changed project while waiting must also withhold the late answer.
    if(owned){
      const releasing=owned;owned=null;
      await release(model,releasing);
    }
    signal.throwIfAborted();
    guard();
    onDelta(text);
    return {model,text,localMemory:{before:row.reading,after:after.reading}};
  }finally{
    try{if(owned)await release(model,owned)}finally{busy=false}
  }
}
