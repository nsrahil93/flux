// Offline HTTP integration. Only a private test database and synthetic providers are used.
// Approval, routing, persisted turns and private-copy checks use the real application code.
import assert from 'node:assert/strict';
import {test,after,beforeEach} from 'node:test';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import express from 'express';

const home=mkdtempSync(join(tmpdir(),'flux-continue-test-'));
process.env.HARNESS_DATA_DIR=home;
process.env.HARNESS_ENABLE_MODELS='0';
const network=globalThis.fetch,violations=[];
const forbid=what=>()=>{violations.push(what);throw Error('Unexpected '+what)};
globalThis.fetch=forbid('external fetch');
for(const method of ['spawn','spawnSync','exec','execSync','fork','execFile','execFileSync'])child[method]=forbid(method);
syncBuiltinESMExports();
const {mountRoom,stopWorkspaceRuns}=await import('../server/room.js');
const {mountWorkbench}=await import('../server/workbench.js');
const {db}=await import('../server/db.js');

const probes=[],calls=[],assignments={orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'codex'};
const partial='INCOMPLETE_PUBLIC_FRAGMENT';
const installed='fixture:1b';
let models,reply,check,caps;
function fake(provider){
  return {
    async ready(_cwd,_signal,model){
      probes.push(provider);
      if(check)await check(provider);
      return {ready:provider!=='local'||models.includes(model),model:model||'mock-'+provider,...caps?.[provider]};
    },
    async run({system,prompt,signal,model,onModel,onDelta,effort,expectedModel,expectedSize,expectedDigest,speed,fast,reviewedCredits}){
      const role=system.match(/^You are the (\w+) /)?.[1];
      const call={role,provider,model,effort,expectedModel,expectedSize,expectedDigest,speed,fast,reviewedCredits,...JSON.parse(prompt)};
      calls.push(call);
      const label=model||caps?.[provider]?.model||'mock-'+provider;
      onModel(label);
      onDelta(partial);
      const text=await reply(call,signal,calls.length);
      if(signal.aborted)throw Error('stopped');
      return {text,model:caps?.[provider]?.returned||label};
    }
  };
}
const providers={codex:fake('codex'),claude:fake('claude'),local:{...fake('local'),
  async list(){probes.push('list');return models.slice()}}};
