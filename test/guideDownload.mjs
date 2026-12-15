// Fictional devices, in-memory approvals and fake responses only. There is no
// access to a running Ollama, file, command, network, subscription or prompt.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mountGuide} from '../server/guide.js';
import {watchTransfer,watchSpace,downloadable,readTransfer,requireUnused} from '../server/modelDownload.js';
import {downloadLocalModel,localTurn} from '../server/ollamaRoom.js';
import {requestDownload,progressLabel} from '../web/download.js';

const tag='qwen3:8b',sizeGB=5.2,digest='bf'.repeat(32),size=5_213_000_000;
const installed={name:tag,size,digest};
const spec=()=>({availableGB:14,specs:{kind:'unified',budgetGB:16,ramGB:24,os:{platform:'darwin'},disk:{freeGB:90}}});
const scan={consent:'check-this-computer'};
const prepare=({offer,tag})=>({consent:'review-one-model',offer,tag});
const approve=({ticket,tag,sizeGB})=>({consent:'download-one-model',ticket,tag,sizeGB,confirm:true});
const never=()=>assert.fail('A provider or external request was attempted.');
const webRequest=mock.method(globalThis,'fetch',never);
const fixture=(patch={})=>{
  const actions={},locals={},calls=[];
  const state={time:0,models:[],machine:spec(),prefs:{localEnabled:true,dynamic:true,dynamicScope:'local',internet:'approved'}};
  const download=async request=>{
    calls.push(request);
    await request.recheck();
    if(state.hook)return state.hook(request);
    request.update({phase:'part',total:size,bytes:1234567});
    request.update({phase:'checking'});
    return {...installed};
  };
  mountGuide({locals,post:(route,fn)=>actions[route.split('/').at(-1)]=fn},f=>f,{
    prefs:async()=>state.prefs,hardware:async()=>state.machine,turn:never,
    list:async()=>{if(state.noRuntime)throw Error('private runtime error');await state.onList?.();return state.models;},
    now:()=>state.time,download,...patch});
  async function post(route,body,extra={}){
    const headers={'X-Flux':'workspace',origin:'http://localhost:4893',host:'localhost:4893',...extra};
    const request={is:v=>v==='application/json',get:n=>headers[n],body};
    const events=[];
    const res=Object.assign(new EventEmitter(),{
      json:o=>{res.response=o;},writeHead:(n,opts)=>{assert.equal(n,200);assert.match(opts['Content-Type'],/^application\/x-ndjson/);},
      write:x=>events.push(JSON.parse(x)),end:x=>{if(x)res.write(x);res.writableEnded=true;}
    });
    state.last=res;
    await actions[route](request,res);
    return res.response??events;
  }
  const offer=async()=>prepare((await post('scan',scan)).downloads.find(v=>v.tag===tag));
  const review=async()=>post('review-download',await offer());
  return {post,state,calls,offer,review,invalidate:locals.invalidateGuide};
};
test('The guide requires a scan, a separate review, and a single exact download approval',async()=>{
 const {post,offer,calls}=fixture();
 const first=await offer();
 await assert.rejects(post('download',approve({...first,ticket:first.offer,sizeGB})),{status:403});
 const plan=await post('review-download',first);
 assert.equal(plan.tag,tag);assert.equal(plan.sizeGB,sizeGB);assert.equal(plan.driveGB,90);
 assert.notEqual(plan.ticket,first.offer);assert.equal(calls.length,0);
 const start=approve(plan);
 for(const extra of [{tag:'other'},{sizeGB:0},{confirm:false},{confirm:1},{ticket:'old'},{url:'x'},{prompt:'private'}, {path:'/temp'}, {body:{}}])
   await assert.rejects(post('download',{...start,...extra}),{status:403});
 await assert.rejects(post('download',start,{origin:'http://elsewhere'}),{status:403});
 await assert.rejects(post('download',start,{'X-Flux':'no'}),{status:403});
 assert.equal(calls.length,0);
 const outcome=await post('download',start);
 assert.deepEqual(outcome.map(x=>x.phase),['starting','part','checking','installed']);
 assert.deepEqual(outcome.at(-1),{phase:'installed',model:tag,tag,bytes:size,fits:true});
 assert.equal(JSON.stringify(outcome).includes(digest),false);
 await assert.rejects(post('download',start),{status:403});
 assert.equal(calls.length,1);
});
test('Offline, missing Ollama, unclear internet permission and practice cannot offer a transfer',async()=>{
 for(const internet of ['offline',null,'unknown',undefined]){
   const x=fixture();x.state.prefs.internet=internet;
   assert.equal((await x.post('scan',scan)).downloads,undefined);
 }
 const x=fixture();x.state.noRuntime=true;
 assert.equal((await x.post('scan',scan)).downloads,undefined);
 const y=fixture({download:null,dummyTest:true});
 assert.equal((await y.post('scan',scan)).downloads,undefined);
});
test('A later review invalidates an earlier ticket even for the same choice',async()=>{
 const {post,calls,offer}=fixture(),choice=await offer();
 const old=await post('review-download',choice),latest=await post('review-download',choice);
 await assert.rejects(post('download',approve(old)),{status:403});
 await post('download',approve(latest));
 assert.equal(calls.length,1);
});
test('Approval stops on expiry, stale access, lost space, less memory, lost runtime or an existing file',async()=>{
 for(const change of [
   x=>x.time+=180000,x=>x.prefs.localEnabled=false,x=>x.prefs.dynamic=false,x=>x.prefs.dynamicScope='mixed',
   x=>x.prefs.internet='offline',x=>x.prefs.internet='trusted',x=>x.machine.availableGB=1,
   x=>x.machine.specs.disk.freeGB=7,x=>x.machine.specs.disk.freeGB=null,
   x=>x.models.push(installed),x=>x.noRuntime=true
 ]){
   const x=fixture(),body=approve(await x.review());change(x.state);
   await assert.rejects(x.post('download',body),{status:409});assert.equal(x.calls.length,0);
   await assert.rejects(x.post('download',body));assert.equal(x.calls.length,0);
 }
});
test('Switching access off and back on revokes old reviews and work already in preflight',async()=>{
 const x=fixture();
 const old=approve(await x.review());x.invalidate();
 await assert.rejects(x.post('download',old),{status:403});
 const fresh=approve(await x.review());
 x.state.onList=()=>x.invalidate();
 await assert.rejects(x.post('download',fresh),{status:409});
 assert.equal(x.calls.length,0);
});
test('Downloads cannot be replayed or raced across multiple tabs',async()=>{
 const x=fixture(),body=approve(await x.review());
 const [a,b]=await Promise.allSettled([x.post('download',body),x.post('download',body)]);
 assert.deepEqual([a.status,b.status].sort(),['fulfilled','rejected']);assert.equal(x.calls.length,1);
});
test('The active connection and settings both interrupt a transfer before success is displayed',async()=>{
 for(const op of ['close','access']){
  const x=fixture(),body=approve(await x.review());
  x.state.hook=request=>{
   if(op==='close')x.state.last.emit('close');else x.invalidate();
   assert.equal(request.signal.aborted,true);return {...installed};
  };
  const rows=await x.post('download',body);assert.equal(rows.at(-1).phase,'stopped');
  assert.equal(rows.at(-1).reason,'interrupted');assert.equal(rows.some(x=>x.phase==='installed'),false);
 }
});
test('Positive identification and available memory are separate checks after download',async()=>{
 for(const invalid of [null,{}, {...installed,name:'other'},{...installed,digest:undefined},{...installed,size:0}]){
  const x=fixture(),body=approve(await x.review());x.state.hook=()=>invalid;
  const result=await x.post('download',body);
  assert.equal(result.at(-1).phase,'stopped');
 }
 const x=fixture(),body=approve(await x.review());
 x.state.hook=()=>{x.state.machine.availableGB=1;return {...installed}};
 assert.equal((await x.post('download',body)).at(-1).fits,false);
});
test('A runtime error cannot leak a private path into the guide or enable a retry',async()=>{
 const x=fixture(),body=approve(await x.review());x.state.hook=()=>{throw Error('/private/local/runtime/details')};
 const result=await x.post('download',body);
 assert.equal(JSON.stringify(result).includes('/private'),false);
 assert.deepEqual(result.at(-1),{phase:'stopped',reason:'incomplete'});
 await assert.rejects(x.post('download',body));
});

