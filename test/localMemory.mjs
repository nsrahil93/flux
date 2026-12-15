import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {summarizeLoaded,memoryRecord,memoryReading} from '../server/localMemory.js';
import {currentMemory,localMemoryDetails} from '../web/localMemory.js';
import {loadedMemory,localTurn} from '../server/ollamaRoom.js';

const model='sample:1b',digest='c6'.repeat(32);
const first={name:model,model,digest,size:1350000000,size_vram:700000000};
const second={name:'other/private:2b',size:2600000000,private:'not for display'};
const snapshot={count:2,bytes:3950000000};
const blank={count:0,bytes:0};
const request={model,system:'A short example',prompt:'A sample task',expectedDigest:digest,expectedSize:1200000000,measureMemory:true};
const fake=mock.method(globalThis,'fetch',()=>assert.fail('Unexpected request'));
function simulate({before={models:[second]},after={models:[first,second]},onRead,tag=digest}={}){
  let reads=0;
  const calls=[];
  fake.mock.mockImplementation(async(url,opts)=>{
    const path=url.split('/').at(-1),body=opts.body?JSON.parse(opts.body):null;
    assert.equal(url,'http://127.0.0.1:11434/api/'+path);
    assert.equal(opts.redirect,'error');assert.equal(opts.credentials,'omit');
    calls.push({path,body});
    if(path==='ps'){
      assert.equal(opts.method,'GET');assert.equal(body,null);
      if(onRead)await onRead(reads,opts);
      const val=reads++?after:before;
      if(val instanceof Error)throw val;
      return Response.json(val);
    }
    if(path==='tags')return Response.json({models:[{name:model,model,size:request.expectedSize,digest:tag}]});
    if(path==='show')return Response.json({capabilities:['completion'],details:{format:'gguf'},model_info:{stub:true}});
    if(path==='chat')return Response.json({model,message:{role:'assistant',content:'Sample reply'},done:true});
    throw Error('Unexpected model route');
  });
  return calls;
}
test('Resident totals use sizes once without model names, identifiers or adding GPU memory',()=>{
 assert.deepEqual(summarizeLoaded({models:[first,second]}),snapshot);
 assert.deepEqual(summarizeLoaded({models:[]}),blank);
 assert.deepEqual(memoryRecord({before:{...blank,secret:'x'},after:{...snapshot,other:'x'},private:'x'}),{before:blank,after:snapshot});
 assert.deepEqual(memoryRecord({before:{count:1,bytes:0},after:undefined}),{before:null,after:null});
});
test('Missing, ambiguous and impossible readings never become zero',()=>{
 for(const item of [null,[],{},{models:false},{error:'unavailable',models:[]},{models:[first,first]},
   ...[null,{}, {...first,name:'other'},{...first,size:NaN},{...first,size:-5},{...first,size:0},{...first,size:1.4}].map(row=>({models:[row]})),
   {models:[first,{name:'big',size:Number.MAX_SAFE_INTEGER}]},
   {models:Array.from({length:129},(_,i)=>({name:String(i),size:1}))}])
   assert.equal(summarizeLoaded(item),null);
 for(const row of [{bytes:7,count:0},{count:5,bytes:0},{bytes:4,count:-1},{bytes:4,count:200},{count:3,bytes:Infinity},null])
   assert.equal(memoryReading(row),null);
});
test('Memory details are totals for all loaded models with explicit missing readings',()=>{
 const html=localMemoryDetails({before:blank,after:{...snapshot,model:'<script>leak</script>'}});
 assert.match(html,/0 B · 0 models/);assert.match(html,/4.0 GB · 2 models/);
 assert.match(html,/Peak use/);assert.doesNotMatch(html,/leak|script|other\/private/);
 const missing=localMemoryDetails({before:null,after:{count:1,bytes:0}});
 assert.match(missing,/No final reading/);assert.equal(missing.match(/Unavailable/g).length,2);
 assert.equal(localMemoryDetails(undefined),'');
 assert.match(currentMemory(null),/couldn’t read/);
 assert.match(currentMemory({count:1,bytes:2000000}),/1 model in memory .2.0 MB/);
});
test('Only the requested check reads running totals, without a prompt or model activation',async()=>{
 const calls=simulate();
 assert.deepEqual(await loadedMemory(),{count:1,bytes:second.size});
 assert.deepEqual(calls,[{path:'ps',body:null}]);
 const untracked=simulate();
 const reply=await localTurn({...request,measureMemory:false});
 assert.equal(reply.localMemory,undefined);
 assert.deepEqual(untracked.map(r=>r.path),['tags','show','chat','tags','show']);
});
test('Local turn snapshots bracket one prompt and stay separate from its body',async()=>{
 const calls=simulate();
 const reply=await localTurn(request);
 assert.deepEqual(calls.map(c=>c.path),['ps','tags','show','chat','ps','tags','show']);
 assert.deepEqual(reply,{model,text:'Sample reply',localMemory:{before:{count:1,bytes:second.size},after:snapshot}});
 assert.doesNotMatch(JSON.stringify([calls,reply]),/other\/private|not for display|size_vram/);
 assert.deepEqual(Object.keys(calls[3].body).sort(),['messages','model','stream','think']);
});
test('Unavailable readings do not invalidate a reply, hide a model change, retry or call a subscription',async()=>{
 let calls=simulate({before:new Error('private runtime'),after:{models:[{}]}});
 const reply=await localTurn(request);
 assert.equal(reply.text,'Sample reply');
 assert.deepEqual(reply.localMemory,{before:null,after:null});
 assert.equal(calls.filter(v=>v.path==='chat').length,1);
 calls=simulate({tag:'ab'.repeat(32)});
 await assert.rejects(localTurn(request),/model file changed/);
 assert.deepEqual(calls.map(c=>c.path),['ps','tags','show']);
});
test('Stop during either snapshot wins over the model and releases the queue',async()=>{
 for(const stopAt of [0,1]){
   const controller=new AbortController();
   const calls=simulate({onRead:i=>{if(i===stopAt)controller.abort()}});
   await assert.rejects(localTurn({...request,signal:controller.signal}),/stopped/i);
   assert.equal(calls.filter(c=>c.path==='chat').length,stopAt);
 }
 simulate();assert.equal((await localTurn(request)).text,'Sample reply');
});