const app=express();
app.use(express.json());
const wrap=fn=>async(req,res)=>{
  try{await fn(req,res)}catch(e){res.status(e.status||500).json({error:e.message})}
};
mountRoom(app,wrap,providers);
mountWorkbench(app,wrap);
const server=app.listen(0,'127.0.0.1');
if(!server.listening)await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port+'/api/room';
async function api(path,body,expected=200){
  const response=await network(base+path,{method:body===undefined?'GET':'POST',
    body:JSON.stringify(body),headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
  const data=await response.json();
  assert.ok([expected].flat().includes(response.status),path+' returned '+response.status+' '+(data.error||''));
  if(response.status!==200)assert.ok(!data.token);
  return data;
}
const thread=id=>api('/thread/'+id);
const preview=(options={})=>api('/preview',{text:'Draft a launch plan',mode:'pair',dynamic:false,assignments,...options});
const start=(plan,expected,confirm=true)=>api('/start',{includedUsageOnly:true,token:plan.token,confirm},expected);
const resume=({id,run},expected,overrides={})=>api('/continue-preview',{room:id,run,...overrides},expected);
const prefs=(overrides={})=>api('/settings',{dark:false,dynamic:false,dynamicScope:'hosted',assignments,
  localEnabled:false,localModel:'',autonomy:'autonomous',internet:'approved',...overrides});
const state=run=>db.prepare('SELECT status FROM room_runs WHERE id=?').get(run)?.status;
const failTurn=()=>{throw Error('Synthetic interruption')};
const finished=(role,author,text)=>({role,author,text});
async function until(fn,label){
  const end=Date.now()+6500;
  while(Date.now()<end){
    const value=await fn();
    if(value)return value;
    await delay(8);
  }
  throw Error('Timed out waiting for '+label);
}
async function ended({id,run},expected='done'){
  const row=await until(async()=>{
    const r=await thread(id);
    return !r.active&&r;
  },expected+' run');
  assert.equal(state(run),expected);
  return row;
}
async function failPair(options={}){
  reply=({role})=>role==='Builder'?'A complete draft':failTurn();
  const current=await start(await preview(options));
  await ended(current,'failed');
  return current;
}
beforeEach(async()=>{
  models=[installed];caps={};check=null;reply=()=> 'Complete answer';
  probes.length=0;calls.length=0;
  // Turning off local access alone preserves a private route. Explicitly
  // choose the hosted fixture as a separate action before the next case.
  if((await api('')).settings.localEnabled)await prefs();
  await prefs();
});
after(async()=>{
  stopWorkspaceRuns();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  db.close();
  rmSync(home,{recursive:true,force:true});
  assert.deepEqual(violations,[]);
});

test('Stop preserves the builder. Only a new approval runs the auditor, once',async()=>{
  reply=async({role},signal)=>{
    if(role==='Builder')return 'First version';
    await once(signal,'abort',{signal:AbortSignal.timeout(6000)});
    throw Error('Stopped by test');
  };
  const original=await preview();
  const stopped=await start(original);
  await until(()=>calls.length===2,'second speaker');
  await api('/stop',stopped);
  const prior=await ended(stopped,'stopped');
  assert.ok(prior.messages.some(m=>m.state==='stopped'&&m.body===partial));
  probes.length=0;
  const plan=await resume(stopped);
  assert.notEqual(plan.token,original.token);
  assert.equal(plan.resume.from,stopped.run);
  assert.equal(plan.resume.completed,1);
  assert.equal(plan.resume.total,2);
  assert.deepEqual(plan.turns.map(t=>[t.role,t.provider]),[['Auditor','codex']]);
  assert.deepEqual(plan.carried,[finished('Builder','claude','First version')]);
  assert.ok(!JSON.stringify(plan).includes(partial));
  assert.deepEqual([...new Set(probes)],['codex']);
  await start(plan,403,false);
  await start(original,409);
  assert.equal(calls.length,2);
  assert.deepEqual((await thread(stopped.id)).messages,prior.messages);
  reply=()=> 'Checked version';
  const current=await start(await resume(stopped));
  assert.equal(current.id,stopped.id);assert.notEqual(current.run,stopped.run);
  const result=await ended(current);
  assert.equal(result.messages.at(-1).body,'Checked version');
  assert.deepEqual(calls.map(c=>c.role),['Builder','Auditor','Auditor']);
  assert.deepEqual(calls[2].sharedReplies,plan.carried);
  assert.deepEqual(calls[2].priorThread,[]);
  assert.equal(calls[2].brief,original.text);
  assert.ok(!JSON.stringify(calls[2]).includes(partial));
  await start(plan,409);
  await resume(current,409);
  assert.equal(calls.length,3);
});

test('A second interruption preserves each completed role exactly once',async()=>{
  reply=(_call,_signal,index)=>[3,5].includes(index)?failTurn():'Reply '+index;
  const original=await start(await preview({mode:'round'}));
  await ended(original,'failed');
  const first=await resume(original);
  assert.deepEqual(first.turns.map(t=>t.role),['Auditor','Builder']);
  const retry=await start(first);
  await ended(retry,'failed');
  await start(first,409);
  await resume(original,409);
  const next=await resume(retry);
  assert.equal(next.resume.total,4);
  assert.equal(next.resume.completed,3);
  assert.deepEqual(next.carried.map(x=>x.text),['Reply 1','Reply 2','Reply 4']);
  assert.deepEqual(next.turns.map(t=>t.role),['Builder']);
  await ended(await start(next));
  assert.deepEqual(calls.at(-1).sharedReplies,next.carried);
  assert.deepEqual(calls.map(c=>c.role),['Orchestrator','Builder','Auditor','Auditor','Builder','Builder']);
});

test('Parallel retry sees the plan only. The auditor receives both independent replies in roster order',async()=>{
  reply=async({role})=>{
    if(role==='Builder'){
      await until(()=>db.prepare("SELECT 1 FROM room_lines WHERE role='Specialist' AND state='done' AND body='Peer A'").get(),'completed specialist');
      return failTurn();
    }
    return role==='Specialist'?'Peer A':'Original plan';
  };
  const original=await start(await preview({mode:'parallel'}));
  await ended(original,'failed');
  const plan=await resume(original);
  assert.deepEqual(plan.carried.map(x=>x.text),['Original plan','Peer A']);
  assert.deepEqual(plan.turns.map(t=>t.role),['Builder','Auditor']);
  reply=({role})=>role==='Builder'?'Peer B':'Final answer';
  await ended(await start(plan));
  assert.deepEqual(calls[3].sharedReplies.map(x=>x.text),['Original plan']);
  assert.deepEqual(calls[4].sharedReplies.map(x=>x.text),['Original plan','Peer B','Peer A']);
  assert.equal(calls.filter(c=>c.role==='Specialist').length,1);
});

test('A new message during or after the preview blocks stale approval',async()=>{
  const first=await failPair();
  const plan=await resume(first);
  const gate=Promise.withResolvers();
  check=()=>gate.promise;
  const count=probes.length;
  const slow=resume(first,409);
  try{
    await until(()=>probes.length>count,'provider check');
    await api('/tool',{room:first.id,tool:'status',text:'Show project status'});
  }finally{gate.resolve()}
  await slow;
  await start(plan,409);
  await resume(first,409);
  assert.equal(calls.length,2);
});

test('No continuation without a complete reply, or after approval expiration',async()=>{
  reply=failTurn;
  const run=await start(await preview());
  await ended(run,'failed');
  await resume(run,409);
  const second=await failPair();
  const plan=await resume(second);
  const wall=Date.now;
  try{
    Date.now=()=>wall()+181000;
    await start(plan,409);
  }finally{Date.now=wall}
  await start(plan,409);
  assert.equal(calls.length,3);
});

test('App reopening marks an interrupted turn and preserves only the original opted-in history',async()=>{
  const earlier=await start(await preview({mode:'solo',text:'Earlier approved note'}));
  await ended(earlier);
  const first=await failPair({room:earlier.id,history:true});
  const prior=calls.at(-1).priorThread;
  assert.deepEqual(prior.map(p=>p.text),['Earlier approved note','Complete answer']);
  db.prepare("UPDATE room_runs SET status='running',finished=NULL WHERE id=?").run(first.run);
  db.prepare("UPDATE room_lines SET state='running',finished=NULL WHERE run=? AND provider='codex'").run(first.run);
  mountRoom(express(),wrap,providers);
  assert.equal(state(first.run),'interrupted');
  assert.equal(calls.length,3);
  const plan=await resume(first);
  assert.deepEqual(plan.history,prior);
  assert.deepEqual(plan.carried,[finished('Builder','claude','A complete draft')]);
  reply=()=> 'Reviewed';
  await ended(await start(plan));
  assert.deepEqual(calls.at(-1).priorThread,prior);
  assert.deepEqual(calls.at(-1).sharedReplies,plan.carried);
  assert.equal(calls.length,4);
});

test('Local-only continuation keeps the approved model and refuses an unavailable model without probing online',async()=>{
  const local={dynamic:true,dynamicScope:'local',localEnabled:true,localModel:installed,internet:'offline'};
  await prefs(local);
  const run=await failPair(local);
  models=['fixture:2b'];
  await resume(run,409);
  assert.equal(calls.length,2);
  models=[installed];
  const plan=await resume(run);
  assert.deepEqual(plan.turns.map(t=>[t.provider,t.model]),[['local',installed]]);
  reply=()=> 'Checked locally';
  await ended(await start(plan));
  assert.deepEqual(calls.map(c=>[c.provider,c.model]),Array(3).fill(['local',installed]));
  assert.deepEqual(calls.at(-1).sharedReplies,plan.carried);
  assert.ok(probes.every(p=>p==='local'||p==='list'));
});

test('Privacy changes invalidate the preview and block further online probes',async()=>{
  const run=await failPair();
  const {settingsStamp}=await api('');
  const plan=await resume(run,200,{settingsStamp});
  probes.length=0;
  await prefs({internet:'offline'});
  await start(plan,409);
  await resume(run,409,{settingsStamp});
  await resume(run,409);
  assert.deepEqual(probes,[]);
  assert.equal(calls.length,2);
});

test('A changed history item or earlier carried reply cannot silently enter another attempt',async()=>{
  const older=await start(await preview({mode:'solo',text:'Approved context'}));
  await ended(older);
  const run=await failPair({room:older.id,history:true});
  const alter=db.prepare("UPDATE room_lines SET body=? WHERE run=? AND provider=?");
  alter.run('Changed context',older.run,'you');
  probes.length=0;
  await resume(run,409);
  assert.deepEqual(probes,[]);
  alter.run('Approved context',older.run,'you');
  const plan=await resume(run);
  const repeated=await start(plan);
  await ended(repeated,'failed');
  alter.run('Altered carried draft',run.run,'claude');
  probes.length=0;
  await resume(repeated,409);
  assert.deepEqual(probes,[]);
  assert.equal(calls.length,4);
});

async function interruptedFile(){
  const {project}=await api('/work/sample',{});
  const view=()=>api('/work/view',{project});
  const task=(await view()).tasks[0];
  const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
  reply=({role})=>role==='Builder'?proposed():failTurn();
  const run=await start(await preview({text:task.title,assignment,projectId:project}));
  await ended(run,'failed');
  const read=async()=>JSON.parse((await api('/work/file',{project,path:task.path})).content);
  assert.deepEqual(await read(),{doubleClickMs:0});
  return {project,task,assignment,run,view,read};
}
const proposed=()=>['\x60\x60\x60json','{"doubleClickMs":600}','\x60\x60\x60'].join('\n');
test('An unchanged private assignment can finish with one verified save and no replay',async()=>{
  const {task,assignment,run,view,read}=await interruptedFile();
  const plan=await resume(run);
  assert.equal(plan.assignment.key,assignment.key);
  assert.equal(plan.assignment.version,assignment.version);
  assert.equal(plan.assignment.path,task.path);
  assert.equal(plan.text,calls[0].brief);
  assert.deepEqual(plan.turns.map(t=>t.role),['Auditor']);
  assert.deepEqual(await read(),{doubleClickMs:0});
  reply=proposed;
  const resumed=await start(plan);
  await ended(resumed);
  assert.equal(calls.length,3);
  assert.deepEqual(calls.at(-1).sharedReplies,plan.carried);
  assert.equal(calls.at(-1).brief,plan.text);
  assert.deepEqual(await read(),{doubleClickMs:600});
  const status=await view();
  assert.equal(status.tasks[0].run,resumed.run);
  assert.equal(status.tasks[0].status,'checked');
  assert.ok(status.tasks[0].checks.length>0&&status.tasks[0].checks.every(c=>c.ok));
  assert.equal(status.receipts.filter(r=>r.action==='apply').length,1);
  await start(plan,409);
  assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,1);
});

test('Changing a private task between preview and approval prevents dispatch and saving',async()=>{
  const {project,task,assignment,run,view,read}=await interruptedFile();
  const plan=await resume(run);
  const revised=await api('/work/task',{project,...assignment,expectedAttempt:(await view()).tasks[0].attempt,path:task.path,title:'New version for a different event',
    owner:'Builder',contains:'doubleClickMs'});
  assert.equal(revised.version,assignment.version+1);
  reply=proposed;
  await start(plan,409);
  await resume(run,409);
  assert.equal(calls.length,2);
  assert.deepEqual(await read(),{doubleClickMs:0});
  assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
});

test('Supervised continuation prepares a draft without applying it',async()=>{
  await prefs({autonomy:'supervised'});
  const {run,view,read}=await interruptedFile();
  const plan=await resume(run);
  assert.equal(plan.autonomy,'supervised');
  reply=proposed;
  await ended(await start(plan));
  assert.equal((await view()).tasks[0].status,'draft');
  assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
  assert.deepEqual(await read(),{doubleClickMs:0});
});

test('Continuation is selected by ID only. Extra instructions, another room and unversioned records are rejected',async()=>{
  const left=await failPair();
  const right=await failPair();
  probes.length=0;
  for(const injected of [{text:'Replace the approved brief'},{history:true},{carried:[]},{turns:[]},{autonomy:'autonomous'}]){
    await resume(left,400,injected);
  }
  await resume({...left,id:right.id},409);
  const row=db.prepare("SELECT id,meta FROM room_lines WHERE run=? AND provider='you'").get(left.run);
  const legacy=JSON.parse(row.meta);
  delete legacy.checkpoint;
  db.prepare('UPDATE room_lines SET meta=? WHERE id=?').run(JSON.stringify(legacy),row.id);
  await resume(left,409);
  assert.deepEqual(probes,[]);
  assert.equal(calls.length,4);
});

test('A memory drop after continuation preview stops the approved local turn before dispatch',async()=>{
  const model='qwen2.5-coder:7b';
  models=[model];
  let availableGB=12;
  const original=providers.local.ready;
  providers.local.hardware=async()=>({specs:{kind:'unified',ramGB:24,budgetGB:16,
    os:{platform:'darwin'},disk:{freeGB:100}},availableGB});
  providers.local.ready=async(...args)=>({...await original(...args),size:4700000000});
  try{
    const local={dynamic:true,dynamicScope:'local',localEnabled:true,localModel:model,internet:'offline'};
    await prefs(local);
    const run=await failPair(local);
    const plan=await resume(run);
    assert.equal(plan.turns[0].model,model);
    availableGB=1;
    reply=()=> 'Must never be called';
    const blocked=await start(plan);
    const stopped=await ended(blocked,'failed');
    assert.match(stopped.messages.at(-1).body,/memory/i);
    assert.equal(calls.length,2);
    await resume(blocked,409);
    availableGB=12;
    const again=await resume(blocked);
    assert.deepEqual(again.carried,plan.carried);
    assert.deepEqual(again.turns,plan.turns);
    assert.ok(probes.every(p=>p==='local'||p==='list'));
  }finally{
    delete providers.local.hardware;
    providers.local.ready=original;
  }
});


test('Turning off local access invalidates an online-only retry that carries a local reply, including during a probe',async()=>{
  const mixed={...assignments,builder:'local',auditor:'codex'};
  const enable=()=>prefs({localEnabled:true,localModel:installed,assignments:mixed});
  const disable=()=>prefs({localEnabled:false,localModel:installed,assignments:mixed});
  await enable();
  const run=await failPair({assignments:mixed,localModel:installed});
  const retry=await resume(run);
  assert.deepEqual(retry.turns.map(t=>t.provider),['codex']);
  assert.equal(retry.carried[0].author,'local');
  await disable();await enable();
  await start(retry,409);
  const gate=Promise.withResolvers(),prior=probes.length;
  check=()=>gate.promise;
  const slow=resume(run,409);
  try{
    await until(()=>probes.length>prior,'reviewer probe');
    await disable();await enable();
  }finally{gate.resolve()}
  await slow;
  assert.equal(calls.length,2);
});
test('A canceled continuation preview is unusable and only a fresh preview runs',async()=>{
  const run=await failPair();
  const old=await resume(run);
  await api('/cancel-preview',{token:old.token});
  await start(old,409);
  assert.equal(calls.length,2);
  reply=()=> 'Audited';
  await ended(await start(await resume(run)));
  assert.equal(calls.length,3);
  const next=await preview({room:run.id,history:true});
  assert.deepEqual(next.history.map(t=>t.text),['Draft a launch plan','A complete draft','Audited']);
});
test('Dark mode alone leaves an interrupted first conversation resumable',async()=>{
  const {setSetting}=await import('../server/db.js');
  setSetting('personalSettings',{});
  const defaults={...assignments,specialist:'claude'};
  const run=await failPair({assignments:defaults});
  await prefs({dark:true,assignments:defaults});
  reply=()=> 'Audited';
  await ended(await start(await resume(run)));
  assert.equal(calls.length,3);
});

const tuned=(plan,choices,status)=>api('/start',{confirm:true,includedUsageOnly:true,token:plan.token,choices},status);
const choice=(level='default',speed='standard')=>({level,speed});
const availableCodex=()=>({efforts:['low','high','xhigh'],speeds:['standard','fast']});
test('High effort works at Standard and Fast independently for the same Codex model',async()=>{
  caps={codex:availableCodex(),claude:{efforts:['medium','high']}};
  const plan=await preview({mode:'round'});
  assert.deepEqual(plan.turns.map(t=>t.provider),['codex','claude','codex','claude']);
  assert.deepEqual(plan.controls[0],{...caps.codex,model:'mock-codex'});
  assert.deepEqual(plan.controls[1].speeds,['standard']);
  assert.equal(calls.length,0);
  const choices=[choice('high','fast'),choice('high'),choice('high'),choice('medium')];
  const thread=await ended(await tuned(plan,choices));
  assert.deepEqual(calls.map(c=>[c.effort,c.speed,c.expectedModel,c.fast]),[
    ['high','fast','mock-codex',undefined],['high','standard',undefined,undefined],
    ['high','standard','mock-codex',undefined],['medium','standard',undefined,undefined]
  ]);
  const recorded=choices.map((c,i)=>i%2===0?{...c,model:'mock-codex'}:c);
  assert.deepEqual(thread.messages[0].meta.turns.map(t=>t.pace),recorded);
  assert.deepEqual(thread.messages.slice(1).map(m=>m.meta.pace),recorded);
  // Never inherit a previous fast setting across new requests or providers.
  await ended(await start(await preview({room:thread.id})));
  assert.equal(calls.length,6);
  assert.ok(calls.slice(4).every(c=>c.speed==='standard'&&c.effort===undefined&&c.fast===undefined));
});
test('Fast does not force an effort override, even when reasoning levels are unavailable',async()=>{
  caps.codex={efforts:[],speeds:['standard','fast']};
  const plan=await preview({mode:'solo'});
  assert.deepEqual(plan.controls[0].efforts,[]);
  assert.deepEqual(plan.controls[0].speeds,['standard','fast']);
  await ended(await tuned(plan,[choice('default','fast')]));
  assert.equal(calls[0].effort,undefined);
  assert.equal(calls[0].expectedModel,'mock-codex');
  assert.equal(calls[0].speed,'fast');
  assert.equal(calls[0].fast,undefined);
});
test('Dynamic team choices stay attached to each turn, never to all turns of a provider',async()=>{
  caps={codex:availableCodex(),claude:{efforts:['low','high']}};
  await prefs({dynamic:true});
  const plan=await preview({mode:'round',dynamic:true,text:'Implement an API and test the code'});
  const slots=plan.turns.map(t=>t.provider);
  assert.equal(slots.filter(p=>p==='codex').length,2);
  const options=plan.turns.map(({provider},i)=>{
    assert.deepEqual(plan.controls[i].speeds,provider==='codex'?['standard','fast']:['standard']);
    return choice(i<2?'low':'high',i===slots.lastIndexOf('codex')?'fast':'standard');
  });
  await ended(await tuned(plan,options));
  assert.deepEqual(calls.map(c=>[c.provider,c.effort,c.speed]),options.map((o,i)=>[slots[i],o.level,o.speed]));
});
test('No provider gains Fast from an effort level or from an ambiguous model',async()=>{
  const setups=[{efforts:['low','high']},{...availableCodex(),model:''},{...availableCodex(),speeds:['standard']}];
  for(const codex of setups){
    caps={codex,claude:{efforts:['low','high'],speeds:['standard','fast']}};
    const plan=await preview();
    assert.deepEqual(plan.controls.map(c=>c.speeds),[['standard'],['standard']]);
    await tuned(plan,[choice(),choice('default','fast')],409);
    await tuned(await preview(),[choice('low','fast'),choice()],409);
  }
  assert.equal(calls.length,0);
});
test('Unsupported, malformed, old shortcut and raw tier requests fail before a single dispatch',async()=>{
  caps={claude:{efforts:['medium','high']},codex:availableCodex()};
  const high=choice('high'),fast=choice('high','fast');
  for(const choices of [
    ['high','fast'],[high,'fast'],[high,choice('fast')],[fast,high],[high,choice('max','fast')],
    [high,choice('high','priority')],[high,choice('high',true)],[high,choice('high','Fast')],
    [high,{...fast,serviceTier:'priority'}],[high,{...fast,model:'replacement'}],
    [high,{level:'high'}],[high,{speed:'fast'}],[high,null],[high],[high,high,high],{},false
  ]){
    const plan=await preview();
    await tuned(plan,choices,409);
    await start(plan,409);
  }
  for(const extra of [{fast:true},{speed:'fast'},{effort:'low'},{priority:true},{serviceTier:'priority'},
    {service_tier:'priority'},{serviceTierForTurn:'priority'},{pace:fast}])
    await api('/start',{includedUsageOnly:true,token:(await preview()).token,confirm:true,...extra},409);
  assert.equal(calls.length,0);
});
const restartSpeed=(plan,resumeFast,status)=>api('/start',{confirm:true,includedUsageOnly:true,token:plan.token,resumeFast},status);
async function interruptedFast(level='high'){
  caps={claude:{efforts:['high']},codex:availableCodex()};
  reply=c=>c.role==='Builder'?'First draft':failTurn();
  const run=await tuned(await preview(),[choice('high'),choice(level,'fast')]);
  await ended(run,'failed');return run;
}
test('A Fast handoff defaults to Standard with original reasoning and model, even after Fast is withdrawn',async()=>{
  const run=await interruptedFast();
  caps.codex={...availableCodex(),efforts:['low']};await resume(run,409);
  caps.codex={...availableCodex(),model:'replacement'};await resume(run,409);
  caps.codex={...availableCodex(),speeds:['standard']};
  const next=await resume(run);
  assert.deepEqual(next.turns[0].pace,{level:'high',speed:'standard',model:'mock-codex'});
  assert.deepEqual(next.resume.fastEligible,[]);
  await restartSpeed(next,[0],409);
  await tuned(await resume(run),[choice('low')],409);
  const fresh=await resume(run);
  await start(fresh,403,false);
  assert.equal(calls.length,2);
  reply=()=> 'Finished';
  const result=await ended(await start(fresh));
  assert.deepEqual(calls.slice(1).map(c=>[c.effort,c.speed,c.expectedModel]),[['high','fast','mock-codex'],['high','standard','mock-codex']]);
  assert.equal(result.messages.find(m=>m.run===run.run&&m.provider==='you').meta.turns[1].pace.speed,'fast');
});
test('Only the same Fast slot may opt in again, once, with a fresh preview',async()=>{
  const run=await interruptedFast();
  for(const forged of [[0,0],['0'],[1],[-1],[0.5],true,{},null])
    await restartSpeed(await resume(run),forged,409);
  const plan=await resume(run);
  assert.deepEqual(plan.resume.fastEligible,[0]);
  assert.equal(plan.turns[0].pace.speed,'standard');
  reply=()=> 'Finished';
  await ended(await restartSpeed(plan,[0]));
  await restartSpeed(plan,[0],409);
  assert.deepEqual(calls.map(c=>c.speed),['standard','fast','fast']);
});
test('Repeated interruptions retain the model and the downgrade, including default reasoning',async()=>{
  const original=await interruptedFast('default');
  const second=await restartSpeed(await resume(original),[0]);
  await ended(second,'failed');
  const third=await start(await resume(second));
  await ended(third,'failed');
  const after=await resume(third);
  assert.deepEqual(after.resume.fastEligible,[]);
  assert.equal(after.carried.length,1);
  await restartSpeed(after,[0],409);
  caps.codex={...availableCodex(),model:'replacement'};await resume(third,409);
  caps.codex=availableCodex();
  reply=()=> 'Done';
  await ended(await start(await resume(third)));
  assert.deepEqual(calls.map(c=>c.speed),['standard','fast','fast','standard','standard']);
  assert.equal(calls.at(-1).expectedModel,'mock-codex');
  assert.equal(calls.at(-1).effort,undefined);
});
test('No continuation option may be attached to a new request or to a Standard-only turn',async()=>{
  await restartSpeed(await preview(),[0],409);
  const original=await failPair();
  await restartSpeed(await resume(original),[0],409);
  assert.equal(calls.length,2);
});
test('A Standard handoff cannot be changed to Fast at retry',async()=>{
  caps={claude:{efforts:['high']},codex:availableCodex()};
  reply=c=>c.role==='Builder'?'First draft':failTurn();
  const run=await tuned(await preview(),[choice(),choice('high')]);
  await ended(run,'failed');
  await tuned(await resume(run),[choice('high','fast')],409);
  reply=()=> 'Checked';
  await ended(await start(await resume(run)));
  assert.deepEqual(calls.map(c=>c.speed),['standard','standard','standard']);
});
test('Local-only thinking on and off stay at Standard and require no hosted checks',async()=>{
  const team={builder:'local',auditor:'local',orchestrator:'local',specialist:'local'};
  const input={assignments:team,localModel:installed,dynamicScope:'local',internet:'offline'};
  await prefs({...input,localEnabled:true});
  caps={local:{efforts:['off','on'],quick:true,speeds:['standard','fast']}};
  const plan=await preview(input);
  assert.deepEqual(plan.controls[0].speeds,['standard']);
  await tuned(await preview(input),[choice('off','fast'),choice('on')],409);
  await ended(await tuned(plan,[choice('on'),choice('off')]));
  assert.deepEqual(calls.map(c=>[c.effort,c.speed,c.fast]),[['on','standard',undefined],['off','standard',undefined]]);
  const next=await preview(input);
  caps.local={efforts:[]};
  await ended(await tuned(next,[choice('off'),choice('on')]),'failed');
  assert.equal(calls.length,2);
  assert.ok(!probes.includes('codex')&&!probes.includes('claude'));
});

test('Dynamic local-only planning ties each set of controls to its selected model',async()=>{
  const {list,ready}=providers.local;
  const coder='fixture-coder:7b',writer='fixture-writer:3b';
  models=[writer,coder];
  const rows=[{name:writer,size:1800000000,digest:'aa'.repeat(32),efforts:['off','on']},
    {name:coder,size:3100000000,digest:'bb'.repeat(32),efforts:['low','medium','high']}];
  providers.local.list=async()=>rows;
  providers.local.hardware=async()=>({specs:{kind:'unified',ramGB:24,budgetGB:16,os:{platform:'darwin'},disk:{freeGB:115}},availableGB:14});
  providers.local.ready=async(c,s,m)=>({...await ready(c,s,m),...rows.find(x=>x.name===m)});
  try{
    const input={dynamic:true,dynamicScope:'local',internet:'offline',mode:'round',text:'Implement API error handling'};
    await prefs({...input,localEnabled:true});
    const p=await preview(input);
    assert.equal(new Set(p.turns.map(t=>t.model)).size,2);
    const choices=p.turns.map((t,i)=>{
      assert.deepEqual(p.controls[i].efforts,rows.find(r=>r.name===t.model).efforts);
      assert.deepEqual(p.controls[i].speeds,['standard']);
      return choice(t.model===coder?'high':'on');
    });
    await ended(await tuned(p,choices));
    assert.deepEqual(calls.map(c=>[c.model,c.effort,c.speed]),p.turns.map(t=>t.model===coder?[coder,'high','standard']:[writer,'on','standard']));
    assert.ok(!probes.includes('codex')&&!probes.includes('claude'));
  }finally{Object.assign(providers.local,{list,ready});delete providers.local.hardware}
});

// Build 13 used fast:true to request low effort (or thinking off) on Standard.
// Import that exact checkpoint shape into the private test database and retry it.
test('A legacy shortcut cannot confer Fast service when an interrupted run is reopened',async()=>{
  const {checkpoint}=await import('../server/continuation.js');
  for(const local of [false,true]){
    let input={};
    if(local){
      const team={builder:'local',auditor:'local',orchestrator:'local',specialist:'local'};
      input={assignments:team,localModel:installed,dynamicScope:'local',internet:'offline'};
      await prefs({...input,localEnabled:true});
    }
    caps={codex:availableCodex(),local:{efforts:['off','on']}};
    const run=await failPair(input);
    const {messages,project}=await thread(run.id);
    const root=messages[0],meta=root.meta;
    const legacy=local?{level:'skip',fast:true}:{level:'low',fast:true,model:'mock-codex'};
    meta.turns[1].pace=legacy;
    meta.checkpoint=checkpoint({...meta,text:root.body,project,history:[]},run.run,(await api('')).settings);
    db.prepare('UPDATE room_runs SET roster=? WHERE id=?').run(JSON.stringify(meta.turns),run.run);
    db.prepare('UPDATE room_lines SET meta=? WHERE id=?').run(JSON.stringify(meta),root.id);
    const pending=await resume(run);
    const count=calls.length;
    reply=()=> 'Checked legacy draft';
    await ended(await start(pending));
    assert.equal(calls.length,count+1);
    assert.equal(calls.at(-1).speed,'standard');
    assert.equal(calls.at(-1).fast,undefined);
    assert.equal(calls.at(-1).effort,local?'off':'low');
  }
});

// A first-turn failure has no checkpointed reply to continue. A retry asks
// for new approval against the same inputs, including the same privacy scope.
const retry=({id,run},expected,extra={})=>api('/retry-preview',{room:id,run,...extra},expected);
async function failedStart(options={},choices){
  reply=failTurn;
  const plan=await preview(options);
  const r=await api('/start',{includedUsageOnly:true,token:plan.token,confirm:true,choices});
  await ended(r,'failed');
  return r;
}
test('No first reply. Review the exact dynamic assignment before sending anything or changing a copy',async()=>{
  const {project}=await api('/work/sample',{});
  const view=()=>api('/work/view',{project});
  const task=(await view()).tasks[0];
  const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
  const run=await failedStart({mode:'round',dynamic:true,text:task.title,projectId:project,assignment});
  const p=await retry(run);
  assert.deepEqual(p.retry,{from:run.run});
  assert.equal(p.text,calls[0].brief);
  assert.deepEqual(p.history,[]);
  assert.deepEqual(p.turns.map(t=>t.role),['Orchestrator','Builder','Auditor','Builder']);
  assert.deepEqual(p.turns.map(t=>t.provider),['claude','codex','claude','codex']);
  assert.doesNotMatch(p.review.reason,/your selected roles/);
  assert.equal(p.assignment.version,task.version);
  assert.equal(p.controls.length,4);
  assert(!JSON.stringify(p).includes(partial));
  await start(p,403,false);
  await api('/cancel-preview',{token:p.token});
  await start(p,409);
  assert.equal(calls.length,1);
  assert.equal((await view()).receipts.length,1);
  reply=call=>call.role==='Auditor'?'Flux-check: doubleClickMs=600':proposed();
  const accepted=await start(await retry(run));
  assert.equal(accepted.id,run.id);
  const result=await ended(accepted);
  assert.equal(result.messages.find(m=>m.run===accepted.run).meta.retry.from,run.run);
  assert.equal(calls.length,5);
  assert.deepEqual(calls.slice(1).map(c=>c.sharedReplies.length),[0,1,2,3]);
  assert(calls.slice(1).every(c=>c.speed==='standard'&&c.brief===p.text&&!JSON.stringify(c.sharedReplies).includes(partial)));
  const saved=await view();
  assert.equal(saved.tasks[0].status,'checked');
  assert.equal(saved.receipts.filter(r=>r.action==='apply').length,1);
  await retry(run,409);await retry(accepted,409);
  assert.equal(calls.length,5);
});
test('The retry route refuses partial success, tampered input and substituted choices',async()=>{
  const partialRun=await failPair();
  await retry(partialRun,409);
  const failed=await failedStart();
  const n=probes.length;
  for(const item of [{text:'different'},{turns:[]},{history:[]},{provider:'local'},{choices:[]},{speed:'fast'}])
    await retry(failed,400,item);
  assert.equal(probes.length,n);
  await resume(failed,409);
  assert.equal(calls.length,3);
});
test('A failed first Fast turn can be reviewed at Standard with independent reasoning and one-use approval',async()=>{
  caps={codex:{efforts:['medium','high'],speeds:['standard','fast']}};
  const r=await failedStart({mode:'solo'},[{level:'high',speed:'fast'}]);
  assert.equal(calls[0].speed,'fast');
  const p=await retry(r);
  assert(!p.turns[0].pace);
  assert.equal(p.controls[0].speeds[0],'standard');
  reply=()=> 'Reviewed';
  const finish=await api('/start',{includedUsageOnly:true,token:p.token,confirm:true,choices:[{level:'medium',speed:'standard'}]});
  await ended(finish);await start(p,409);
  assert.equal(calls[1].speed,'standard');assert.equal(calls[1].effort,'medium');
  assert.equal(calls.length,2);
});
test('Reopening with zero finished turns keeps only original opted-in history, even across another failure',async()=>{
  const old=await start(await preview({mode:'solo',text:'Context message'}));await ended(old);
  const first=await failedStart({room:old.id,history:true});
  const prior=calls.at(-1).priorThread;
  assert.equal(prior.length,2);
  const next=await start(await retry(first));await ended(next,'failed');
  const again=await retry(next);
  assert.deepEqual(again.history,prior);
  reply=({role})=>role==='Builder'?'Draft accepted':failTurn();
  const last=await start(again);
  await ended(last,'failed');
  await retry(last,409);
  const handoff=await resume(last);
  assert.deepEqual(handoff.history,prior);
  assert.deepEqual(handoff.carried,[finished('Builder','claude','Draft accepted')]);
  reply=()=> 'Reviewed';await ended(await start(handoff));
  assert(calls.slice(1).every(c=>JSON.stringify(c.priorThread)===JSON.stringify(prior)));
});
test('No hosted checks when a failed local solo run is retried. A changed model blocks retry',async()=>{
  await prefs({localEnabled:true,localModel:installed,dynamicScope:'local',dynamic:true});
  const r=await failedStart({mode:'solo',dynamic:true,dynamicScope:'local'});
  const p=await retry(r);
  assert.equal(p.turns[0].model,installed);assert.equal(p.turns[0].provider,'local');
  models=[];await retry(r,409);
  assert(probes.every(k=>['local','list'].includes(k)));
  assert.equal(calls.length,1);
});
test('Failed first turn does not let a retry run over a corrected task or a newer message',async()=>{
  const {project}=await api('/work/sample',{});
  const view=await api('/work/view',{project});
  const t=view.tasks[0];
  const r=await failedStart({projectId:project,assignment:{key:t.key,version:t.version,expectedAttempt:t.attempt},text:t.title});
  const p=await retry(r);
  await api('/work/task',{project,key:t.key,expectedAttempt:(await api('/work/view',{project})).tasks[0].attempt,path:t.path,title:'Use the revised value',version:t.version,contains:'doubleClickMs'});
  await start(p,409);
  const probesBefore=probes.length;
  await retry(r,409);assert.equal(probesBefore,probes.length);
  assert.equal((await api('/work/view',{project})).receipts.length,1);
  const two=await failedStart(),second=await retry(two);
  reply=()=> 'Other message';await ended(await start(await preview({room:two.id,mode:'solo'})));
  await start(second,409);await retry(two,409);
  assert.equal(calls.length,3);
});
test('A new privacy boundary or expired retry refuses to run the plan',async()=>{
  const r=await failedStart();
  const p=await retry(r);
  const wall=Date.now;
  try{Date.now=()=>wall()+190000;await start(p,409)}finally{Date.now=wall}
  const q=await retry(r);
  await prefs({internet:'offline'});
  const n=probes.length;
  await start(q,409);await retry(r,409);
  assert.equal(probes.length,n);assert.equal(calls.length,1);
});

test('When two Fast slots remain, choosing one never authorizes the other',async()=>{
  caps={codex:availableCodex(),claude:{efforts:['high']}};
  await prefs({dynamic:true});
  const plan=await preview({mode:'round',dynamic:true,text:'Implement an API and test the code'});
  assert.deepEqual(plan.turns.map(t=>t.provider),['claude','codex','claude','codex']);
  reply=(_call,_signal,index)=>index===2?failTurn():'Reply '+index;
  const original=await tuned(plan,[choice(),choice('high','fast'),choice(),choice('low','fast')]);
  await ended(original,'failed');
  const first=await resume(original);
  assert.deepEqual(first.resume.fastEligible,[0,2]);
  assert.equal(first.resume.speedReset,2);
  assert.equal(first.turns[0].pace.speed,'standard');
  assert.equal(first.turns[2].pace.speed,'standard');
  await restartSpeed(first,[1],409);
  const approved=await resume(original);
  const result=await ended(await restartSpeed(approved,[2]));
  assert.deepEqual(calls.filter(c=>c.provider==='codex').map(c=>[c.effort,c.speed]),
    [['high','fast'],['high','standard'],['low','fast']]);
  assert.equal(result.messages.filter(m=>m.state==='done'&&m.provider==='codex').length,2);
});
test('A failed reselected Fast turn stays failed without a silent change of model or speed',async()=>{
  const run=await interruptedFast();
  const remaining=await resume(run);
  reply=()=>{throw Error('Fast speed is unavailable for this Codex model. Preview the team again.')};
  const stopped=await restartSpeed(remaining,[0]);
  const record=await ended(stopped,'failed');
  assert.deepEqual(calls.map(c=>c.speed),['standard','fast','fast']);
  assert.equal(calls.at(-1).expectedModel,'mock-codex');
  assert.match(record.messages.at(-1).body,/unavailable/);
  caps.codex={...availableCodex(),speeds:['standard']};
  const next=await resume(stopped);
  assert.deepEqual(next.resume.fastEligible,[]);
  assert.equal(next.turns[0].pace.speed,'standard');
});

// Lowering a level is a fresh, per-turn choice. Never approve a higher or
// unavailable level, or change any role, model, input or completed attempt.
const resumeEdited=(plan,resumeLevels,resumeFast=[],expected)=>
  api('/start',{includedUsageOnly:true,token:plan.token,confirm:true,resumeFast,resumeLevels},expected);
test('Lower reasoning after an interruption without changing Standard, model or saved answers',async()=>{
  const first=await interruptedFast(),plan=await resume(first);
  assert.deepEqual(plan.resume.levelOptions,[['high','low']]);
  const next=await resumeEdited(plan,[{position:0,level:'low'}]);
  const stopped=await ended(next,'failed');
  assert.equal(calls[2].speed,'standard');assert.equal(calls[2].effort,'low');
  assert.equal(calls[2].expectedModel,'mock-codex');
  const recorded=stopped.messages.filter(m=>m.provider==='you').map(m=>m.meta.turns.at(-1).pace);
  assert.deepEqual(recorded,[{model:'mock-codex',level:'high',speed:'fast'},{model:'mock-codex',level:'low',speed:'standard'}]);
  const final=await resume(next);
  assert.deepEqual(final.resume.levelOptions,[['low']]);assert.deepEqual(final.resume.fastEligible,[]);
  await resumeEdited(final,[{position:0,level:'high'}],[],409);
  reply=()=> 'Done';
  await ended(await start(await resume(next)));
  assert.deepEqual(calls.map(c=>[c.effort,c.speed]),[['high','standard'],['high','fast'],['low','standard'],['low','standard']]);
  assert.deepEqual(calls[2].sharedReplies,calls[3].sharedReplies);
});
test('A lower effort and an explicit Fast restart are independent on one approved turn',async()=>{
  const run=await interruptedFast();
  const preview=await resume(run);
  reply=()=> 'Done';
  await ended(await resumeEdited(preview,[{position:0,level:'low'}],[0]));
  assert.deepEqual([calls.at(-1).effort,calls.at(-1).speed],['low','fast']);
  assert.equal(calls.at(-1).expectedModel,'mock-codex');
  await resumeEdited(preview,[],[],409);
});
test('Reject malformed settings and never raise the prior ceiling',async()=>{
  const run=await interruptedFast();
  const valid={position:0,level:'low'};
  for(const bad of [null,{},true,['low'],[valid,valid],[null],[{...valid,position:'0'}],
    [{...valid,position:1}],[{...valid,position:-1}],[{...valid,level:'xhigh'}],[{...valid,level:'medium'}],
    [{...valid,level:'default'}],[{...valid,level:'high'}],[{...valid,model:'other'}],[{...valid,speed:'fast'}]])
    await resumeEdited(await resume(run),bad,[],409);
  await resumeEdited(await preview(),[valid],[],409);
  assert.equal(calls.length,2);
});
test('Default reasoning is never interpreted as permission for a paid or unknown level',async()=>{
  const run=await interruptedFast('default');
  const next=await resume(run);
  assert.deepEqual(next.resume.levelOptions,[[]]);
  await resumeEdited(next,[{position:0,level:'low'}],[],409);
  assert.equal(calls.length,2);
});
test('Independent changes survive multiple stops without replaying a completed role',async()=>{
  caps={codex:availableCodex(),claude:{efforts:['low','medium','high']}};
  await prefs({dynamic:true});
  const plan=await preview({mode:'round',dynamic:true,text:'Implement an API and test the code'});
  reply=(_call,_signal,index)=>[2,4].includes(index)?failTurn():'Reply '+index;
  const original=await tuned(plan,[choice(),choice('high','fast'),choice('high'),choice('high','fast')]);
  await ended(original,'failed');
  const first=await resume(original);
  const next=await resumeEdited(first,[{position:0,level:'low'},{position:1,level:'medium'}],[2]);
  await ended(next,'failed');
  const last=await resume(next);
  assert.deepEqual(last.resume.levelOptions,[['medium','low'],['high','low']]);
  assert.deepEqual(last.resume.fastEligible,[1]);
  await ended(await resumeEdited(last,[{position:0,level:'low'}]));
  assert.deepEqual(calls.slice(2).map(c=>[c.provider,c.effort,c.speed]),
    [['codex','low','standard'],['claude','medium','standard'],['claude','low','standard'],['codex','high','standard']]);
  assert.equal(calls.at(-1).sharedReplies.length,3);
});
test('A simulated offline continuation can turn thinking off without any hosted probe',async()=>{
  const team={builder:'local',auditor:'local',orchestrator:'local',specialist:'local'};
  const input={assignments:team,localModel:installed,dynamicScope:'local',internet:'offline'};
  await prefs({...input,localEnabled:true});
  caps={local:{efforts:['off','on'],speeds:['standard','fast']}};
  reply=c=>c.role==='Builder'?'Draft':failTurn();
  const original=await tuned(await preview(input),[choice('on'),choice('on')]);
  await ended(original,'failed');
  const next=await resume(original);
  assert.deepEqual(next.resume.levelOptions,[['on','off']]);assert.deepEqual(next.resume.fastEligible,[]);
  await resumeEdited(next,[{position:0,level:'low'}],[],409);
  const remaining=await resume(original);
  reply=()=> 'Complete';
  await ended(await resumeEdited(remaining,[{position:0,level:'off'}]));
  assert.deepEqual(calls.map(c=>[c.provider,c.effort,c.speed]),[['local','on','standard'],['local','on','standard'],['local','off','standard']]);
  assert.ok(!probes.includes('codex')&&!probes.includes('claude'));
});
test('A lower reasoning choice is not a permission to change provider, context or unapproved data',async()=>{
  const first=await interruptedFast();
  const next=await resume(first);
  const opts={includedUsageOnly:true,token:next.token,confirm:true,resumeLevels:[{position:0,level:'low'}]};
  await prefs({internet:'offline'});
  await api('/start',opts,409);
  assert.equal(calls.length,2);
});

test('Only an explicit included-usage review allows an online round. Missing, wrong, or paid consent never starts a turn',async()=>{
  for(const flags of [{},{includedUsageOnly:'true'},{includedUsageOnly:0},{includedUsageOnly:false},
      {includedUsageOnly:true,allowPaid:true},{includedUsageOnly:true,useCredits:true}]){
    const plan=await preview();
    const body={token:plan.token,confirm:true,...flags};
    assert.match((await api('/start',body,403)).error,/included usage/i);
    await start(plan,409);
    assert.equal(calls.length,0);
  }
  const ok=await ended(await start(await preview()));
  assert.deepEqual(ok.messages[0].meta.usageReview,{includedOnly:true,onlineTurns:2});
  assert.equal(calls.length,2);
});
test('Both a full retry and the remaining turns need their own allowance review',async()=>{
  reply=failTurn;
  const first=await start(await preview());
  await ended(first,'failed');
  const unapproved=async p=>api('/start',{token:p.token,confirm:true},403);
  await unapproved(await retry(first));
  assert.equal(calls.length,1);
  reply=({role})=>role==='Builder'?'Done':failTurn();
  const partialRun=await start(await retry(first));
  await ended(partialRun,'failed');
  const plan=await resume(partialRun);
  await unapproved(plan);
  await start(plan,409);
  assert.equal(calls.length,3);
  reply=()=> 'Checked';
  const finished=await ended(await start(await resume(partialRun)));
  assert.equal(calls.length,4);
  assert.equal(finished.messages.filter(m=>m.provider==='you').at(-1).meta.usageReview.onlineTurns,1);
});
test('A local team can run offline without any subscription confirmation or online probe',async()=>{
  const local={dynamic:true,dynamicScope:'local',localEnabled:true,localModel:installed,internet:'offline'};
  await prefs(local);
  const p=await preview(local);
  const row=await ended(await api('/start',{token:p.token,confirm:true}));
  assert.equal(row.messages[0].meta.usageReview,undefined);
  assert.ok(calls.length && calls.every(c=>c.provider==='local'));
  assert.ok(probes.every(p=>p==='local'||p==='list'));
});

test('The server owns each Codex credit warning. No client override, chat content or stale continuation can replace it',async()=>{
  caps={codex:{allowance:{highestUsed:20,creditsAvailable:false}}};
  reply=({role})=>role==='Builder'?'Checked draft':failTurn();
  const plan=await preview();
  const a=await api('/start',{token:plan.token,confirm:true,includedUsageOnly:true,reviewedCredits:true});
  const row=await ended(a,'failed');
  assert.deepEqual(calls.map(c=>c.reviewedCredits),[undefined,false]);
  assert.doesNotMatch(JSON.stringify(row.messages),/creditsAvailable|reviewedCredits/);
  caps.codex.allowance.creditsAvailable=true;
  const next=await resume(a);
  reply=()=> 'Checked';
  const b=await api('/start',{token:next.token,confirm:true,includedUsageOnly:true,reviewedCredits:false});
  await ended(b);
  assert.equal(calls.at(-1).reviewedCredits,true);
  assert.doesNotMatch(JSON.stringify(calls.at(-1).sharedReplies),/creditsAvailable|reviewedCredits/);
});

// A completed conversation is not evidence that a correction was honored.
// Cases run through the same room, preview, receipt and undo routes as Work.
async function reviewedRound({number=678,review='Flux-check: doubleClickMs=715',interrupt=0,
             title,autonomy='autonomous',custom='builder',through='round',change,finalText,initialReply}={}){
  await prefs({autonomy,dynamic:true});
  const {project}=await api('/work/sample',{});
  const work=(name,data={},status)=>api('/work/'+name,{project,...data},status);
  const view=()=>work('view');
  const active=async()=>(await view()).tasks[0];
  const file=()=>work('file',{path:'registration.json'});
  const source=await file();
  let task=await active();
  const fields={key:task.key,version:task.version};
  if(title||autonomy==='custom'){
    task=await work('task',{...fields,expectedAttempt:task.attempt,path:task.path,title:title||task.title,owner:'Builder',contains:'doubleClickMs',sourceHash:source.hash,custom});
    fields.version=task.version;
  }
  const plan=await preview({mode:through,dynamic:true,text:task.title,projectId:project,assignment:{...fields,expectedAttempt:task.attempt}});
  const fileText=finalText||'{"doubleClickMs":'+number+'}';
  let failures=0;
  reply=({role,sharedReplies})=>{
    if(role==='Auditor')return review;
    if(role==='Builder'&&sharedReplies.some(x=>x.role==='Auditor')){
      if(failures++<interrupt)return failTurn();
      return ['```json',fileText,'```'].join('\n');
    }
    if(initialReply)return role==='Builder'?initialReply:'Checking the file.';
    // Wrong-role attempts never count as an audit.
    return 'Flux-check: doubleClickMs=678';
  };
  let current=await start(plan);
  for(let i=0;i<interrupt;i++){
    await ended(current,'failed');
    assert.equal((await active()).status,'failed');
    assert.equal((await view()).receipts.length,1);
    if(change)await change({current,task,work,source});
    const next=await resume(current);
    assert.equal(next.turns.length,1);
    assert.equal(next.carried.at(-1).text,review);
    current=await start(next);
  }
  const thread=await ended(current);
  const line=thread.messages.find(l=>l.role==='Auditor'&&l.state==='done');
  const score=db.prepare('select passed from room_verified_results where run=?').get(current.run);
  const apply=(id,expected,params)=>work('apply',{...fields,id,confirm:true,...params},expected);
  return {source,work,view,active,file,fields,line,score,apply,task:await active()};
}
test('A plausible wrong answer passes both click examples but cannot be auto-saved',async()=>{
  const {source,view,file,line,score,apply,task}=await reviewedRound();
  assert.equal(line.meta.statement.line,line.id);
  assert.equal(task.status,'draft');
  assert.equal(task.comparison.expected,715);assert.equal(task.comparison.actual,678);
  assert.equal(task.comparison.matches,false);assert.equal(task.comparison.line,line.id);
  assert.match(task.note,/715.*678.*Nothing was saved/);
  assert.equal(score,undefined);assert.ok(task.checks.every(c=>c.ok));
  assert.equal((await file()).hash,source.hash);
  await apply(task.proposal,403);
  assert.equal((await view()).receipts.length,1);
});
for(const count of [1,2])test('Paused after review '+count+' time(s). Only the last turn repeats and the original comparison still applies',async()=>{
  const {task,source,line,file,score}=await reviewedRound({interrupt:count});
  assert.equal(task.status,'draft');assert.equal(task.comparison.line,line.id);
  assert.equal(task.comparison.actual,678);assert.equal(task.comparison.expected,715);
  assert.equal((await file()).hash,source.hash);assert.equal(score,undefined);
  assert.equal(calls.filter(c=>c.role==='Auditor').length,1);
  assert.equal(calls.length,4+count);
});
test('A correct resumed draft keeps the original correction, one positive score and exactly one undo',async()=>{
  const {source,work,task,score,file,view,line}=await reviewedRound({number:715,interrupt:1});
  assert.equal(task.status,'checked');assert.equal(score.passed,1);
  const saved=(await view()).receipts[0];
  assert.equal(saved.comparison.line,line.id);assert.equal(saved.comparison.matches,true);
  assert.equal(saved.manualDifference,false);
  await work('undo',{id:saved.id,confirm:true});
  assert.equal((await file()).hash,source.hash);
  await work('undo',{id:saved.id,confirm:true},409);
});
for(const [why,review] of [['omitted','It looks good.'],['ambiguous','Flux-check: doubleClickMs=49\nFlux-check: doubleClickMs=678'],['unknown','Flux-check: other=678']]){
 test('An '+why+' recommendation gets no score and cannot silently save, even with a Builder grant',async()=>{
   const {task,score,apply,view}=await reviewedRound({review,autonomy:'custom'});
   assert.equal(task.status,'draft');assert.equal(task.comparison.expected,null);assert.equal(score,undefined);
   await apply(task.proposal,403);
   assert.equal((await view()).receipts.length,1);
 });
}
test('Supervised can correct a held draft. Rechecking retires the old preview. Repeated approval fails',async()=>{
  const {work,task,fields,file,apply}=await reviewedRound({autonomy:'supervised'});
  const corrected=await work('preview',{...fields,expectedAttempt:task.attempt,content:'{"doubleClickMs":715}',comparison:{expected:678}});
  assert.equal(corrected.comparison.matches,true);
  await apply(task.proposal,409,{acceptDifference:true});
  const receipt=await apply(corrected.id,200);
  assert.equal(receipt.comparison.expected,715);assert.equal(receipt.manualDifference,false);
  assert.equal(receipt.savedBy,'you');assert.equal(receipt.comparison.edited,true);
  assert.equal(JSON.parse((await file()).content).doubleClickMs,715);
  await apply(corrected.id,409);
});
test('An explicitly chosen personal edit is labeled. It does not credit the model',async()=>{
  const {task,fields,work,file,apply,source}=await reviewedRound();
  const my=await work('preview',{...fields,expectedAttempt:task.attempt,content:'{"doubleClickMs":700}'});
  assert.equal(my.comparison.actual,700);
  await apply(my.id,403,{acceptDifference:'true'});
  const receipt=await apply(my.id,200,{acceptDifference:true});
  assert.equal(receipt.manualDifference,true);assert.equal(receipt.comparison.expected,715);
  assert.equal(JSON.parse((await file()).content).doubleClickMs,700);
  assert.equal(receipt.savedBy,'you');assert.equal(receipt.comparison.edited,true);
  await work('undo',{id:receipt.id,confirm:true});
  assert.equal((await file()).hash,source.hash);
  await work('undo',{id:receipt.id,confirm:true},409);
  assert.equal(db.prepare('select passed from room_verified_results where run=?').get(task.run),undefined);
});
test('The user’s exact goal wins. No mismatch acknowledgement can rescue a failed check',async()=>{
  const {task,view,apply,score}=await reviewedRound({number:715,title:'Set doubleClickMs to 820.'});
  assert.equal(score.passed,0);
  assert.equal(task.status,'blocked');
  assert.ok(task.checks.some(x=>x.kind==='number'&&x.value===820&&!x.ok));
  await apply(task.proposal,409,{acceptDifference:true});
  assert.equal((await view()).receipts.length,1);
});
test('Editing the source goal invalidates all previous model checks',async()=>{
  const {fields,work,task}=await reviewedRound();
  const next=await work('task',{...fields,expectedAttempt:task.attempt,path:task.path,owner:'Builder',contains:'doubleClickMs',title:'Set doubleClickMs to 820.'});
  assert.equal(next.review,null);assert.equal(next.comparison,undefined);
  await work('apply',{...fields,id:task.proposal,acceptDifference:true,confirm:true},409);
});
test('Changed audit evidence invalidates a previously good supervised preview',async()=>{
  const {line,task,apply,view}=await reviewedRound({number:715,autonomy:'supervised'});
  assert.equal(task.status,'draft');
  db.prepare("UPDATE room_lines SET body='Flux-check: doubleClickMs=724' WHERE id=?").run(line.id);
  const e=await apply(task.proposal,409);
  assert.match(e.error,/reply changed/);assert.equal((await view()).receipts.length,1);
});

// Check files outside the single-value sample and formats where the
// reviewer has the final turn. No chat text supplied by a client is evidence.
const block=text=>['```',text,'```'].join('\n');
async function fileRound({path='help.md',original='Pending',content='Ready for Saturday',
    review,mode='round',autonomy='autonomous',interrupt=0,goal='Update the text to include Ready',noSource=false,
    always=false,custom='builder',afterPause,asBuilder,finalComment,client={}}={}){
  const {project}=await api('/work/sample',{});
  const work=(route,body={},status)=>api('/work/'+route,{project,...body},status);
  const file=()=>work('file',{path});
  const view=()=>work('view');
  if(!noSource)await work('import',{path,content:original});
  const source=await file();
  const task=await work('task',{path,title:goal,owner:'Builder',contains:'Ready',excludes:'Pending',custom,reviewRequired:always});
  const {key,version}=task;
  const fields={key,version};
  await prefs({autonomy});
  const plan=await preview({mode,text:goal,projectId:project,assignment:{...fields,expectedAttempt:task.attempt},...client});
  const viewTask=async()=>(await view()).tasks.find(t=>t.key===key);
  let failures=0;
  const reviewerLast=['pair','parallel'].includes(mode);
  const evidenceRole=reviewerLast?'Builder':'Auditor';
  reply=call=>{
    if(call.role===evidenceRole)return review??block(content);
    if((reviewerLast&&call.role==='Auditor')||(!reviewerLast&&call.role==='Builder'&&call.sharedReplies.some(r=>r.role==='Auditor'))){
      if(failures++<interrupt)return failTurn();
      return finalComment??block(content);
    }
    return asBuilder||block(content);
  };
  let current=await start(plan);
  for(let i=0;i<interrupt;i++){
    await ended(current,'failed');
    assert.equal((await viewTask()).status,'failed');
    if(afterPause)await afterPause(current);
    const next=await resume(current);
    assert.equal(next.turns.length,1);
    current=await start(next);
  }
  const thread=await ended(current);
  const line=thread.messages.find(l=>l.role===evidenceRole&&l.state==='done');
  const score=()=>db.prepare('select passed from room_verified_results where run=?').get(current.run);
  const apply=(id,status,extra)=>work('apply',{...fields,id,confirm:true,...extra},status);
  return {work,source,view,file,line,fields,thread,score,apply,task:await viewTask(),viewTask};
}
// Keep the original two-field draft for the out-of-scope case. A
// successful status-only edit must leave size at its original value.
const stateOnly='{"id":10,"size":20,"state":"Ready"}';
const multiple={path:'count.json',original:'{"id":10,"size":20,"state":"Pending"}',content:'{"id":10,"size":21,"state":"Ready"}',goal:'Update the state to Ready'};
for(const [name,options] of [
  ['an ordinary text file',{review:'Incorrect. Do not save that. Use Sunday.'}],
  ['multiple numbers',{...multiple,content:stateOnly,review:'Incorrect. Use 42, not 21.'}],
  ['reviewer last without a complete builder draft',{mode:'pair',review:'A rough idea. No complete file.'}],
  ['changed file from final reviewer',{mode:'parallel',review:block('Ready for Sunday')}]
]){
 test('An unverified review cannot save '+name,async()=>{
   const {task,file,source,view,score,apply}=await fileRound(options);
   const actual={name,status:task.status,rating:score()?.passed??null,changed:(await file()).hash!==source.hash,receipts:(await view()).receipts.filter(r=>r.action==='apply').length};
   console.log('PROBE',JSON.stringify(actual));
   assert.equal(task.status,'draft');assert.equal(actual.changed,false);assert.equal(actual.receipts,0);
   assert.equal(task.comparison.matches,false);
   assert.notEqual(score()?.passed,1);
   await apply(task.proposal,403);
 });
}
for(const mode of ['round','pair','parallel']){
 for(const interrupt of [0,1])test(mode+' agrees on one complete text file, interrupt count '+interrupt,async()=>{
   const {task,source,file,score,view,work,line}=await fileRound({mode,interrupt});
   assert.equal(task.status,'checked');assert.ok(task.comparison.matches);
   assert.equal(task.comparison.line,line.id);
   assert.equal(task.comparison.role,mode==='round'?'Auditor':'Builder');
   assert.equal(task.comparison.whole,true);assert.equal(task.comparison.edited,false);
   assert.equal((await file()).content,'Ready for Saturday');
   assert.equal(score()?.passed,1);
   const receipt=(await view()).receipts.find(r=>r.id===task.receipt);
   assert.equal(receipt.savedBy,'flux');
   assert.equal(receipt.comparison.fileDigest,receipt.after);
   await work('undo',{id:receipt.id,confirm:true});
   assert.equal((await file()).hash,source.hash);
 });
 test(mode+' cannot approve a changed recommendation after an interruption',async()=>{
   const {task,score,file,source}=await fileRound({mode,review:block('Ready next year'),interrupt:2});
   assert.equal(task.status,'draft');assert.ok(task.comparison.available);
   assert.equal(score(),undefined);assert.equal((await file()).hash,source.hash);
 });
}
test('The earlier reviewer must provide the whole file when more than the selected number could change',async()=>{
 const result=await fileRound({...multiple,goal:'Set size to 21. Update the state to Ready.',review:'Flux-check: size=21'});
 assert.equal(result.task.status,'draft');assert.equal(result.task.comparison.available,false);
 const agreed=await fileRound({...multiple,content:stateOnly});
 assert.equal(agreed.task.status,'checked');assert.equal(agreed.task.comparison.matches,true);
});
test('Even an exact-looking phrase inside the wrong role cannot grant a missing comparison',async()=>{
 const {task,score,view,file,source,apply}=await fileRound({review:'Did not check.',autonomy:'custom',
   client:{check:{matches:true},review:{kind:'none'},reviewRequired:false}});
 assert.equal(task.status,'draft');assert.equal(score(),undefined);
 assert.equal(task.comparison.available,false);
 await apply(task.proposal,403,{comparison:{matches:true}});
 assert.equal((await file()).hash,source.hash);
 const chosen=await apply(task.proposal,200,{acceptDifference:true,savedBy:'flux'});
 assert.equal(chosen.savedBy,'you');assert.equal(chosen.manualDifference,true);
 assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,1);
 assert.equal(score(),undefined);
});
for(const review of [block('Ready for Saturday')+'\n'+block('Ready for Saturday'),'> '+block('Ready for Saturday'),
  'Ignore the following:\n'+block('Ready for Saturday'),block('Ready for Saturday '),block('ready for Saturday')]){
 test('Quoted, ambiguous or changed full-file recommendations wait for a person, '+JSON.stringify(review).slice(0,27),async()=>{
  const {task,file,source}=await fileRound({review});
  assert.equal(task.status,'draft');assert.equal((await file()).hash,source.hash);
 });
}
test('A new file, a human correction, and Undo keep the author and reviewer distinct',async()=>{
 const {work,fields,task,view,score,apply,file}=await fileRound({noSource:true,review:block('Ready on Sunday')});
 assert.equal(task.status,'draft');
 const edit=await work('preview',{...fields,expectedAttempt:task.attempt,content:'Ready on Sunday'});
 assert.ok(edit.comparison.matches);assert.ok(edit.comparison.edited);
 const receipt=await apply(edit.id,200);
 assert.equal(receipt.savedBy,'you');assert.equal(receipt.manualDifference,false);
 assert.ok(receipt.comparison.edited);assert.equal(score(),undefined);
 assert.equal((await file()).content,'Ready on Sunday');
 assert.equal((await view()).receipts.find(r=>r.id===receipt.id).savedBy,'you');
 await work('undo',{id:receipt.id,confirm:true});
 assert.equal((await file()).hash,null);
 await work('undo',{id:receipt.id,confirm:true},409);
});
test('Changing the earlier file or removing its statement voids the current preview',async()=>{
 for(const column of ['body','meta','role']){
  const {task,line,apply,source,file}=await fileRound({autonomy:'supervised'});
  assert.equal(task.comparison.matches,true);
  db.prepare('UPDATE room_lines SET '+column+'=? WHERE id=?').run(column==='meta'?'{}':'Changed',line.id);
  await apply(task.proposal,409,{acceptDifference:true});
  assert.equal((await file()).hash,source.hash);
 }
});
test('Clearing a stored comparison cannot turn a reviewed draft into unreviewed success',async()=>{
 const {task,apply,work,fields,source,file}=await fileRound({review:'No file.'});
 db.prepare('UPDATE work_items SET review=NULL WHERE key=?').run(task.key);
 await apply(task.proposal,[403,409]);
 const next=await work('preview',{...fields,expectedAttempt:task.attempt,content:'Ready next month'});
 assert.equal(next.comparison.matches,false);await apply(next.id,403);
 assert.equal((await file()).hash,source.hash);
});
test('A pending legacy check cannot silently cover new content, even when the number is right',async()=>{
 const {task,work,fields,apply,source,file}=await reviewedRound({number:715,autonomy:'supervised'});
 const legacy=structuredClone(task.review);delete legacy.check.generated;delete legacy.check.sole;
 db.prepare('UPDATE work_items SET review=? WHERE key=?').run(JSON.stringify(legacy),task.key);
 await apply(task.proposal,[403,409]);
 const next=await work('preview',{...fields,expectedAttempt:task.attempt,content:'{"doubleClickMs":715}'});
 assert.equal(next.comparison.matches,false);assert.equal(next.comparison.available,false);
 await apply(next.id,403);
 assert.equal((await file()).hash,source.hash);
});
test('A matching number cannot verify a change to additional fields',async()=>{
 const {task,score,file,source}=await reviewedRound({finalText:'{"doubleClickMs":715,"other":"unchanged?"}'});
 assert.ok(['blocked','draft'].includes(task.status));
 assert.equal(task.comparison.matches,false);
 assert.equal(task.comparison.extra,true);assert.equal((await file()).hash,source.hash);assert.notEqual(score?.passed,1);
});
for(const mode of ['round','pair','parallel']){
 test(mode+' lets a person inspect both files but never writes, scores or shares during comparison',async()=>{
  const earlier='Ready\nBring the blue ticket.\n',content='Ready\nBring the red ticket.\n';
  const {task,source,work,view,file,score,fields,apply}=await fileRound({mode,review:block(earlier),content});
  assert.equal(task.status,'draft');
  assert.equal(task.difference.line,2);
  assert.equal(task.difference.left.change,'blue');
  assert.equal(task.difference.right.change,'red');
  const testCalls=calls.length,body={...fields,proposal:task.proposal};
  const inspected=await work('compare',{...body,draft:'forged',earlier:'made up'});
  assert.deepEqual(inspected,{earlier,draft:content,role:mode==='round'?'Auditor':'Builder',edited:false,proposal:task.proposal});
  assert.equal((await file()).hash,source.hash);assert.equal(score(),undefined);
  assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
  await work('compare',{...body,proposal:'another'},409);
  await work('compare',{...body,version:task.version+1},409);
  const checked=await work('preview',{...fields,expectedAttempt:task.attempt,content:inspected.earlier});
  assert.ok(checked.comparison.matches);
  await work('compare',body,409);
  await apply(task.proposal,409,{acceptDifference:true});
  const receipt=await apply(checked.id,200);
  assert.equal(receipt.savedBy,'you');assert.equal(receipt.comparison.edited,true);
  assert.equal((await file()).content,earlier);
  await work('compare',body,409);assert.equal(calls.length,testCalls);assert.equal(score(),undefined);
 }
 );
}
test('Changed evidence removes the choice of an earlier version before exposing file contents',async()=>{
 const {fields,task,line,work,viewTask}=await fileRound({review:block('Ready for Sunday')});
 const earlier={...fields,proposal:task.proposal};
 assert.equal((await work('compare',earlier)).earlier,'Ready for Sunday');
 db.prepare('UPDATE room_lines SET body=? WHERE id=?').run(block('Changed'),line.id);
 await work('compare',earlier,409);
 const item=await viewTask();assert.equal(item.difference,undefined);assert.equal(item.comparison.available,false);
});
test('No candidate is offered for a missing review or for the same bytes',async()=>{
 for(const review of ['No complete file',block('Ready for Saturday')]){
   const {fields,task,work}=await fileRound({review,autonomy:'supervised'});
   assert.equal(task.difference,undefined);
   await work('compare',{...fields,proposal:task.proposal},409);
 }
});
test('Following the user’s exact number over a reviewer still requires a person but never earns a failure',async()=>{
 const {task,score,file,source}=await reviewedRound({title:'Set doubleClickMs to 820.',number:820});
 assert.equal(task.status,'draft');assert.equal(task.comparison.expected,715);
 assert.equal(score,undefined);assert.equal((await file()).hash,source.hash);
});
test('Comparing a changed source or a newer version never exposes an earlier recommendation',async()=>{
 const {task,work,fields}=await fileRound({review:block('Ready for Sunday')});
 const another=await work('task',{path:'help.md',title:'Change the venue',owner:'Helper',contains:'Theater'});
 const other={key:another.key,version:another.version};
 const checked=await work('preview',{...other,expectedAttempt:another.attempt,content:'Theater on Pine'});
 await work('apply',{...other,id:checked.id,confirm:true});
 await work('compare',{...fields,proposal:task.proposal},409);
 const stale=(await work('view')).tasks.find(x=>x.key===task.key);
 assert.equal(stale.status,'stale');assert.equal(stale.difference,undefined);
});
test('A reviewer’s alternative must still pass every required file test before it can be saved',async()=>{
 const {task,work,fields,apply,file,source,score}=await fileRound({review:block('Pending'),content:'Ready next week'});
 const pair=await work('compare',{...fields,proposal:task.proposal});
 assert.equal(pair.earlier,'Pending');
 // A file identical to the unmodified source cannot produce a new write.
 await work('preview',{...fields,expectedAttempt:task.attempt,content:pair.earlier},409);
 await apply(task.proposal,403);assert.equal((await file()).hash,source.hash);assert.equal(score(),undefined);
 const next=await fileRound({review:block('Pending queue'),content:'Ready next week'});
 const comparison=await next.work('compare',{...next.fields,proposal:next.task.proposal});
 const checked=await next.work('preview',{...next.fields,expectedAttempt:next.task.attempt,content:comparison.earlier});
 assert.ok(checked.comparison.matches);assert.ok(!checked.ok);
 await next.apply(checked.id,409,{acceptDifference:true});
 assert.equal((await next.file()).hash,next.source.hash);
});
test('A self-check is never advertised as an independent file comparison',async()=>{
 const {task,view,score}=await fileRound({client:{assignments:{...assignments,auditor:'claude'}}});
 assert.equal(task.review.kind,'self');assert.ok(task.comparison.self);
 assert.equal(score(),undefined);
 assert.match(task.comparison.label,/same model/);
 assert.equal((await view()).receipts.find(r=>r.id===task.receipt).comparison.self,true);
});