test('Only fixed model names can be offered. Existing aliases and unverifiable inventories stop the transfer',()=>{
 for(const [tag,size] of [['qwen3:8b',5.2],['qwen3:4b',2.5],['qwen3:1.7b',1.4],['llama3.2:1b',1.3],
   ['qwen2.5-coder:7b',4.7],['llama3.2:3b',2],['gemma3:4b',3.4],['phi4-mini',2.5]])
   assert.equal(downloadable(tag,size),true);
 for(const n of [null,'qwen3:8b:latest','qwen3:8b ','myhost/x:8b','qwen3:8b\n','models:cloud','constructor','__proto__',{}])
   assert.equal(downloadable(n,5.2),false);
 assert.equal(downloadable(tag,5.21),false);
 for(const r of [null,{},[{}],[{name:tag}],[{model:tag}],[{model:tag,name:'other'}],[{name:'QWEN3:8B'}],
   [{name:'registry.ollama.ai/library/qwen3:8b'}],[{name:'library/qwen3:8b',remote_host:'other'}]])
   assert.throws(()=>requireUnused(tag,r));
 assert.throws(()=>requireUnused('phi4-mini',[{name:'phi4-mini:latest'}]));
 requireUnused(tag,[{name:'qwen3:4b'}]);
});
const okSignal=()=>new AbortController().signal;
const encoded=rows=>rows.map(x=>JSON.stringify(x)).join('\n');
const messages=[{status:'pulling manifest'},{status:'pulling some internal identifier',total:4500000,completed:2000000,digest:'not visible'},
 {status:'verifying sha256 digest'},{status:'success'}];