test('A slow optional reading times out quickly without losing the real reply or retrying',async()=>{
 const waited=[];
 const calls=simulate({onRead:async(_,opts)=>{
   const start=performance.now();
   await new Promise((_,reject)=>{
     const timer=setTimeout(()=>reject(Error('Missed deadline')),3000);
     opts.signal.addEventListener('abort',()=>{
       waited.push(performance.now()-start);clearTimeout(timer);reject(Error('No measurement'));
     },{once:true});
   });
 }});
 const reply=await localTurn(request);
 assert.equal(reply.text,'Sample reply');
 assert.deepEqual(reply.localMemory,{before:null,after:null});
 assert.equal(waited.length,2);assert.ok(waited.every(t=>t>=100&&t<1000));
 assert.deepEqual(calls.map(c=>c.path),['ps','tags','show','chat','ps','tags','show']);
});
test('Hardware capacity and runtime totals use the same decimal GB in the guide',async()=>{
 const {capacityLabel}=await import('../web/localMemory.js');
 assert.equal(capacityLabel(1),'1 GB');
 assert.equal(capacityLabel(8),'8.5 GB');
 assert.equal(capacityLabel(16),'17.1 GB');
 assert.equal(capacityLabel(10e9/2**30),'10 GB');
 for(const v of [null,undefined,NaN,Infinity,-1,'8'])assert.equal(capacityLabel(v),'Unknown');
 for(let i=0;i<500;i++){
   const input=i/10;
   assert.ok(parseFloat(capacityLabel(input))*1e9<=input*2**30+1);
 }
});
test('A drive with shared or reserved space limits the download estimate, even if size minus used looks high',async()=>{
 const {driveCapacity}=await import('../server/system.js');
 const {assessGuide}=await import('../server/guide.js');
 const n=2**30,base={size:250*n,used:50*n,available:4*n};
 assert.deepEqual(driveCapacity(base),{sizeGB:250,freeGB:4});
 assert.equal(driveCapacity({...base,available:240*n}).freeGB,200);
 assert.equal(driveCapacity({...base,available:11*n-100}).freeGB,10.9);
 const candidate=disk=>({availableGB:15,specs:{kind:'unified',ramGB:24,budgetGB:14,disk}});
 assert.equal(assessGuide(candidate(driveCapacity(base))).suggestions.projects.reason,'storage');
 for(const available of [null,NaN,undefined,-2,260*n]){
   const disk=driveCapacity({...base,available});
   assert.equal(disk,null);
   assert.equal(assessGuide(candidate(disk)).suggestions.projects.reason,'storage-unknown');
   assert.equal(assessGuide(candidate(disk),['qwen3:8b']).suggestions.projects.installed,true);
 }
 assert.equal(driveCapacity(undefined),null);
 assert.equal(driveCapacity({size:0}),null);
});