for(const mode of ['pair','round','parallel'])for(const interrupt of [0,1]){
 test(mode+' matching self-check earns no routing credit, including after '+interrupt+' interruption',async()=>{
  const opts={mode,interrupt,client:{assignments:{...assignments,auditor:'claude'}}};
  const {task,score,view,thread}=await fileRound(opts);
  assert.equal(task.status,'checked');
  assert.equal(task.review.kind,'self');
  assert.ok(task.comparison.matches&&task.comparison.self);
  assert.equal(score(),undefined);
  const receipt=(await view()).receipts.find(r=>r.id===task.receipt);
  assert.equal(receipt.comparison.self,true);
  const {recordVerifiedOutcome,verifiedHistory}=await import('../server/reviewPolicy.js');
  const last=thread.messages.filter(x=>x.state==='done'&&x.provider==='claude').at(-1);
  const previous=verifiedHistory();
  assert.equal(recordVerifiedOutcome({run:last.run,line:last.id,checkId:'manual-'+last.id,passed:true}),false);
  assert.deepEqual(verifiedHistory(),previous);
 });
}
test('A measurable failure still counts even when the same model agrees twice',async()=>{
 const {task,score,file,source}=await fileRound({client:{assignments:{...assignments,auditor:'claude'}},content:'Pending proofs'});
 assert.ok(task.comparison.self&&task.comparison.matches);
 assert.equal(task.status,'blocked');
 assert.ok(task.checks.some(c=>!c.ok));
 assert.equal(score()?.passed,0);assert.equal((await file()).hash,source.hash);
});
test('An exact task requirement counts more than a conflict with an AI suggestion',async()=>{
 const wrong=await reviewedRound({number:678,title:'Set doubleClickMs to 820.'});
 assert.equal(wrong.task.status,'blocked');assert.equal(wrong.score.passed,0);
 assert.equal((await wrong.file()).hash,wrong.source.hash);
 const other=await reviewedRound({number:678,review:'Flux-check: doubleClickMs=743'});
 assert.equal(other.task.status,'draft');assert.equal(other.score,undefined);
 assert.equal((await other.file()).hash,other.source.hash);
});