test('Progress stays scoped to one part and private runtime text is never displayed',async()=>{
 const chunks=[...encoded(messages)],out=[];
 await readTransfer(chunks,okSignal(),e=>out.push(e));
 assert.deepEqual(out,[{phase:'contacting'},{phase:'part',total:4500000,bytes:2000000},{phase:'verifying'}]);
 assert.equal(progressLabel(out[1]),'Current part · 2.0 MB of 4.5 MB');
 assert.equal(JSON.stringify(out).includes('internal'),false);
});
test('Failure, missing or repeated success, trailing data and broken progress cannot become success',async()=>{
 for(const stream of ['',encoded(messages.slice(0,3)),'bad',encoded([{status:'success',error:'error'}]),
  encoded([{status:'pulling',total:2,completed:4},messages.at(-1)]),encoded([{status:'pulling',total:-3,completed:0},messages.at(-1)]),
  encoded([...messages,{status:'success'}]),encoded([...messages,{error:'transient'}]),' '.repeat(33000)])
  await assert.rejects(readTransfer([stream],okSignal(),neverIfUnexpected));
 function neverIfUnexpected(){}
 const x=new AbortController();x.abort();
 await assert.rejects(readTransfer([encoded(messages)],x.signal,never));
});
const pretend=({prior=[],after=[installed],show={},events=messages,onRequest}={})=>{
 const calls=[];let transferred=false;
 webRequest.mock.mockImplementation(async(url,opts)=>{
  const path=url.split('/').at(-1);
  assert.equal(url,'http://127.0.0.1:11434/api/'+path);
  assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
  const body=opts.body?JSON.parse(opts.body):null;calls.push({path,body});
  if(onRequest)await onRequest(path,opts);
  if(path==='tags')return Response.json({models:transferred?after:prior});
  if(path==='pull'){transferred=true;return new Response(encoded(events))}
  if(path==='show')return Response.json({details:{format:'gguf'},capabilities:['completion'],model_info:{fixture:true},...show});
  never();
 });
 return calls;
};
const runTransfer=(options={})=>downloadLocalModel({tag,sizeGB,signal:okSignal(),recheck:async()=>{},update:()=>{},...options});
test('The download uses only local tags, one exact pull and metadata verification without a model prompt',async()=>{
 const calls=pretend();
 const actual=await runTransfer();
 assert.deepEqual(actual,installed);
 assert.deepEqual(calls,[{path:'tags',body:null},{path:'pull',body:{model:tag,stream:true,insecure:false}},{path:'tags',body:null},{path:'show',body:{model:tag}},{path:'tags',body:null}]);
 const alias={name:'phi4-mini:latest',size:2400000000,digest};
 const second=pretend({after:[alias]});
 assert.deepEqual(await runTransfer({tag:'phi4-mini',sizeGB:2.5}),alias);
 assert.equal(second.at(-2).body.model,alias.name);assert.equal(second.at(-1).path,'tags');
});
test('A conflicting installation, withdrawn permission or unknown selection never starts a pull',async()=>{
 for(const prior of [[{name:tag,remote:true}],[{model:tag}],[{name:'library/qwen3:8b'}],[{}]]){
  const calls=pretend({prior});await assert.rejects(runTransfer());
  assert.deepEqual(calls.map(c=>c.path),['tags']);
 }
 const calls=pretend();
 await assert.rejects(runTransfer({tag:'not-listed'}));assert.equal(calls.length,0);
 await assert.rejects(runTransfer({recheck:()=>{throw Error('revoked')}}));
 assert.deepEqual(calls,[],'revocation should stop before even checking the tag');
 await assert.rejects(runTransfer({validateTime:()=>{throw Error('expired')}}));
 assert.deepEqual(calls.map(c=>c.path),['tags']);
});
test('Ollama success is insufficient without an identifiable local chat model',async()=>{
 for(const entry of [{after:[]},{after:[installed,installed]},{after:[{...installed,digest:undefined}]},
  {after:[{...installed,size:0}]},{show:{capabilities:['embedding']}},{show:{remote_host:'other'}},
  {show:{digest:'aa'.repeat(32)}},{events:[{status:'incomplete'}]}]){
   const calls=pretend(entry);
   await assert.rejects(runTransfer());
   assert.equal(calls.filter(c=>c.path==='pull').length,1);
   assert.ok(!calls.find(c=>c.path==='chat'));
 }
});
test('Cancellation during a pull suppresses verification. Local chat and concurrent pulls cannot overlap',async()=>{
 const controller=new AbortController();
 const calls=pretend({onRequest:async(path,options)=>{
  if(path!=='pull')return;
  await assert.rejects(runTransfer(),/active local work/);
  await assert.rejects(localTurn({}),/Wait for the local model/);
  controller.abort();
  assert.equal(options.signal.aborted,true);
 }});
 await assert.rejects(runTransfer({signal:controller.signal}));
 assert.deepEqual(calls.map(r=>r.path),['tags','pull']);
});
test('The client sends only the exact confirmation and waits for the last verified event',async()=>{
 const choice={tag,ticket:'fresh',sizeGB,extra:'private'};
 const rows=[{phase:'starting'},{phase:'part',bytes:3,total:5},{phase:'checking'},
   {phase:'installed',model:tag,tag,bytes:size,fits:true}];
 const response=events=>new Response(encoded(events),{headers:{'Content-Type':'application/x-ndjson'}});
 const out=[];let starts=0;
 webRequest.mock.mockImplementation(async(url,opts)=>{
   starts++;assert.equal(url,'/api/room/guide/download');assert.equal(opts.credentials,'omit');
   assert.equal(opts.redirect,'error');assert.deepEqual(JSON.parse(opts.body),approve(choice));
   return response(rows);
 });
 assert.deepEqual(await requestDownload(choice,okSignal(),e=>out.push(e)),{model:tag,bytes:size,fits:true});
 assert.deepEqual(out,rows.slice(0,-1));assert.equal(starts,1);
 for(const events of [rows.slice(0,2),[{phase:'stopped',reason:'exists'}],[{...rows.at(-1),model:'different'}],
   [...rows,{phase:'starting'}],[{phase:'part',bytes:20,total:1}],[]]){
  webRequest.mock.mockImplementation(async()=>response(events));
  await assert.rejects(requestDownload(choice,okSignal(),()=>{}));
 }
});