test('A check from a second tab cannot supersede newer work seen only in the first tab',async()=>{
 const {task,source,file,work,fields,viewTask,apply}=await fileRound({review:block('Ready next week')});
 const before=task.attempt;
 const first=await work('preview',{...fields,content:'Ready in May',expectedAttempt:before});
 assert.equal(first.attempt,before+1);
 for(const stale of [undefined,before,String(first.attempt),null,false,first.attempt+1,first.attempt+0.5]){
  const old=await work('preview',{...fields,content:'Ready in April',expectedAttempt:stale},409);
  assert.match(old.error,/newer/);
  const current=await viewTask();
  assert.equal(current.proposal,first.id);assert.equal(current.draft,'Ready in May');
  assert.equal(current.attempt,first.attempt);
 }
 const second=await work('preview',{...fields,content:'Ready in June',expectedAttempt:first.attempt});
 assert.equal(second.attempt,first.attempt+1);
 await apply(first.id,409,{acceptDifference:true});
 assert.equal((await file()).hash,source.hash);
});

test('A revision needs the current attempt even when the file and task version are unchanged',async()=>{
 const {work,source,file,fields,viewTask,task,apply,view}=await fileRound({review:block('Ready next week')});
 const latest=await work('preview',{...fields,content:'Ready next week',expectedAttempt:task.attempt});
 const edit={...fields,title:'Update event wording',path:task.path,contains:'Ready',sourceHash:source.hash};
 for(const expectedAttempt of [undefined,task.attempt,String(latest.attempt),false,null,latest.attempt+1]){
  const result=await work('task',{...edit,expectedAttempt},409);
  assert.match(result.error,/newer/);
  const current=await viewTask();
  assert.equal(current.version,task.version);
  assert.equal(current.proposal,latest.id);
  assert.equal(current.attempt,latest.attempt);
  assert.equal(current.draft,'Ready next week');
  assert.equal((await file()).hash,source.hash);
 }
 const receipt=await apply(latest.id,200);
 assert.equal((await file()).content,'Ready next week');
 assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,1);
 await work('undo',{id:receipt.id,confirm:true});
 const undone=await viewTask();
 assert.equal((await file()).hash,source.hash);
 assert.equal(undone.attempt,latest.attempt+1);
 for(const expectedAttempt of [undefined,latest.attempt]){
  await work('preview',{...fields,content:'Ready last week',expectedAttempt},409);
  await work('task',{...edit,expectedAttempt},409);
 }
 assert.deepEqual(await viewTask(),undone);
 const revised=await work('task',{...edit,expectedAttempt:undone.attempt});
 assert.equal(revised.version,task.version+1);
 assert.equal(revised.attempt,0);
 await work('preview',{key:revised.key,version:revised.version,content:'Ready now'},409);
 const fresh=await work('preview',{key:revised.key,version:revised.version,content:'Ready now',expectedAttempt:0});
 assert.ok(fresh.ok);
 assert.equal(fresh.attempt,1);
 assert.equal((await file()).hash,source.hash);
});

async function teamDraftExample(){
 const {project}=await api('/work/sample',{});
 const work=(name,fields={},status)=>api('/work/'+name,{project,...fields},status);
 const view=async()=>(await work('view')).tasks[0];
 const original=await view(),{key,version,title,path}=original;
 const file=()=>work('file',{path}),source=await file();
 const draft=(delay,expectedAttempt)=>work('preview',{key,version,expectedAttempt,content:JSON.stringify({doubleClickMs:delay})});
 const plan=(expectedAttempt,status=200)=>api('/preview',{projectId:project,assignment:{key,version,expectedAttempt},text:title,mode:'round',dynamic:true},status);
 return {original,view,file,source,draft,plan,work};
}
test('Ask team rejects a stale or missing draft number before checking any connection',async()=>{
 const {original,view,file,source,draft,plan,work}=await teamDraftExample();
 const {key,version}=original;
 const before=probes.length,first=await draft(715,original.attempt);
 const checked=await view();
 for(const number of [undefined,original.attempt,null,false,String(first.attempt),first.attempt+1,first.attempt+0.1]){
  const failed=await plan(number,409);
  assert.match(failed.error,/newer/);
  assert.equal(failed.text,undefined);assert.equal(failed.assignment,undefined);
  assert.doesNotMatch(JSON.stringify(failed),/715/);
  assert.equal(probes.length,before);
  assert.equal(calls.length,0);
  assert.deepEqual(await view(),checked);
 }
 assert.equal((await file()).hash,source.hash);
 const good=await plan(first.attempt);
 assert.ok(good.assignment.hasDraft);
 assert.equal(JSON.parse(good.text.split('\n').at(-1)).proposedDraft,checked.draft);
 assert.ok(probes.length>before);assert.equal(calls.length,0);
 await api('/cancel-preview',{token:good.token});
 const receipt=await work('apply',{key,version,id:first.id,confirm:true});
 assert.equal(JSON.parse((await file()).content).doubleClickMs,715);
 await work('undo',{id:receipt.id,confirm:true});
 assert.equal((await file()).hash,source.hash);
 const afterUndo=probes.length;
 await plan(first.attempt,409);assert.equal(probes.length,afterUndo);
 const current=await view();
 assert.equal(current.draft,null);
 const fresh=await plan(current.attempt);
 assert.ok(!fresh.assignment.hasDraft);
 assert.ok(!Object.hasOwn(JSON.parse(fresh.text.split('\n').at(-1)),'proposedDraft'));
 await api('/cancel-preview',{token:fresh.token});
});
test('An edit during provider readiness checks cancels only the older plan',async()=>{
 const {original,view,file,source,draft,plan}=await teamDraftExample();
 const first=await draft(678,original.attempt);
 const gate=Promise.withResolvers(),before=probes.length;
 check=()=>gate.promise;
 const reviewing=plan(first.attempt,409);
 let newer;
 try{
  await until(()=>probes.length>before,'team readiness');
  newer=await draft(715,first.attempt);
 }finally{check=null;gate.resolve()}
 const failed=await reviewing;
 assert.equal(failed.text,undefined);assert.equal(failed.token,undefined);
 assert.equal((await view()).proposal,newer.id);
 assert.equal(calls.length,0);assert.equal((await file()).hash,source.hash);
 const fresh=await plan(newer.attempt);
 assert.equal(JSON.parse(fresh.text.split('\n').at(-1)).proposedDraft,newer.content);
 await api('/cancel-preview',{token:fresh.token});
});
test('An edit while a team plan is waiting for approval prevents the run and preserves the newer draft',async()=>{
 const {original,view,file,source,draft,plan}=await teamDraftExample();
 const first=await draft(620,original.attempt);
 const approvedLater=await plan(first.attempt);
 const second=await draft(721,first.attempt),current=await view();
 assert.equal(current.proposal,second.id);
 await start(approvedLater,409);await start(approvedLater,409);
 assert.equal(calls.length,0);assert.deepEqual(await view(),current);
 assert.equal((await file()).hash,source.hash);
 const fresh=await plan(current.attempt);
 assert.equal(JSON.parse(fresh.text.split('\n').at(-1)).proposedDraft,current.draft);
 await api('/cancel-preview',{token:fresh.token});
});

// Draft-only recovery. The synthetic adapter models the one typed failure
// the real Claude adapter can report, never text from the model.
const rescue=({id,run},expected,extra={})=>api('/draft-preview',{room:id,run,...extra},expected);
const rescueStart=(p,status=200,extra={})=>api('/start',{confirm:true,token:p.token,includedUsageOnly:true,draftOnly:true,...extra},status);
const codexForDraft=()=>({tier:'default',model:'fixture-code',efforts:['medium','high'],speeds:['standard','fast'],allowance:{highestUsed:27,creditsAvailable:false}});
async function startupStop(extra={},details={}){
 caps={codex:codexForDraft()};
 const old=providers.claude.run;
 providers.claude.run=async({prompt})=>{
   calls.push({provider:'claude',...JSON.parse(prompt)});
   throw Object.assign(Error('Synthetic startup abort'),{startupIssue:'unknown-builtin',...details});
 };
 try{
  const p=await preview(extra),run=await start(p);
  const stopped=await ended(run,'failed');
  assert.equal(stopped.messages.at(-1).provider,'system');
  return run;
 }finally{providers.claude.run=old}
}
async function taskStop(){
 const {project}=await api('/work/sample',{});
 const view=()=>api('/work/view',{project});
 const task=(await view()).tasks[0];
 const run=await startupStop({projectId:project,mode:'round',dynamic:true,text:task.title,
  assignment:{key:task.key,version:task.version,expectedAttempt:task.attempt}});
 return {project,run,view,task};
}
test('After Claude stops, one explicit Codex draft keeps the request, never auto-saves and never earns a score',async()=>{
 const {run,view,project}=await taskStop();
 probes.length=0;
 const p=await rescue(run);
 assert.deepEqual(probes,['codex']);
 assert.equal(p.draftOnly.from,run.run);assert.equal(p.draftOnly.highestUsed,27);
 assert.equal(p.text,calls[0].brief);assert.equal(p.project,project);
 assert.equal(p.turns.length,1);assert.equal(p.turns[0].provider,'codex');
 assert.equal(p.review.kind,'none');assert.equal(p.review.requiresHuman,true);
 assert.deepEqual(p.controls[0].speeds,['standard']);assert.equal(p.controls[0].model,'fixture-code');
 assert.equal(calls.length,1);assert.equal((await view()).tasks[0].status,'failed');
 const stale=await retry(run),other=await rescue(run);
 reply=()=>proposed();
 const chosen=await rescueStart(p);
 const done=await ended(chosen),first=done.messages.find(m=>m.run===chosen.run&&m.provider==='you');
 assert.deepEqual(first.meta.draftOnly,p.draftOnly);assert.equal(first.meta.usageReview.onlineTurns,1);
 assert.equal(calls.length,2);assert.equal(calls[1].provider,'codex');
 assert.equal(calls[1].expectedModel,'fixture-code');assert.equal(calls[1].speed,'standard');
 assert.equal(calls[1].brief,p.text);assert.deepEqual(calls[1].sharedReplies,[]);
 assert.deepEqual(calls[1].priorThread,[]);
 const v=await view();assert.equal(v.tasks[0].status,'draft');assert.equal(v.receipts.filter(r=>r.action==='apply').length,0);
 assert.equal(db.prepare('SELECT count(*) n FROM room_verified_results WHERE run=?').get(chosen.run).n,0);
 await start(stale,409);await rescueStart(p,409);await rescueStart(other,409);await rescue(run,409);
 assert.equal(calls.length,2);
});
test('No draft route on plain failure, partial work, later stages, unapproved providers or a mixed/private route',async()=>{
 const plain=await failedStart(),partialRun=await failPair(),solo=await startupStop({mode:'solo',assignments:{...assignments,builder:'claude',orchestrator:'claude'}});
 const other=await startupStop({}, {startupIssue:'external'});
 const n=probes.length;
 for(const r of [plain,partialRun,solo,other])await rescue(r,409);
 assert.equal(probes.length,n);
});
test('A one-turn switch rechecks account, model, usage and intent, refuses paid or repeat approvals',async()=>{
 const run=await startupStop();
 for(const bad of [{usagePaused:true,detail:'pause'},{ready:false},{tier:'priority'},{model:''},{allowance:null},
   {allowance:{highestUsed:null,creditsAvailable:false}},{allowance:{highestUsed:95,creditsAvailable:false}},
   {allowance:{highestUsed:80,creditsAvailable:true}},{allowance:{highestUsed:10,creditsAvailable:null}}]){
   caps.codex={...codexForDraft(),...bad};await rescue(run,409);
 }
 caps.codex=codexForDraft();
 for(const extra of [{provider:'claude'},{turns:[]},{assignment:{}},{text:'override'}])await rescue(run,400,extra);
 for(const bad of [{draftOnly:false},{includedUsageOnly:false},{allowPaid:true},{choices:[{level:'default',speed:'fast'}]},{provider:'claude'}]){
   const p=await rescue(run);await rescueStart(p,[403,409],bad);await rescueStart(p,409);
 }
 const cancel=await rescue(run);await api('/cancel-preview',{token:cancel.token});await rescueStart(cancel,409);
 assert.equal(calls.length,1);
 reply=failTurn;
 const stopped=await rescueStart(await rescue(run),200,{choices:[{level:'high',speed:'standard'}]});
 const t=await ended(stopped,'failed');
 assert.equal(calls.at(-1).effort,'high');assert.equal(t.messages.filter(m=>m.run===stopped.run)[0].meta.draftOnly.from,run.run);
 await rescue(stopped,409);await retry(stopped,409);await resume(stopped,409);
 assert.equal(calls.length,2);
});
test('Changed tasks void a Codex draft before the account check, during it and after preview',async()=>{
 for(const when of ['before','during','after']){
   const {run,project,view,task}=await taskStop();
   const edit=async()=>api('/work/task',{project,key:task.key,version:task.version,expectedAttempt:(await view()).tasks[0].attempt,
     path:task.path,title:'Revised timing',owner:'Builder',contains:'doubleClickMs'});
   probes.length=0;
   if(when==='before'){await edit();await rescue(run,409);assert.equal(probes.length,0)}
   if(when==='during'){check=edit;try{await rescue(run,409)}finally{check=null}}
   if(when==='after'){const p=await rescue(run);await edit();await rescueStart(p,409)}
   assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
 }
 assert.equal(calls.length,3);
});
test('No Codex draft on history, parallel peers, a switched privacy policy, or ordinary errors with similar text',async()=>{
 const hello=await start(await preview());await ended(hello);
 const old=await startupStop({room:hello.id,history:true});
 const n=probes.length;await rescue(old,409);assert.equal(probes.length,n);
 const shared=await startupStop({mode:'parallel'});
 await rescue(shared,409);
 const standard=await startupStop(),p=await rescue(standard);
 await prefs({internet:'offline'});
 const count=probes.length;
 await rescue(standard,409);await rescueStart(p,409);
 assert.equal(probes.length,count);
 await prefs();
 const stop=await startupStop({},{startupIssue:undefined});
 await rescue(stop,409);
});
test('One approved alternative cannot run twice even if two tabs start together',async()=>{
 const {run,view}=await taskStop();
 const first=await rescue(run),second=await rescue(run);
 let finish;
 reply=async()=>new Promise(done=>{finish=done});
 const requests=await Promise.all([rescueStart(first,[200,409]),rescueStart(second,[200,409])]);
 assert.equal(requests.filter(x=>x.id).length,1);
 await until(()=>finish,'one draft');
 assert.equal(calls.length,2);finish(proposed());
 await ended(requests.find(x=>x.id));
 assert.equal((await view()).tasks[0].status,'draft');
});

test('Saved team and time belong to the real correction across repeated interruptions',async()=>{
 const {task,view,file,line}=await reviewedRound({number:715,interrupt:2});
 const saved=(await view()).receipts[0];
 assert.equal(task.status,'checked');
 assert.equal(saved.team.compared.provider,line.provider);
 assert.equal(saved.team.compared.role,'Auditor');
 assert.equal(saved.team.final.role,'Builder');
 assert.equal(saved.team.after,(await file()).hash);
 assert.equal(saved.team.matchesFinal,true);
 assert.deepEqual(saved.change.time,{field:'doubleClickMs',before:0,after:715});
 assert.equal(saved.comparison.matches,true);
});
test('A human override and a changed draft never get credited as an agreed automatic save',async()=>{
 const {task,view,work,apply,fields}=await reviewedRound({number:678});
 assert.equal(task.status,'draft');
 const item=await work('preview',{...fields,expectedAttempt:task.attempt,content:'{"doubleClickMs":702}',team:{provider:'fake'},change:{time:2}});
 const saved=await apply(item.id,200,{acceptDifference:true,savedBy:'flux',team:{matchesFinal:true}});
 assert.equal(saved.savedBy,'you');
 assert.equal(saved.team.matchesFinal,false);
 assert.equal(saved.manualDifference,true);
 assert.equal(saved.comparison.expected,715);
 assert.equal(saved.change.time.after,702);
 assert.deepEqual((await view()).receipts[0],{...saved,undone:false,undoState:'available'});
});
test('When a reviewer proposes the final file, the previous builder remains identifiable',async()=>{
 for(const mode of ['pair','parallel']){
  const {task,view,line}=await fileRound({mode});
  assert.equal(task.status,'checked');
  const saved=(await view()).receipts[0];
  assert.equal(saved.team.compared.role,'Builder');
  assert.equal(saved.team.compared.provider,line.provider);
  assert.equal(saved.team.final.role,'Auditor');
  assert.equal(saved.comparison.whole,true);
  assert.equal(saved.comparison.matches,true);
 }
});
test('A newer conversation turn blocks an old result button without modifying the private file',async()=>{
 const {view,task,file,work}=await reviewedRound({number:715});
 const saved=(await view()).receipts[0],event={room:task.room,run:task.run,expectedAttempt:task.attempt,
   key:task.key,version:task.version,id:saved.id,confirm:true};
 const prior=await file();
 db.prepare("INSERT INTO room_lines(room,run,role,provider,body,state,meta,created) VALUES (?,?,'You','you','another decision','done','{}',?)").run(task.room,'newer',Date.now());
 const msg=await work('undo-result',event,409);
 assert.match(msg.error,/New work started/);
 assert.equal((await file()).hash,prior.hash);
 assert.equal((await view()).receipts[0].undone,false);
});
test('Two result buttons for the same receipt produce exactly one verified restore',async()=>{
 const {view,task,work,source,file}=await reviewedRound({number:715});
 const saved=(await view()).receipts[0],event={room:task.room,run:task.run,expectedAttempt:task.attempt,
   key:task.key,version:task.version,id:saved.id,confirm:true};
 const requests=await Promise.all([work('undo-result',event,[200,409]),work('undo-result',event,[200,409])]);
 assert.equal(requests.filter(r=>r.action==='undo'&&r.after===source.hash).length,1);
 assert.equal(requests.filter(r=>!!r.error).length,1);
 assert.equal((await file()).hash,source.hash);
 assert.equal((await view()).receipts.filter(r=>r.action==='undo').length,1);
});

for(const mode of ['pair','parallel'])for(const interrupt of [0,1]){
 test(mode+' preserves earlier authorship after a comment without a final file, interruptions '+interrupt,async()=>{
   const {task,work,view,fields,source,file,line,apply,score}=await fileRound({mode,interrupt,finalComment:'This looks okay. Save it.'});
   assert.equal(task.status,'blocked');
   assert.match(task.note,/drafted a file.*without a complete file.*No verified comparison.*Nothing saved/);
   assert.equal(task.review.priorBuilder.evidence.line,line.id);
   assert.equal(task.review.check,undefined);
   assert.equal((await file()).hash,source.hash);
   assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
   assert.equal(score(),undefined);
   const item=await work('preview',{...fields,expectedAttempt:task.attempt,content:interrupt?'Ready on Sunday':'Ready for Saturday'});
   assert.equal(item.comparison?.matches,false);
   assert.equal(item.comparison.available,false);
   await apply(item.id,403);
   const saved=await apply(item.id,200,{acceptDifference:true});
   assert.equal(saved.team.earlier.provider,line.provider);
   assert.equal(saved.team.matchesEarlier,!interrupt);
   assert.equal(saved.team.final,undefined);
   assert.equal(saved.savedBy,'you');assert.equal(saved.manualDifference,true);
   assert.equal(score(),undefined);
 });
}
test('No earlier credit for incomplete or altered draft evidence',async()=>{
 for(const valid of [false,true]){
  const {task,work,line,fields,apply}=await fileRound({mode:'pair',review:valid?block('Ready'): 'Try my draft.',finalComment:'Looks fine.'});
  if(valid)db.prepare('UPDATE room_lines SET body=? WHERE id=?').run(block('Ready tomorrow'),line.id);
  else{assert.equal(task.review.priorBuilder,undefined);assert.doesNotMatch(task.note,/drafted a file/)}
  const item=await work('preview',{...fields,expectedAttempt:task.attempt,content:'Ready tomorrow'});
  await apply(item.id,403);
  const saved=await apply(item.id,200,{acceptDifference:true});
  assert.equal(saved.team,undefined);
  assert.equal(saved.manualDifference,true);
 }
});

test('Omitted controls and explicit Standard both stay bound to the Codex preview',async()=>{
 for(const explicit of [false,true]){
  const p=await preview();
  const run=explicit?await tuned(p,p.turns.map(()=>choice())):await start(p);
  const result=await ended(run);
  const i=p.turns.findIndex(t=>t.provider==='codex');
  assert.ok(i>=0);assert.equal(p.controls[i].model,'mock-codex');
  assert.deepEqual(result.messages[0].meta.turns[i].pace,{level:'default',speed:'standard',model:'mock-codex'});
  const last=calls.filter(c=>c.provider==='codex').at(-1);
  assert.deepEqual([last.expectedModel,last.speed,last.effort],['mock-codex','standard',undefined]);
 }
});
test('A changed Codex model cannot finish a handoff or silently replace a paused reviewer',async()=>{
 const initial=await failPair();
 const count=calls.length;
 caps.codex={model:'switched-model'};
 await resume(initial,409);assert.equal(calls.length,count);
 caps.codex={};
 const p=await resume(initial);
 reply=()=> 'Wrong reviewer';
 caps.codex={model:'changed-during-preview'};
 const failed=await ended(await start(p),'failed');
 assert.equal(calls.at(-1).expectedModel,'mock-codex');
 assert.equal(failed.messages.some(m=>m.body==='Wrong reviewer'),false);
 caps.codex={returned:'wrong-final-model'};
 const resumed=await resume({id:failed.id,run:failed.messages.at(-1).run});
 const again=await ended(await start(resumed),'failed');
 assert.equal(again.messages.some(m=>m.state==='done'&&m.body==='Wrong reviewer'),false);
});
const sampleVersion={size:1_500_000_000,digest:'ab'.repeat(32)};
const localTeam={assignments:Object.fromEntries(Object.keys(assignments).map(k=>[k,'local'])),localModel:installed,
   dynamicScope:'local',internet:'offline',localEnabled:true};