test('An install disappearing or changing between capability and inventory checks never passes',async()=>{
 for(const change of [[],[{...installed,size:size+1}],[{...installed,digest:'ba'.repeat(32)}],[{...installed,digest:undefined}],[installed,installed]]){
   const after=[{...installed}];
   const calls=pretend({after,onRequest:path=>{if(path==='show')after.splice(0,after.length,...change)}});
   await assert.rejects(runTransfer());
   assert.deepEqual(calls.map(x=>x.path),['tags','pull','tags','show','tags']);
 }
});
test('A digest from model details alone must still match on a second read',async()=>{
 const show={digest};
 const first=pretend({after:[{...installed,digest:undefined}],show});
 assert.deepEqual(await runTransfer(),installed);
 assert.equal(first.filter(x=>x.path==='show').length,2);
 let checked=false;
 pretend({after:[{...installed,digest:undefined}],show,onRequest:path=>{
   if(path==='show'){if(checked)show.digest='ca'.repeat(32);checked=true}
 }});
 await assert.rejects(runTransfer());
});
test('Slow downloads stay open with progress and close after ten silent minutes or cancellation',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const a=new AbortController(),limit=watchTransfer(a.signal);
 for(let step=0;step<15;step++){
   t.mock.timers.tick(9*60*1000);assert.ok(!limit.signal.aborted);
   limit.progress();
 }
 t.mock.timers.tick(10*60*1000-1);assert.equal(limit.stalled(),false);
 t.mock.timers.tick(1);assert.ok(limit.stalled()&&limit.signal.aborted);
 const cancelled=watchTransfer(a.signal);
 a.abort();assert.equal(cancelled.signal.aborted,true);
 t.mock.timers.tick(15*60*1000);assert.equal(cancelled.stalled(),false);
 const closed=watchTransfer(new AbortController().signal);closed.close();
 closed.progress();t.mock.timers.tick(15*60*1000);
 assert.equal(closed.signal.aborted,false);
});
test('The guide offers a separate reading on request and saves only the before and after totals for the sample',async()=>{
 let checks=0,samples=0;
 const x=fixture({
   memory:async()=>{checks++;return {count:0,bytes:0,private:'example'}},
   turn:async req=>{assert.equal(req.measureMemory,true);samples++;return {model:tag,text:'READY',
     localMemory:{before:{count:0,bytes:0},after:{count:1,bytes:1234000000,secret:'data'},other:true}}}
 });
 assert.equal(checks,0);
 x.state.models=[installed];
 const report=await x.post('scan',scan);
 assert.equal(checks,1);assert.equal(samples,0);
 assert.deepEqual(report.system.loaded,{count:0,bytes:0});
 const result=await x.post('test',{consent:'run-one-sample',ticket:report.ticket,model:tag});
 assert.equal(samples,1);
 assert.deepEqual(result.localMemory,{before:{count:0,bytes:0},after:{count:1,bytes:1234000000}});
 x.state.prefs.localEnabled=false;
 await assert.rejects(x.post('scan',scan));
 assert.equal(checks,1);
});