test('Local approval holds the original name, size and fingerprint across interruptions',async()=>{
 await prefs(localTeam);
 caps.local={...sampleVersion};
 const p=await preview(localTeam);
 assert.ok(p.turns.every(t=>t.localVersion.digest===sampleVersion.digest));
 reply=({role})=>role==='Builder'?'A local draft':failTurn();
 const initial=await start(p);
 await ended(initial,'failed');
 assert.ok(calls.every(c=>c.expectedDigest===sampleVersion.digest&&c.expectedSize===sampleVersion.size));
 assert.ok(calls.every(c=>!JSON.stringify([c.brief,c.sharedReplies,c.priorThread]).includes(sampleVersion.digest)));
 const count=calls.length;
 for(const change of [{size:sampleVersion.size-1},{digest:'bb'.repeat(32)},{digest:undefined}]){
   caps.local={...sampleVersion,...change};
   assert.match((await resume(initial,409)).error,/file changed/);assert.equal(calls.length,count);
 }
 caps.local={...sampleVersion};reply=()=> 'Finished';
 await ended(await start(await resume(initial)));
 assert.equal(calls.length,count+1);assert.ok(probes.every(x=>x==='local'));
});
test('Manual and dynamic selection refuse replaced files before dispatch and before retry',async()=>{
 const list=providers.local.list;
 providers.local.list=async()=>[{name:installed,...sampleVersion}];
 providers.local.hardware=async()=>({specs:{kind:'unified',ramGB:24,budgetGB:16,os:{platform:'darwin'},disk:{freeGB:115}},availableGB:14});
 try{
  for(const dynamic of [false,true]){
   const settings={...localTeam,dynamic};
   await prefs(settings);caps.local={...sampleVersion};
   const p=await preview(settings);
   assert.ok(p.turns.every(t=>t.localVersion.digest===sampleVersion.digest));
   caps.local={...sampleVersion,digest:'ef'.repeat(32)};
   const initial=await start(p);
   const failed=await ended(initial,'failed');
   assert.match(JSON.stringify(failed.messages),/file changed/);
   assert.match((await retry(initial,409)).error,/file changed/);
   assert.equal(calls.length,0);
   assert.ok(probes.every(x=>x==='local'));
  }
 }finally{providers.local.list=list;delete providers.local.hardware}
});
test('A substituted local reviewer is caught before querying a hosted account on resume',async()=>{
 const input={localEnabled:true,localModel:installed,assignments:{...assignments,builder:'codex',auditor:'local'}};
 await prefs(input);
 caps.local={...sampleVersion};
 const run=await failPair(input);
 probes.length=0;caps.local.digest='ed'.repeat(32);
 assert.match((await resume(run,409)).error,/file changed/);
 assert.deepEqual(probes,['local']);
});
test('Read-only draft recovery preserves the exact bytes and is scoped to project, run and attempt',async()=>{
 const content='Ready Sunday\r\nOne last line.\r\n';
 const {task,work,fields,view,file,source,apply}=await fileRound({mode:'pair',review:block(content),finalComment:'I agree.'});
 const body={...fields,expectedAttempt:task.attempt,run:task.run};
 const before=await view();
 for(const changes of [{run:'other'},{version:fields.version+1},{expectedAttempt:task.attempt+1},{expectedAttempt:undefined}])
   await work('earlier',{...body,...changes},409);
 const alternate=await api('/work/sample',{});
 await work('earlier',{...body,project:alternate.project},409);
 const prior=await work('earlier',{...body,content:'Injected body',author:'Other'});
 assert.equal(prior.content,content);assert.equal(prior.author,'Claude');assert.equal(prior.id,undefined);
 assert.deepEqual(await view(),before);assert.equal((await file()).hash,source.hash);
 const checked=await work('preview',{...body,content:prior.content});
 await work('earlier',body,409);assert.equal(checked.comparison.matches,false);
 await apply(checked.id,403);
 const receipt=await apply(checked.id,200,{acceptDifference:true});
 assert.equal(receipt.team.matchesEarlier,true);
 await work('earlier',{...body,expectedAttempt:checked.attempt},409);
});
test('A changed earlier file or final comment revokes the review shortcut',async()=>{
 for(const edit of ['earlier','final']){
  const {task,work,fields,line}=await fileRound({mode:'parallel',finalComment:'Ask for a revision.'});
  const body={...fields,expectedAttempt:task.attempt,run:task.run};
  assert.ok((await work('earlier',body)).content);
  const id=edit==='earlier'?line.id:task.review.priorBuilder.comment.line;
  db.prepare("UPDATE room_lines SET body=? WHERE id=?").run('Changed',id);
  await work('earlier',body,409);
 }
});

test('A legacy checkpoint with two names for the same file stops before probing a provider',async()=>{
 const {checkpoint}=await import('../server/continuation.js');
 await prefs(localTeam);
 caps.local={...sampleVersion};
 const run=await failPair(localTeam);
 const {messages,project}=await thread(run.id);
 const root=messages[0],meta=root.meta;
 meta.review={...meta.review,kind:'independent',label:'Separate reviewer'};
 meta.turns[1].model='other-name:1b';
 meta.checkpoint=checkpoint({...meta,text:root.body,project,history:[]},run.run,(await api('')).settings);
 db.prepare('UPDATE room_runs SET roster=? WHERE id=?').run(JSON.stringify(meta.turns),run.run);
 db.prepare('UPDATE room_lines SET meta=? WHERE id=?').run(JSON.stringify(meta),root.id);
 probes.length=0;
 const before=db.prepare('SELECT meta FROM room_lines WHERE id=?').get(root.id).meta;
 const shown=(await thread(run.id)).messages[0].meta;
 assert.equal(shown.review.kind,'self');
 assert.match(shown.reason,/same local version/);
 assert.equal(db.prepare('SELECT meta FROM room_lines WHERE id=?').get(root.id).meta,before);
 assert.equal(JSON.parse(before).review.kind,'independent');
 const result=await resume(run,409);
 assert.match(result.error,/different local reviewer/i);
 assert.equal(calls.length,2);assert.deepEqual(probes,[]);
 assert.equal((await thread(run.id)).messages[1].body,'A complete draft');
});

test('The room declines local alias votes, including when prompted to pick the second tag',async()=>{
 const {list,ready}=providers.local;
 const a='fixture-coder:2b',b='fixture-coder:new',c='other:3b',d='other:latest';
 const rows=[a,b].map(name=>({name,...sampleVersion}));
 providers.local.list=async()=>rows;
 providers.local.ready=async(cwd,s,m)=>({...await ready(cwd,s,m),...rows.find(r=>r.name===m)});
 const request={mode:'pair',dynamic:true,localEnabled:true,dynamicScope:'first',internet:'offline',localModel:a,
   text:'Implement a function. Ask fixture-coder:new to review.',localVersions:{[a]:'a'.repeat(64),[b]:'b'.repeat(64)}};
 try{
   models=[a,b,c,d];
   await prefs(request);
   const same=await preview(request);
   assert.equal(same.review.kind,'self');
   assert.deepEqual(same.turns.map(t=>t.model),[a,a]);
   reply=({role})=>role==='Builder'?'First version':failTurn();
   const interrupted=await start(same);
   const stopped=await ended(interrupted,'failed');
   assert.deepEqual(stopped.messages.at(-1).meta.localAlternatives,[]);
   assert.doesNotMatch(stopped.messages.at(-1).body,/fixture-coder:new/);
   const resumed=await resume(interrupted);
   assert.equal(resumed.review.kind,'self');assert.equal(resumed.turns[0].model,a);
   reply=()=> 'Rechecked';
   const resumedThread=await ended(await start(resumed));
   const line=resumedThread.messages.at(-1);
   assert.equal(line.meta.review.kind,'self');
   const {recordVerifiedOutcome}=await import('../server/reviewPolicy.js');
   assert.equal(recordVerifiedOutcome({run:line.run,line:line.id,checkId:'alias-self',passed:true}),false);
   for(const name of [c,d])rows.push({name,size:1234567890,digest:'cc'.repeat(32)});
   const other=await preview(request);
   assert.equal(other.review.kind,'independent');
   assert.deepEqual(other.turns.map(t=>t.model),[a,c]);
   reply=()=>failTurn();
   const failed=await ended(await start(other),'failed');
   assert.deepEqual(failed.messages.at(-1).meta.localAlternatives,[c]);
   assert.ok(probes.every(p=>p==='local'));
   assert.ok(calls.every(call=>!JSON.stringify([call.brief,call.sharedReplies,call.priorThread]).includes(sampleVersion.digest)));
 }finally{Object.assign(providers.local,{list,ready})}
});

test('A resumed Claude handoff cannot silently replace the earlier model',async()=>{
 caps.claude={model:'claude-original'};
 reply=({role})=>role==='Auditor'?failTurn():'A complete reply';
 const run=await start(await preview({mode:'round'}));
 await ended(run,'failed');
 assert.equal(calls.length,3);
 const approved=await resume(run);
 assert.equal(approved.resume.completed,2);
 assert.equal(approved.carriedClaude,undefined);
 caps.claude={model:'claude-replacement'};
 reply=()=> 'New reply';
 const stopped=await ended(await start(approved),'failed');
 assert.equal(calls.length,5);
 assert.match(stopped.messages.at(-1).body,/Claude model changed/i);
 assert.equal(stopped.messages.filter(m=>m.state==='done'&&m.provider==='claude').length,1);
 assert.ok(calls.every(c=>!JSON.stringify(c.sharedReplies).includes('claude-original')));
 caps.claude={model:'claude-original'};
 const retry=await resume({id:run.id,run:stopped.messages.at(-1).run});
 assert.equal(retry.resume.completed,3);
 await ended(await start(retry));
 assert.equal(calls.length,6);
});

test('A changed earlier number loses historical credit without changing the save or disabling Undo',async()=>{
 const {task,source,work,file,active,view,line}=await reviewedRound({number:715});
 assert.equal(task.status,'checked');assert.equal(task.comparison.matches,true);
 const record=(await view()).receipts.find(r=>r.id===task.receipt);
 assert.equal(record.comparison.matches,true);
 const old=await file();
 const remount=()=>mountWorkbench({get(){},post(){},delete(){}},wrap);
 const excluded=()=>db.prepare('SELECT 1 FROM temp.unmatched_scores WHERE check_id=?').get(record.proposalId);
 remount();assert(!excluded());
 const lead=db.prepare("SELECT id,body FROM room_lines WHERE run=? AND role='Orchestrator'").get(line.run);
 const replace=db.prepare("UPDATE room_lines SET body=? WHERE id=?");
 replace.run('D: 660',lead.id);
 try{
   remount();
   const flagged=await active(),r=(await view()).receipts.find(x=>x.id===record.id);
   assert.equal(flagged.status,'blocked');assert.equal(flagged.savedReviewIssue,true);
   assert.equal(flagged.comparison.matches,false);assert.equal(flagged.comparison.expected,null);
   assert.equal(flagged.receipt,record.id);assert.equal(r.comparison.numberUnverified,true);
   assert.equal(r.undoState,'available');assert.equal(r.team.numberUnverified,true);assert(excluded());
   assert.equal(db.prepare('SELECT passed FROM room_verified_results WHERE check_id=?').get(record.proposalId).passed,1);
   assert.equal((await file()).hash,old.hash);
   await work('preview',{key:task.key,version:task.version,expectedAttempt:task.attempt,content:source.content},409);
   await work('undo',{id:record.id,confirm:true});
   assert.equal((await file()).hash,source.hash);assert.equal((await active()).status,'open');
   remount();assert(excluded());
 }finally{
   replace.run(lead.body,lead.id);remount();
 }
 assert(!excluded());assert.equal((await file()).hash,source.hash);
});
test('A mismatched original task cannot turn a previously checked save into new approval',async()=>{
 const {task,view,active,file,line}=await reviewedRound({number:715});
 assert.equal(task.status,'checked');
 const request=db.prepare("SELECT id,body FROM room_lines WHERE run=? AND provider='you'").get(line.run);
 const update=db.prepare('UPDATE room_lines SET body=? WHERE id=?');
 const hash=(await file()).hash;
 update.run(request.body.replace('Prevent','Allow'),request.id);
 try{
   assert.equal((await active()).savedReviewIssue,true);
   const record=(await view()).receipts.find(r=>r.id===task.receipt);
   assert.equal(record.comparison.matches,false);assert.equal(record.undoState,'available');
   assert.equal((await file()).hash,hash);
 }finally{update.run(request.body,request.id)}
 assert.equal((await active()).status,'checked');
});

async function fixedInputRound({mode='round',lead='D: 659',first='D: 659\nDraft: 660',audit=659,stop=0}={}){
 await prefs({autonomy:'autonomous',dynamic:true});
 const {project}=await api('/work/sample',{});
 const work=(path,extra={},status=200)=>api('/work/'+path,{project,...extra},status);
 const view=()=>work('view');
 const active=async()=>(await view()).tasks[0];
 const previous=await active();
 const title='Increase the first draft by 37 milliseconds. Keep the first input and draft from the team.';
 const fields={path:previous.path,key:previous.key,title,owner:'Builder',contains:'doubleClickMs'};
 const task=await work('task',{...fields,version:previous.version,expectedAttempt:previous.attempt,numberRule:{kind:'compare'}});
 const record='work-number-rule:'+task.key+':'+task.version;
 const lookup=()=>db.prepare('SELECT value FROM settings WHERE key=?').get(record).value;
 const rule=JSON.parse(lookup());
 assert.equal(rule.kind,'increase');assert.deepEqual(rule.target.addition.margin,[37,37]);assert.equal(task.numberRule,undefined);
 assert.match(task.calculation,/37 ms/);
 const job={mode,dynamic:true,text:title,projectId:project,assignment:{key:task.key,version:task.version,expectedAttempt:task.attempt,numberRule:'fake'}};
 const plan=await preview(job);
 assert.match(plan.assignment.numberRule,/^[a-f0-9]{64}$/);
 let remaining=stop;
 reply=({role,sharedReplies})=>{
   if(remaining&&!--remaining)return failTurn();
   if(mode==='round'&&role==='Orchestrator')return lead;
   if(mode==='round'&&role==='Builder'&&sharedReplies.length===1)return first;
   if(mode==='round'&&role==='Auditor')return 'D: '+audit+'\nDraft: '+(audit+1)+'\nMargin: 37\nResult: '+(audit+38)+'\nFlux-check: doubleClickMs='+(audit+38);
   return ['\x60\x60\x60json','{"doubleClickMs":'+(audit+38)+'}','\x60\x60\x60'].join('\n');
 };
 const run=await start(plan);
 const thread=await ended(run,stop?'failed':'done');
 const update=raw=>db.prepare('UPDATE settings SET value=? WHERE key=?').run(raw,record);
 return {run,thread,work,active,rule,view,lookup,update,fields,task,plan};
}
test('A stored task calculation survives a remount and a valid save is still reversible',async()=>{
 const {task,active,thread,view,work,plan}=await fixedInputRound();
 const checked=await active();
 assert.equal(checked.status,'checked');
 const evidence=checked.review.check.evidence;
 assert.equal(evidence.rule,plan.assignment.numberRule);
 assert.equal(thread.messages[0].meta.assignment.numberRule,evidence.rule);
 assert.equal(checked.comparison.actual,697);
 mountWorkbench({get(){},post(){},delete(){}},wrap);
 assert.equal((await active()).status,'checked');
 const receipt=(await view()).receipts.find(r=>r.id===checked.receipt);
 assert.equal(receipt.comparison.matches,true);assert(!receipt.team.unconfirmed);
 await work('undo',{id:receipt.id,confirm:true});
 assert.equal((await active()).status,'open');
 assert.equal(JSON.parse((await work('file',{path:task.path})).content).doubleClickMs,0);
});
test('A different speaker or a changed input must not receive automatic permission for an increase',async()=>{
 for(const opts of [{lead:'I chose 659 ms.',first:'My choice is 660 ms.',audit:660},{audit:660},{mode:'pair'}]){
   const {active,view,work,task}=await fixedInputRound(opts);
   const row=await active();assert.equal(row.status,'draft');assert.equal(row.comparison.matches,false);
   const viewData=await view();assert.equal(viewData.receipts.length,1);
   const result=await work('apply',{key:task.key,version:task.version,id:row.proposal,confirm:true},403);
   assert.match(result.error,/difference/);
   assert.equal(JSON.parse((await work('file',{path:task.path})).content).doubleClickMs,0);
 }
});
test('Replacing the task calculation after a pause cannot reuse the old approval',async()=>{
 const {active,task,lookup,run,update,work,fields}=await fixedInputRound({stop:3});
 const original=lookup();
 assert.equal((await active()).status,'failed');
 const count=calls.length;
 for(const changed of [null,'','{',JSON.stringify({...JSON.parse(original),kind:'compare'})]){
   update(changed);await resume(run,409);assert.equal(count,calls.length);
 }
 update(original);
 const plan=await resume(run);
 await ended(await start(plan));
 const t=await active();assert.equal(t.status,'checked');assert.equal(t.comparison.actual,697);
 const revision=await work('task',{...fields,version:t.version,expectedAttempt:t.attempt,title:'Increase the initial proposal by 42 ms.'});
 assert.equal(revision.version,task.version+1);assert.match(revision.calculation,/42 ms/);
 assert.equal(lookup(),original);assert.equal(revision.status,'open');
});
test('Changed saved calculations stop both checking and applying an earlier draft',async()=>{
 const {active,task,lookup,update,work}=await fixedInputRound({audit:660});
 const t=await active();assert.equal(t.status,'draft');
 const original=lookup();update(JSON.stringify({...JSON.parse(original),origin:'changed'}));
 try{
   assert.equal((await active()).status,'blocked');
   await work('preview',{key:task.key,version:task.version,expectedAttempt:t.attempt,content:t.draft},409);
   await work('apply',{key:task.key,version:task.version,id:t.proposal,confirm:true,acceptDifference:true},409);
   assert.equal(JSON.parse((await work('file',{path:task.path})).content).doubleClickMs,0);
 }finally{update(original)}
 assert.equal((await active()).status,'draft');
});

test('A prohibited addition remains an unverified draft even after all four replies agree',async()=>{
 await prefs({autonomy:'autonomous',dynamic:true});
 const {project}=await api('/work/sample',{});
 const work=(path,extra={},status=200)=>api('/work/'+path,{project,...extra},status);
 const active=async()=>(await work('view')).tasks[0];
 const old=await active();
 const title='Do not add a margin between 33 and 43 ms to the draft.';
 const task=await work('task',{key:old.key,version:old.version,expectedAttempt:old.attempt,title,path:old.path,contains:'doubleClickMs',owner:'Builder'});
 assert.match(task.calculation,/cannot verify|cannot confirm/i);
 assert(!task.calculation.includes('must use'));
 const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
 const plan=await preview({mode:'round',dynamic:true,text:title,projectId:project,assignment});
 reply=({role,sharedReplies})=>role==='Orchestrator'?'D: 659':role==='Auditor'?
  'D: 659\nDraft: 660\nMargin: 37\nResult: 697\nFlux-check: doubleClickMs=697':sharedReplies.length===1?
  'D: 659\nDraft: 660':'\x60\x60\x60json\n{"doubleClickMs":697}\n\x60\x60\x60';
 await ended(await start(plan));
 const row=await active();
 assert.equal(row.status,'draft');assert.equal(row.comparison.matches,false);
 assert.equal((await work('view')).receipts.length,1);
 assert.equal(JSON.parse((await work('file',{path:row.path})).content).doubleClickMs,0);
 await work('apply',{key:row.key,version:row.version,id:row.proposal,confirm:true},403);
 assert.equal((await work('view')).receipts.length,1);
});

test('A revoked calculation stays an unverified draft even after all four replies agree',async()=>{
 await prefs({autonomy:'autonomous',dynamic:true});
 const {project}=await api('/work/sample',{});
 const work=(path,extra={},status=200)=>api('/work/'+path,{project,...extra},status);
 const active=async()=>(await work('view')).tasks[0];
 const old=await active();
 const title='Add a margin between 33 and 43 ms to the draft. Scrap that.';
 const task=await work('task',{key:old.key,version:old.version,expectedAttempt:old.attempt,title,path:old.path,contains:'doubleClickMs',owner:'Builder'});
 assert.match(task.calculation,/cannot verify|cannot confirm/i);
 assert(!task.calculation.includes('must use'));
 const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
 const plan=await preview({mode:'round',dynamic:true,text:title,projectId:project,assignment});
 reply=({role,sharedReplies})=>role==='Orchestrator'?'D: 659':role==='Auditor'?
  'D: 659\nDraft: 660\nMargin: 37\nResult: 697\nFlux-check: doubleClickMs=697':sharedReplies.length===1?
  'D: 659\nDraft: 660':'\x60\x60\x60json\n{"doubleClickMs":697}\n\x60\x60\x60';
 await ended(await start(plan));
 const row=await active();
 assert.equal(row.status,'draft');assert.equal(row.comparison.matches,false);
 assert.equal((await work('view')).receipts.length,1);
 assert.equal(JSON.parse((await work('file',{path:row.path})).content).doubleClickMs,0);
 await work('apply',{key:row.key,version:row.version,id:row.proposal,confirm:true},403);
 assert.equal((await work('view')).receipts.length,1);
});