test('Free space is checked while waiting even without progress, including failed and slow reads',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const advance=async ms=>{t.mock.timers.tick(ms);await new Promise(done=>setImmediate(done))};
 for(const [value,reason] of [[4.9,'storage'],[null,'storage-unknown'],[NaN,'storage-unknown'],['error','storage-unknown']]){
  let calls=0;
  const watch=watchSpace(okSignal(),async()=>{calls++;if(calls===1)return 5;if(value==='error')throw Error('private disk label');return value});
  await advance(5000);assert.equal(calls,1);assert.equal(watch.signal.aborted,false);
  await advance(5000);assert.equal(calls,2);assert.equal(watch.signal.aborted,true);
  assert.equal(watch.reason(),reason);await advance(20000);assert.equal(calls,2);
 }
 let finish;
 const slow=watchSpace(okSignal(),()=>new Promise(resolve=>{finish=resolve}));
 await advance(5000);assert.equal(slow.signal.aborted,false);await advance(5000);
 assert.equal(slow.signal.aborted,true);assert.equal(slow.reason(),'storage-unknown');
 finish(500);await advance(5001);assert.equal(slow.reason(),'storage-unknown');
 const cancel=new AbortController();let unexpected=0;
 const off=watchSpace(cancel.signal,()=>{unexpected++;return 10});
 cancel.abort();await advance(30000);assert.ok(off.signal.aborted);assert.equal(off.reason(),null);
 const done=watchSpace(okSignal(),()=>{unexpected++;return null});
 done.close();await advance(30000);assert.equal(unexpected,0);
});
test('An installed response cannot claim success if the final drive check fails',async()=>{
 for(const [freeGB,reason] of [[3,'installed-low'],[undefined,'installed-unknown']]){
  const x=fixture(),approval=approve(await x.review());
  x.state.hook=()=>{x.state.machine.specs.disk.freeGB=freeGB;return installed};
  const result=await x.post('download',approval);
  assert.deepEqual(result.at(-1),{phase:'stopped',reason});
  assert.ok(!result.some(r=>r.phase==='installed'));
  await assert.rejects(x.post('download',approval),{status:403});
 }
});
test('A tag created by another process during the permission check is left alone',async()=>{
 const prior=[],calls=pretend({prior});
 await assert.rejects(runTransfer({recheck:async()=>{prior.push(installed)}}),e=>e.alreadyPresent===true);
 assert.deepEqual(calls.map(c=>c.path),['tags']);
});

test('Final storage warnings distinguish an installed model from a transfer that stopped early',async()=>{
 const choice={tag,ticket:'fresh',sizeGB};
 for(const reason of ['storage','storage-unknown','installed-low','installed-unknown']){
   webRequest.mock.mockImplementation(async()=>new Response(encoded([{phase:'starting'},{phase:'stopped',reason}]),{headers:{'Content-Type':'application/x-ndjson'}}));
   await assert.rejects(requestDownload(choice,okSignal(),()=>{}),error=>{
     assert.equal(error.downloadReason,reason);
     assert.equal(error.message.includes('Ollama installed the model'),reason.startsWith('installed'));
     assert.equal(error.message.includes('stopped'),!reason.startsWith('installed'));
     return true;
   });
 }
});

test('A scan during a transfer offers neither another download nor a stale test',async()=>{
  const x=fixture();
  const start=approve(await x.review());
  let mid;
  x.state.hook=async()=>{
    mid=await x.post('scan',scan);
    return {...installed};
  };
  await x.post('download',start);
  assert.equal(mid.downloadBlocked,true);
  assert.equal(mid.downloads,undefined);
  assert.equal(mid.ticket,null);
  assert.equal(x.calls.length,1);
  await assert.rejects(x.post('download',start),{status:403});
  const fresh=await x.post('scan',scan);
  assert.ok(fresh.downloads.length>0&&!fresh.downloadBlocked);
});
test('A slow inventory read that spans a transfer cannot offer another download',async()=>{
  const x=fixture();
  const start=approve(await x.review());
  let arrived,resume;
  const entered=new Promise(r=>arrived=r),held=new Promise(r=>resume=r);
  x.state.onList=async()=>{x.state.onList=null;arrived();await held};
  const partial=x.post('scan',scan);
  await entered;
  try{
    assert.equal((await x.post('download',start)).at(-1).phase,'installed');
  }finally{resume()}
  const mid=await partial;
  assert.equal(mid.downloadBlocked,true);
  assert.equal(mid.downloads,undefined);
  assert.equal(mid.ticket,null);
  assert.equal(x.calls.length,1);
  const now=await x.post('scan',scan);
  assert.ok(!now.downloadBlocked&&now.downloads.length>0);
});
test('A name collision does not claim that nothing was downloaded on another attempt',async()=>{
  const choice={tag,ticket:'fresh',sizeGB};
  webRequest.mock.mockImplementation(async()=>new Response(encoded([{phase:'starting'},{phase:'stopped',reason:'exists'}]),{headers:{'Content-Type':'application/x-ndjson'}}));
  try{
    await assert.rejects(requestDownload(choice,okSignal(),()=>{}),error=>{
      assert.equal(error.downloadReason,'exists');
      assert.match(error.message,/name/i);
      assert.doesNotMatch(error.message,/nothing was downloaded/i);
      assert.match(error.message,/no replacement/i);
      return true;
    });
  }finally{webRequest.mock.mockImplementation(never)}
});