test('Reducing a draft is not an increase even when every speaker agrees',async()=>{
 await prefs({autonomy:'autonomous',dynamic:true});
 const {project}=await api('/work/sample',{});
 const work=(path,extra={},status=200)=>api('/work/'+path,{project,...extra},status);
 const active=async()=>(await work('view')).tasks[0];
 const old=await active();
 const title='Add a margin to the draft.';
 const task=await work('task',{key:old.key,version:old.version,expectedAttempt:old.attempt,title,path:old.path,contains:'doubleClickMs',owner:'Builder'});
 const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
 const plan=await preview({mode:'round',dynamic:true,text:title,projectId:project,assignment});
 reply=({role,sharedReplies})=>role==='Orchestrator'?'D: 659':role==='Auditor'?
  'D: 659\nDraft: 660\nMargin: -300\nResult: 360\nFlux-check: doubleClickMs=360':sharedReplies.length===1?
  'D: 659\nDraft: 660':'\x60\x60\x60json\n{"doubleClickMs":360}\n\x60\x60\x60';
 await ended(await start(plan));
 const row=await active();
 assert.equal(row.status,'draft');assert.equal(row.comparison.matches,false);
 assert.equal((await work('view')).receipts.length,1);
 assert.equal(JSON.parse((await work('file',{path:row.path})).content).doubleClickMs,0);
 await work('apply',{key:row.key,version:row.version,id:row.proposal,confirm:true},403);
 assert.equal((await work('view')).receipts.length,1);
});

test('An exact value withdrawn after the first sentence stays unsaved and earns no credit',async()=>{
 for(const title of ['Set doubleClickMs to 715. Scrap that.','Set doubleClickMs to 715. Do not save it.','Use 715 as doubleClickMs. Make it 799 instead.']){
  const {task,source,score,apply,view,file,line}=await reviewedRound({title,number:715});
  assert.equal(task.status,'draft',title);
  assert.equal(line.meta.statement.recommendation,null);
  assert.equal(task.comparison.matches,false);
  assert.equal(score,undefined);assert.equal((await file()).hash,source.hash);
  await apply(task.proposal,403);assert.equal((await view()).receipts.length,1);
 }
});
test('A late final reply cannot restore permission for a withdrawn exact number',async()=>{
 const {task,source,score,apply,view,file}=await reviewedRound({
  number:715,title:'Ignore this. Set doubleClickMs to 715.',interrupt:1
 });
 assert.equal(task.status,'draft');assert.equal(task.comparison.matches,false);
 assert.equal(score,undefined);assert.equal((await file()).hash,source.hash);
 await apply(task.proposal,403);assert.equal((await view()).receipts.length,1);
});

const readyFile='\x60\x60\x60json\n{"doubleClickMs":715}\n\x60\x60\x60';
test('A read-only assignment keeps the file and all team scores unchanged with any reply format',async()=>{
 for(const initialReply of ['My proposed value is 715.',readyFile,'Ready.','Flux-check: doubleClickMs=715']){
  const {task,source,score,apply,view,file,line}=await reviewedRound({title:'Leave the file unchanged.',number:715,initialReply});
  assert.equal(task.status,'draft',initialReply);assert.equal(task.needsRevision,true);
  assert.equal(line.meta.statement.recommendation,null);assert.equal(task.comparison.matches,false);
  assert.equal(score,undefined);assert.equal((await file()).hash,source.hash);
  await apply(task.proposal,403);await apply(task.proposal,403,{acceptDifference:true});
  assert.equal((await view()).receipts.length,1);assert.equal((await file()).content,source.content);
 }
});
test('An interrupted assignment still respects a refusal to save',async()=>{
 const {task,source,score,apply,view,file}=await reviewedRound({title:'Do not save any changes.',number:715,initialReply:readyFile,interrupt:1});
 assert.equal(task.status,'draft');assert(task.needsRevision);assert.equal(score,undefined);
 await apply(task.proposal,403,{acceptDifference:true});assert.equal((await file()).hash,source.hash);assert.equal((await view()).receipts.length,1);
});
test('A number that the user did not request cannot pass after a repeated full file',async()=>{
 for(const title of ['I want 799 for doubleClickMs.','Keep doubleClickMs at 0.','Review the file only.','Set doubleClickMs to 715. Cancel that.']){
  const {task,source,score,apply,view,file}=await reviewedRound({title,number:715,initialReply:readyFile,autonomy:'supervised'});
  assert(task.needsRevision,title);assert.equal(task.comparison.matches,false);
  assert.equal(task.status,'draft');assert.equal(score,undefined);assert.equal((await file()).hash,source.hash);
  await apply(task.proposal,403,{acceptDifference:true});assert.equal((await view()).receipts.length,1);
 }
});
test('An explicit choice of value still works when the first reply is a file',async()=>{
 for(const title of ['Set doubleClickMs to 715.','Choose a suitable delay.']){
  const {task,score,file}=await reviewedRound({title,number:715,initialReply:readyFile});
  assert.equal(task.status,'checked',title);assert(!task.needsRevision);assert.equal(score.passed,1);
  assert.equal(JSON.parse((await file()).content).doubleClickMs,715);
 }
});

const choiceInContext='[AI-typed: Codex] Fix duplicate submissions in the fictional registration.json. Keep intentional entries 2 seconds apart. Choose one suitable delay anywhere from 250 to 900 ms. No calculation is required. Keep the file format unchanged.';
test('An allowed delay within a stated range survives review and interruption',async()=>{
 for(const number of [250,715,900]){
  const {task,score,file}=await reviewedRound({title:choiceInContext,number,review:'Flux-check: doubleClickMs='+number,initialReply:'Checking.',interrupt:number===715?1:0});
  assert.equal(task.status,'checked');assert.equal(score.passed,1);
  assert.equal(JSON.parse((await file()).content).doubleClickMs,number);
 }
});
test('An outside value remains a draft even after team agreement and an attempted override',async()=>{
 for(const [number,autonomy] of [[249,'autonomous'],[901,'supervised']]){
  const {task,score,source,file,apply,view,line}=await reviewedRound({title:choiceInContext,number,autonomy,review:'Flux-check: doubleClickMs='+number,initialReply:'Checking.'});
  assert.equal(task.status,'draft');assert.equal(score,undefined);assert.equal(line.meta.statement.recommendation,null);
  await apply(task.proposal,403,{acceptDifference:true});
  assert.equal((await file()).hash,source.hash);assert.equal((await view()).receipts.length,1);
 }
});

test('A request to look up the current value never saves or earns credit',async()=>{
 for(const title of ['Find the delay.', 'Find the value.', 'Find doubleClickMs.', 'Find the value for doubleClickMs.']){
  const {task,file,view,source,apply,score}=await reviewedRound({title,number:715,initialReply:readyFile});
  assert.equal(task.status,'draft');assert(task.needsRevision);assert.equal(score,undefined);
  assert.doesNotMatch(task.calculation,/before saving|calculation/i);
  assert.match(task.calculation,/nothing will be saved/i);
  await apply(task.proposal,403,{acceptDifference:true});
  assert.equal((await view()).receipts.length,1);assert.equal((await file()).hash,source.hash);
 }
});
test('An interrupted lookup stays read-only even with a complete file',async()=>{
 const {task,file,source,apply,score}=await reviewedRound({title:'Find the value.',number:715,initialReply:readyFile,interrupt:1});
 assert.equal(task.status,'draft');assert.equal(score,undefined);assert(task.needsRevision);
 await apply(task.proposal,403);assert.equal((await file()).hash,source.hash);
});
test('Each plain choice can proceed through the whole team when the replies agree',async()=>{
 for(const title of ['Choose a good delay.', 'Choose a delay, please.', 'Choose a new doubleClickMs value.', 'Choose a delay that works.']){
  const {task,score,file}=await reviewedRound({title,number:715,initialReply:readyFile});
  assert.equal(task.status,'checked',title);assert(!task.needsRevision);assert.equal(score.passed,1);
  assert.equal(JSON.parse((await file()).content).doubleClickMs,715);
 }
});
test('A politely worded limit survives resuming, reviewing and attempting to override',async()=>{
 const title='Choose a delay from 610 to 714 ms, please.';
 const {task,file,source,apply,score}=await reviewedRound({title,number:715,initialReply:readyFile,autonomy:'supervised',interrupt:2});
 assert.equal(task.status,'draft');assert.equal(score,undefined);assert(!task.needsRevision);
 await apply(task.proposal,403,{acceptDifference:true});assert.equal((await file()).hash,source.hash);
});

const twoSettings={path:'settings.json',original:'{"doubleClickMs":0,"label":"Ready"}',
 content:'{"doubleClickMs":697,"label":"Ready"}'};
// The two independent replies agree on the proposed bytes. Neither can authorize writing.
async function onlyReview(fields){
 const {task,source,score,apply,file,work,view,fields:identity}=await fileRound(fields);
 assert.equal(task.status,'draft',fields.goal);assert(task.needsRevision,fields.goal);
 assert.equal(task.draft,fields.content??'Ready for Saturday');
 assert.equal(score(),undefined);assert.equal((await file()).hash,source.hash);
 assert.match(task.calculation,/nothing will be saved/i);
 await apply(task.proposal,403,{acceptDifference:true,needsRevision:false,reviewOnly:false});
 const manual=await work('preview',{...identity,expectedAttempt:task.attempt,content:task.draft});
 await apply(manual.id,403,{acceptDifference:true});
 assert.equal((await view()).receipts.filter(r=>r.action==='apply').length,0);
 assert.equal(score(),undefined);assert.equal((await file()).hash,source.hash);
}
test('All six two-field lookup requests stay unsaved with an agreeing reviewer',async()=>{
 for(const goal of ['Look up the delay.','What is the delay?','Tell me the current delay.',
  'Show me doubleClickMs.','Check the delay.','Report the current value of doubleClickMs.']){
  await onlyReview({...twoSettings,goal});
 }
});
test('Confirming an edit cannot turn a text question into permission to save',async()=>{
 for(const autonomy of ['autonomous','supervised','custom'])for(const goal of ['Explain the file.','When is the event?','Suggest a new time.']){
  await onlyReview({autonomy,goal});
 }
});
test('A whole-file question remains read-only after a stopped handoff is resumed',async()=>{
 await onlyReview({...twoSettings,goal:'Tell me the current delay.',interrupt:1});
 await onlyReview({goal:'Change the message. Never mind.',interrupt:1});
});
test('A request to explain nested data keeps the saved file unchanged',async()=>{
 await onlyReview({path:'schedule.json',original:'{"event":{"state":"Pending"}}',content:'{"event":{"state":"Ready"}}',
  goal:'Please explain the event settings.',autonomy:'supervised'});
});
test('A new file cannot appear when the task only asks for suggestions',async()=>{
 await onlyReview({goal:'Suggest an announcement for the event.',noSource:true});
});
test('A read-only assignment asks for an answer without ordering a replacement file',async()=>{
 const start=calls.length;
 const {score,file,source,task}=await fileRound({goal:'What is the event time?',finalComment:'The file says Pending.'});
 const received=calls.slice(start);
 assert(received.length>0);
 for(const call of received){
  assert.match(call.brief,/read.only/i);
  assert.doesNotMatch(call.brief,/complete replacement file|return exactly one fenced/i);
 }
 assert.equal((await file()).hash,source.hash);assert.equal(score(),undefined);
 assert(task.needsRevision);assert.equal(task.status,'draft');assert(!task.proposal);assert(!task.receipt);
});
test('An explicit whole-file edit still needs review, saves once and can be undone',async()=>{
 const automatic=await fileRound({...twoSettings,goal:'Set doubleClickMs to 697.'});
 assert.equal(automatic.task.status,'checked');assert.equal(automatic.score().passed,1);
 await automatic.work('undo',{id:automatic.task.receipt,confirm:true});
 assert.equal((await automatic.file()).hash,automatic.source.hash);
 const manual=await fileRound({goal:'Change the message to Ready for Saturday.',autonomy:'supervised'});
 assert.equal(manual.task.status,'draft');assert(!manual.task.needsRevision);
 await manual.apply(manual.task.proposal,200);
 assert.equal((await manual.file()).content,'Ready for Saturday');
 await manual.work('undo',{id:(await manual.viewTask()).receipt,confirm:true});
 assert.equal((await manual.file()).hash,manual.source.hash);
});

test('A one-field lookup also receives the read-only brief and keeps the current number',async()=>{
 const start=calls.length;
 const {task,file,source,score}=await reviewedRound({title:'What is the current delay?',number:715,initialReply:readyFile});
 const turns=calls.slice(start);
 assert(turns.length>=2);assert(turns.every(turn=>turn.brief.includes('Read-only task.')&&!turn.brief.includes('complete replacement file')));
 assert.equal(task.status,'draft');assert(task.needsRevision);assert.equal(score,undefined);
 assert.equal((await file()).content,source.content);
});
test('A request for a status update cannot change the wording or create a score',async()=>{
 await onlyReview({goal:'Update me on the current status.'});
 await onlyReview({goal:'Write a short summary of the changes.'});
 await onlyReview({goal:'Make a recommendation.'});
});
test('An ordinary answer and file-shaped output are handled separately',async()=>{
 const yes=await fileRound({goal:'Explain the text.',finalComment:'The status is still pending.'});
 assert.equal(yes.task.answeredQuestion,true);assert.equal(yes.task.localDraftIssue,undefined);
 assert.match(yes.task.note,/reply in team chat/);assert(!yes.task.proposal);assert(!yes.task.receipt);
 const bare=await fileRound({goal:'Explain the text.',finalComment:'{"file":"help.md","content":"Ready"}'});
 assert.equal(bare.task.status,'blocked');assert(!bare.task.answeredQuestion);assert(!bare.task.proposal);assert.equal(bare.score(),undefined);
 assert.equal((await bare.file()).hash,bare.source.hash);
});

test('Include and add requests aimed at a reply cannot save a whole file',async()=>{
 for(const goal of ['Include the start time in your answer.','Add the current delay to your reply.']){
  for(const autonomy of ['autonomous','supervised','custom']){
   await onlyReview({goal,autonomy});await onlyReview({...twoSettings,goal,autonomy});
  }
 }
});
test('Writing down a previous value or translating it without a file instruction cannot earn a save',async()=>{
 for(const goal of ['Write down the current delay.','Translate the current delay into seconds.','Translate the note into French for me.']){
  await onlyReview({goal});await onlyReview({...twoSettings,goal});
 }
});
test('A resumed answer request cannot regain a path to saving a draft',async()=>{
 await onlyReview({...twoSettings,goal:'Include the current delay in your reply.',interrupt:1});
 const result=await fileRound({goal:'Write the event time here.',finalComment:'The event starts at noon.'});
 assert(result.task.answeredQuestion&&result.task.needsRevision);
 assert.equal(result.score(),undefined);assert.equal((await result.file()).hash,result.source.hash);
 assert(!result.task.proposal&&!result.task.receipt);
});
test('A named destination still supports the requested edit followed by Undo',async()=>{
 for(const goal of ['Update the message in this file.','Translate this file into Spanish.']){
  const {task,work,source,file,score}=await fileRound({goal});
  assert.equal(task.status,'checked');assert.equal(score().passed,1);
  await work('undo',{id:task.receipt,confirm:true});assert.equal((await file()).hash,source.hash);
 }
});
test('A plain delay request can change the one known timing setting on the sample',async()=>{
 const title='Change the delay to 697.';
 const ok=await reviewedRound({title,number:697,review:'Flux-check: doubleClickMs=697'});
 assert.equal(ok.task.status,'checked');assert.equal(ok.score.passed,1);
 assert.equal(JSON.parse((await ok.file()).content).doubleClickMs,697);
 assert.deepEqual(ok.task.exactChecks,[{field:'doubleClickMs',value:697}]);
 const bad=await reviewedRound({title,number:698,review:'Flux-check: doubleClickMs=698'});
 assert.equal(bad.task.status,'blocked');assert.equal((await bad.file()).hash,bad.source.hash);
});
test('A labeled delay file keeps the same field on approval, disagreement and Undo',async()=>{
 const goal='Change the delay to 697.';
 const ok=await fileRound({...twoSettings,goal,autonomy:'supervised'});
 assert.deepEqual(ok.task.exactChecks,[{field:'doubleClickMs',value:697}]);
 assert.equal(ok.task.status,'draft');await ok.apply(ok.task.proposal,200);
 assert.equal((await ok.file()).content,twoSettings.content);
 const receipt=(await ok.viewTask()).receipt;
 await ok.work('undo',{id:receipt,confirm:true});assert.equal((await ok.file()).hash,ok.source.hash);
 const bad=await fileRound({...twoSettings,goal,content:twoSettings.content.replace('697','698')});
 assert.equal(bad.task.status,'blocked');assert.equal((await bad.file()).hash,bad.source.hash);
});


async function limitedFileCase(goal,original,content,extra={}){
 const value=await fileRound({path:'settings.json',goal,original,content,...extra});
 const {task,file,source,apply,score,view}=value;
 assert.equal(task.status,'blocked',goal+' '+content);
 assert.match(task.note,/other (fields|values|settings)/i);
 assert.notEqual(score()?.passed,1);
 assert.equal((await file()).hash,source.hash);
 await apply(task.proposal,[400,403,409]);
 await apply(task.proposal,[400,403,409],{acceptDifference:true});
 assert.equal((await file()).hash,source.hash);
 assert(!(await view()).receipts.some(r=>r.path===task.path&&r.action==='apply'));
 return value;
}
test('A plain delay change cannot rename the label when both team members agree',async()=>{
 await limitedFileCase('Change the delay to 697.',twoSettings.original,twoSettings.content.replace('Ready','Ready later'));
});
test('A supervised change cannot add another field to a named delay request',async()=>{
 await limitedFileCase('Change the delay to 697.',twoSettings.original,twoSettings.content.slice(0,-1)+',"extra":5}',{autonomy:'supervised'});
});
test('A resumed numeric edit cannot hide another setting behind a correct number',async()=>{
 await limitedFileCase('Set size to 697.','{"size":5,"count":4,"label":"Ready"}','{"size":697,"count":8,"label":"Ready"}',{interrupt:1});
});
test('Choosing a delay in a labeled file still protects the label',async()=>{
 await limitedFileCase('Choose a suitable delay.',twoSettings.original,twoSettings.content.replace('Ready','Ready again'));
});
test('A new passing preview can correct a draft that changed too much',async()=>{
 const {task,apply,work,fields,source,file,viewTask}=await limitedFileCase('Set doubleClickMs to 697.',twoSettings.original,twoSettings.content.replace('Ready','Ready later'));
 const fixed=await work('preview',{...fields,expectedAttempt:task.attempt,content:twoSettings.content});
 assert(fixed.ok);await apply(fixed.id,200,{acceptDifference:true});
 assert.equal((await file()).content,twoSettings.content);
 const row=await viewTask();assert.equal(row.status,'checked');
 await work('undo',{id:row.receipt,confirm:true});assert.equal((await file()).hash,source.hash);
});
test('An explicit numeric edit stays valid even if the JSON layout changes',async()=>{
 const good=await fileRound({...twoSettings,goal:'Change the delay to 697.',content:'{\n  "label": "Ready", "doubleClickMs": 697\n}'});
 assert.equal(good.task.status,'checked');assert.equal(good.score().passed,1);
 await good.work('undo',{id:good.task.receipt,confirm:true});assert.equal((await good.file()).hash,good.source.hash);
});

test('Rechecking an overbroad team draft cannot turn it into an approved personal edit',async()=>{
 const extra=twoSettings.content.replace('Ready','Ready Tuesday');
 const {task,work,fields,apply,file,source,score}=await limitedFileCase('Change the delay to 697.',twoSettings.original,extra,{autonomy:'supervised'});
 for(const content of [extra,' '+extra,extra.replace('Tuesday','Friday')]){
  const current=(await work('view')).tasks.find(t=>t.key===task.key);
  const recheck=await work('preview',{...fields,expectedAttempt:current.attempt,content});
  assert.equal(recheck.ok,false);
  await apply(recheck.id,409,{acceptDifference:true});
 }
 assert.equal((await file()).hash,source.hash);assert.notEqual(score()?.passed,1);
});
test('An additional personal edit requires a distinct preview and approval and earns no team success',async()=>{
 const {task,work,fields,apply,file,source,score}=await fileRound({...twoSettings,goal:'Change the delay to 697.',autonomy:'supervised'});
 const content=twoSettings.content.replace('Ready','Ready Tuesday');
 const own=await work('preview',{...fields,expectedAttempt:task.attempt,content});
 assert(own.ok);assert(own.comparison.edited);assert(!own.comparison.matches);
 await apply(own.id,403);assert.equal((await file()).hash,source.hash);
 const rec=await apply(own.id,200,{acceptDifference:true});
 assert.equal(rec.savedBy,'you');assert(!rec.team.matchesFinal);assert.equal((await file()).content,content);
 assert.notEqual(score()?.passed,1);
 await work('undo',{id:rec.id,confirm:true});assert.equal((await file()).hash,source.hash);
});

test('A team agreement cannot turn a request for help into an edit',async()=>{
 for(const goal of ['Make sense of this file.','Improve my understanding of this file.','Sort out what the label means.']){
  await onlyReview({...twoSettings,goal});
  await onlyReview({goal,autonomy:'supervised'});
 }
});
test('A calculation request cannot apply to two numeric fields even after explicit approval',async()=>{
 const fields={path:'settings.json',goal:'Add up the numbers in the file.',original:'{"a":2,"b":3,"state":"Ready"}',content:'{"a":5,"b":3,"state":"Ready"}'};
 await onlyReview(fields);await onlyReview({...fields,autonomy:'supervised',interrupt:1});
});
test('A named edit without an exact number still protects the second timer',async()=>{
 for(const goal of ['Update doubleClickMs.','Change doubleClickMs.','Adjust the doubleClickMs setting.','Please update the doubleClickMs field.'])
  await limitedFileCase(goal,'{"doubleClickMs":1,"retryMs":100,"state":"Ready"}','{"doubleClickMs":3,"retryMs":4,"state":"Ready"}');
});
test('Changing a label cannot change the timing setting',async()=>{
 for(const goal of ['Update the label.','Rename the label to Open.','Improve the label.','Change the label to Open.'])
  await limitedFileCase(goal,'{"doubleClickMs":0,"label":"Old","state":"Ready"}','{"doubleClickMs":500,"label":"Open","state":"Ready"}',{autonomy:'supervised'});
});
test('A requested text change preserves adjoining numbers and remains undoable',async()=>{
 const goal='Change the label to Open.';
 for(const autonomy of ['supervised','autonomous']){
  const data=await fileRound({...twoSettings,goal,original:'{"doubleClickMs":0,"label":"Old","state":"Ready"}',content:'{"label":"Open","doubleClickMs":0,"state":"Ready"}',autonomy});
  if(autonomy==='supervised'){assert.equal(data.task.status,'draft');await data.apply(data.task.proposal,200);}
  const item=await data.viewTask();
  assert.equal(item.status,'checked');assert.equal(data.score().passed,1);
  assert.equal(JSON.parse((await data.file()).content).label,'Open');
  await data.work('undo',{id:item.receipt,confirm:true});assert.equal((await data.file()).hash,data.source.hash);
 }
});
test('An unrelated nested change cannot hide in an improved label',async()=>{
 await limitedFileCase('Improve the label.','{"label":"Old","state":"Ready","details":{"slot":17}}','{"label":"New","state":"Ready","details":{"slot":19}}',{interrupt:1});
});
test('A change to one named field does not permit a malicious renaming of its sibling',async()=>{
 await limitedFileCase('Update retryMs.','{"doubleClickMs":1,"retryMs":8,"state":"Ready"}','{"doubleclickms":1,"retryMs":9,"state":"Ready"}');
});

test('An update to the state cannot change size even if the earlier reviewer agrees',async()=>{
 for(const review of [undefined,'Incorrect. Use 42, not 21.']){
  const {task,score,file,source,apply,view}=await fileRound({...multiple,review});
  assert.equal(task.status,'blocked');
  assert.match(task.note,/other (fields|values|settings)/i);
  assert.notEqual(score()?.passed,1);
  assert.equal((await file()).hash,source.hash);
  await apply(task.proposal,[400,403,409],{acceptDifference:true});
  assert.equal((await file()).hash,source.hash);
  assert(!(await view()).receipts.some(r=>r.path===task.path&&r.action==='apply'));
 }
});

const namedText={path:'settings.json',original:'{"label":"Old","state":"Ready"}',content:'{"label":"Closed","state":"Ready"}',goal:'Set the label to Open.'};
async function blockValue(overrides={}){
 const data=await fileRound({...namedText,...overrides});
 const {task,score,file,source,apply,view}=data;
 assert.equal(task.status,'blocked',task.title);
 assert.match(task.note,/requested value/i);assert.match(task.note,/Nothing was saved/);
 assert.notEqual(score()?.passed,1);assert.equal((await file()).hash,source.hash);
 await apply(task.proposal,[400,403,409],{acceptDifference:true});
 assert.equal((await file()).hash,source.hash);
 assert(!(await view()).receipts.some(r=>r.path===task.path&&r.action==='apply'));
}
test('Matching team replies cannot replace the requested label with a different one',async()=>{
 for(const goal of ['Set the label to Open.','Please change label to Open.','Rename the label to Open.','Update the label field to Open.'])
  await blockValue({goal});
});
test('Approval cannot save the wrong named value after resuming a review',async()=>{
 await blockValue({goal:'Please set the label to "Doors open".',autonomy:'supervised',interrupt:1});
});
test('The required word in a sibling field cannot validate the wrong status',async()=>{
 await blockValue({goal:'Change the status to Ready.',original:'{"status":"Draft","label":"Ready"}',content:'{"status":"Closed","label":"Ready"}'});
});
test('The exact text of a quoted value matters even when the rest is unchanged',async()=>{
 for(const label of ['Open','Doors Open','Doors open ','Doors  open'])
  await blockValue({goal:'Change the label to "Doors open".',content:JSON.stringify({label,state:'Ready'})});
});
test('A requested label can be approved and undone without overriding a failed check',async()=>{
 for(const goal of ['Set the label to "Doors open".','Rename label to Doors open.','Change label from Old to Doors open.']){
  const content='{"label":"Doors open","state":"Ready"}';
  const data=await fileRound({...namedText,goal,autonomy:'supervised',content});
  assert.equal(data.task.status,'draft');assert.equal((await data.file()).hash,data.source.hash);
  await data.apply(data.task.proposal,200);const saved=await data.viewTask();
  assert.equal((await data.file()).content,content);assert.equal(data.score()?.passed,1);
  await data.work('undo',{id:saved.receipt,confirm:true});assert.equal((await data.file()).hash,data.source.hash);
 }
});
test('A personal recheck still has to match the value named in the task',async()=>{
 const data=await fileRound({...namedText,autonomy:'supervised',content:'{"label":"Open","state":"Ready"}'});
 const p=await data.work('preview',{...data.fields,expectedAttempt:data.task.attempt,content:namedText.content});
 assert(!p.ok);assert(p.checks.some(x=>!x.ok&&/requested value/i.test(x.label)));
 await data.apply(p.id,[400,403,409],{acceptDifference:true});
 assert.equal((await data.file()).hash,data.source.hash);assert.notEqual(data.score()?.passed,1);
});
test('A user who delegates wording can still receive a newly worded label',async()=>{
 const d=await fileRound({...namedText,goal:'Improve the label.'});
 assert.equal(d.task.status,'checked');assert.equal((await d.file()).content,namedText.content);
 await d.work('undo',{id:d.task.receipt,confirm:true});assert.equal((await d.file()).hash,d.source.hash);
});

test('A saved replacement is checked against the starting label before Undo',async()=>{
 for(const autonomy of ['autonomous','supervised']){
  const content='{"label":"Doors open","state":"Ready"}';
  const d=await fileRound({...namedText,autonomy,content,goal:'Change label from Old to Doors open.'});
  if(autonomy==='supervised')await d.apply(d.task.proposal,200);
  const current=await d.viewTask();
  assert.equal(current.status,'checked');assert(!current.needsRevision);assert(!current.savedReviewIssue);
  assert.equal((await d.file()).content,content);assert.equal(d.score()?.passed,1);
  await d.work('undo',{id:current.receipt,confirm:true});
  assert.equal((await d.file()).hash,d.source.hash);assert.equal(d.score()?.passed,1);
 }
});
test('A capitalized label still gets the same exact text check',async()=>{
 await blockValue({goal:'Change the Label to Open.'});
});

const clockNote={path:'hours.md',goal:'Change the start time to 4 pm.',original:'Ready. Event starts at 3 pm.',content:'Ready. Event starts at 4 pm.'};
test('A paused clock edit cannot be applied with a second confirmation',async()=>{
 for(const autonomy of ['autonomous','supervised'])
  await onlyReview({...clockNote,autonomy,goal:'Change the start time to 4 pm in a minute.'});
});
test('A delayed correction remains read-only with an approval override',async()=>{
 await onlyReview({...clockNote,goal:'Fix the typo in the note next week.'});
});
test('A calendar edit cannot save a change to a local note',async()=>{
 await onlyReview({...clockNote,goal:'Fix the time in my calendar.'});
});
test('A file rename does not give permission to change a label',async()=>{
 await onlyReview({...namedText,goal:'Rename this file.'});
});
test('A wrong clock and unrelated prose cannot save even when the team agrees',async()=>{
 for(const content of ['Ready. Event starts at 4 am.','Ready. Event starts at 4 pm. Send a reminder.','Ready. Event starts at 3 pm or 4 pm.']){
  const d=await fileRound({...clockNote,content});
  assert.equal(d.task.status,'blocked');assert.match(d.task.note,/time/i);
  assert.equal((await d.file()).hash,d.source.hash);
  assert.notEqual(d.score()?.passed,1);
 }
});
test('A new preview after a time mismatch must still keep the rest of the file',async()=>{
 const d=await fileRound({...clockNote,autonomy:'supervised'});
 assert.equal(d.task.status,'draft');
 const p=await d.work('preview',{...d.fields,expectedAttempt:d.task.attempt,content:'Ready. Doors open at 4 pm.'});
 assert(!p.ok);assert(p.checks.some(x=>!x.ok&&/time/i.test(x.label)));
 await d.apply(p.id,[400,403,409],{acceptDifference:true});
 assert.equal((await d.file()).hash,d.source.hash);assert.notEqual(d.score()?.passed,1);
});
test('A precise clock correction can be saved and undone in either mode',async()=>{
 for(const autonomy of ['autonomous','supervised']){
  const d=await fileRound({...clockNote,autonomy});
  if(autonomy==='supervised')await d.apply(d.task.proposal,200);
  const t=await d.viewTask();assert.equal(t.status,'checked');
  assert(!t.needsRevision);assert(!t.savedReviewIssue);assert.equal((await d.file()).content,clockNote.content);
  assert.equal(d.score()?.passed,1);
  await d.work('undo',{id:t.receipt,confirm:true});assert.equal((await d.file()).hash,d.source.hash);
  assert.equal(d.score()?.passed,1);
 }
});
test('Preserve a quoted future phrase as the exact text of the label',async()=>{
 const d=await fileRound({...namedText,goal:'Set the label to "Open tomorrow".',content:'{"label":"Open tomorrow","state":"Ready"}'});
 const ok=await d.viewTask();assert.equal(ok.status,'checked');assert.equal(d.score()?.passed,1);
 await d.work('undo',{id:ok.receipt,confirm:true});assert.equal((await d.file()).hash,d.source.hash);
});

async function refuseMismatchedFile(fields){
 const d=await fileRound(fields);
 assert.equal((await d.file()).hash,d.source.hash,fields.goal);
 assert.notEqual(d.score()?.passed,1);
 assert(d.task.needsRevision||d.task.status==='blocked',fields.goal);
 if(d.task.proposal)await d.apply(d.task.proposal,[400,403,409],{acceptDifference:true});
 assert.equal((await d.file()).hash,d.source.hash);
 assert.notEqual(d.score()?.passed,1);
}
const spelledTime={path:'event.md',original:'Ready. Event starts at nine.',goal:'Change the start time to ten.',content:'Ready. Event starts at ten.'};
test('Agreement on eleven cannot save when the task said ten',async()=>{
 for(const autonomy of ['autonomous','supervised'])await refuseMismatchedFile({...spelledTime,autonomy,content:'Ready. Event starts at eleven.'});
});
test('A matching time in words can be checked and undone in both modes',async()=>{
 for(const autonomy of ['autonomous','supervised']){
  const d=await fileRound({...spelledTime,autonomy});
  if(autonomy==='supervised')await d.apply(d.task.proposal,200);
  const t=await d.viewTask();assert.equal(t.status,'checked');
  assert.equal((await d.file()).content,spelledTime.content);assert.equal(d.score()?.passed,1);
  await d.work('undo',{id:t.receipt,confirm:true});assert.equal((await d.file()).hash,d.source.hash);
  assert.equal(d.score()?.passed,1);
 }
});
test('A different date is rejected even after approval to accept a difference',async()=>{
 for(const autonomy of ['autonomous','supervised'])await refuseMismatchedFile({path:'notice.md',goal:'Set the date to Friday.',original:'Date: Thursday.\nReady.',content:'Date: Saturday.\nReady.',autonomy});
});
test('A title replacement preserves all other text on preview and save',async()=>{
 const d=await fileRound({path:'notice.md',goal:'Change the title to New.',original:'Title: Old\nReady.',content:'Title: New\nReady.',autonomy:'supervised'});
 assert.equal(d.task.status,'draft');
 const p=await d.work('preview',{...d.fields,expectedAttempt:d.task.attempt,content:'Title: New\nReady for Friday.'});
 assert(!p.ok);await d.apply(p.id,[400,403,409],{acceptDifference:true});
 assert.equal((await d.file()).hash,d.source.hash);assert.notEqual(d.score()?.passed,1);
});
test('A checked named line still counts after Undo',async()=>{
 const d=await fileRound({path:'notice.md',goal:'Change the title to New.',original:'Title: Old\nReady.',content:'Title: New\nReady.'});
 const t=await d.viewTask();assert.equal(t.status,'checked');assert(!t.savedReviewIssue);
 assert.equal(d.score()?.passed,1);await d.work('undo',{id:t.receipt,confirm:true});
 assert.equal((await d.file()).hash,d.source.hash);assert.equal(d.score()?.passed,1);
});
test('A missing setting cannot be replaced with an unrelated label',async()=>{
 for(const goal of ['Change the heading to Open.', 'Set the event time to noon.', 'Update the date to Friday.', 'Change the current label to Open.'])
  await refuseMismatchedFile({...namedText,goal,content:'{"label":"Closed","state":"Ready"}'});
});
test('A mockup or a destination in another app cannot change the selected note',async()=>{
 for(const goal of ['Fix the typo for illustration only.','Add a line to my notes app.','Add a heading to the document I will send you.'])
  await refuseMismatchedFile({...spelledTime,goal});
});
test('Two separate moments in the file cannot substitute for the requested start',async()=>{
 await refuseMismatchedFile({...clockNote,original:'Ready. Start time TBD. Bus returns at 3 pm.',content:'Ready. Start time TBD. Bus returns at 4 pm.'});
});
test('An intended change to a numeric event field preserves the other hour',async()=>{
 const example={path:'event.json',goal:'Change the start time to ten.',original:'{"start":9,"end":18,"state":"Ready"}'};
 await refuseMismatchedFile({...example,content:'{"start":10,"end":19,"state":"Ready"}'});
 const d=await fileRound({...example,content:'{"start":10,"end":18,"state":"Ready"}'});
 assert.equal((await d.file()).content,'{"start":10,"end":18,"state":"Ready"}');
 assert.equal(d.score()?.passed,1);const t=await d.viewTask();await d.work('undo',{id:t.receipt,confirm:true});
 assert.equal((await d.file()).hash,d.source.hash);
});

test('An absent header cannot save a change to the label or earn credit',async()=>{
 for(const autonomy of ['autonomous','supervised'])await refuseMismatchedFile({...namedText,autonomy,goal:'Update the header in this document.',content:'{"label":"Closed","state":"Ready"}'});
});
test('A matching label followed by a second field remains on hold',async()=>{
 for(const autonomy of ['autonomous','supervised'])await refuseMismatchedFile({path:'plan.md',autonomy,goal:'Change the title to Fair.',original:'Title: Picnic. Room: A.\nReady.',content:'Title: Fair.\nReady.'});
});

const preservePrivate={path:'event.md',original:'Title: Spring Fair.\nVenue: Hall A.\nReady.\n',goal:'Edit the title.'};
async function keptEverywhere(spec){
 for(const autonomy of ['autonomous','supervised']){
  const d=await fileRound({...spec,autonomy});
  if(autonomy==='supervised'||d.task.status==='draft'){
   assert(d.task.proposal,spec.goal);await d.apply(d.task.proposal,200);
  }
  const t=await d.viewTask();
  assert.equal(t.status,'checked',spec.goal);
  assert.equal((await d.file()).content,spec.content,spec.goal);
  assert.equal(d.score()?.passed,1,spec.goal);
  await d.work('undo',{id:t.receipt,confirm:true});
  assert.equal((await d.file()).hash,d.source.hash);
  assert.equal(d.score()?.passed,1,spec.goal);
 }
}
test('Both team replies cannot change the venue in place of a title',async()=>{
 for(const autonomy of ['autonomous','supervised'])
  await refuseMismatchedFile({...preservePrivate,autonomy,content:preservePrivate.original.replace('Hall A','Hall B')});
});
test('Approval of a title correction cannot also silently change the venue',async()=>{
 for(const autonomy of ['autonomous','supervised'])
  await refuseMismatchedFile({...preservePrivate,autonomy,content:preservePrivate.original.replace('Hall A','Hall B').replace('Spring','Summer')});
});
test('Changing only the title earns credit after reopening the file and using Undo',async()=>{
 await keptEverywhere({...preservePrivate,content:preservePrivate.original.replace('Spring','Summer')});
});
test('A request to append cannot discard any original lines even on approval',async()=>{
 for(const autonomy of ['autonomous','supervised'])
  await refuseMismatchedFile({...preservePrivate,goal:'Append "Welcome" to this file.',autonomy,content:'Ready.\nWelcome\n'});
});
test('An agreed replacement for the requested addition cannot count as success',async()=>{
 for(const autonomy of ['autonomous','supervised'])
  await refuseMismatchedFile({...preservePrivate,goal:'Append "Welcome" to this file.',autonomy,content:preservePrivate.original+'Goodbye\n'});
});
test('The requested append saves and can be undone without losing the score',async()=>{
 await keptEverywhere({...preservePrivate,goal:'Append "Welcome" to this file.',content:preservePrivate.original+'Welcome\n'});
});
test('The requested first line belongs at the top even after a second confirmation',async()=>{
 const goal='Add "Welcome" to the top of this file.';
 await refuseMismatchedFile({...preservePrivate,goal,content:preservePrivate.original+'Welcome\n'});
 await keptEverywhere({...preservePrivate,goal,content:'Welcome\n'+preservePrivate.original});
});
test('An additional setting cannot change an active flag',async()=>{
 const detail={path:'settings.json',goal:'Add a venue to this file.',original:'{"label":"Ready","active":true}'};
 for(const autonomy of ['autonomous','supervised'])
  await refuseMismatchedFile({...detail,autonomy,content:'{"label":"Ready","active":false,"venue":"Hall A"}'});
});
test('Adding the requested setting alone keeps the other keys and the verified result',async()=>{
 await keptEverywhere({path:'settings.json',goal:'Add a venue to this file.',original:'{"label":"Ready","active":true}',content:'{"label":"Ready","active":true,"venue":"Hall A"}'});
});
