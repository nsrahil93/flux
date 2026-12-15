// Fictional project and instrumented teammates. No model, service, API key or account access.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as pause} from 'node:timers/promises';
import {once} from 'node:events';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import express from 'express';
import {audience} from '../web/audience.js';
const data=mkdtempSync(join(tmpdir(),'synthetic-recipient-check-'));
process.env.HARNESS_DATA_DIR=data;
process.env.HARNESS_ENABLE_MODELS='0';
const network=globalThis.fetch,violations=[];
const refuse=what=>()=>{violations.push(what);throw Error('Unexpected '+what)};
globalThis.fetch=refuse('network');
for(const k of ['exec','execSync','spawn','spawnSync','fork','execFile','execFileSync'])child[k]=refuse(k);
syncBuiltinESMExports();
const {mountRoom}=await import('../server/room.js');
const {mountWorkbench}=await import('../server/workbench.js');
const {createProject}=await import('../server/harness.js');
const {db}=await import('../server/db.js');
const calls=[],observations=[],checks=[],previews={};
const model='example:1b';
const models=[model,'example:2b'];
const version=m=>({name:m,size:1400000000,digest:createHash('sha256').update(m).digest('hex')});
let failRole='';
let blockRole='',empty=false;
const fake=name=>({
 ready:async(_cwd,_signal,m)=>{
  checks.push(name);
  return name==='local'?{...version(m),model:m,ready:!empty}:{ready:true,model:'test-'+name};
 },
 list:async()=>empty?[]:models.map(version),
 run:async({system,prompt,signal,onDelta,onModel,model:m})=>{
  const role=/^You are the (\w+) in/.exec(system)?.[1];
  assert(role);const context=JSON.parse(prompt);
  const item={recipient:name,role,context,model:name==='local'?m:'test-'+name};
  calls.push(item);
  onModel(item.model);
  if(failRole===role)throw Error('No fixture reply');
  if(blockRole===role){
   onDelta('NEVER_CARRY_THIS_PARTIAL');
   await Promise.race([once(signal,'abort'),pause(2000)]);
   throw Error('stopped for the offline exercise');
  }
  const reply='Public '+role+' response '+calls.length;
  item.text=reply;onDelta(reply);
  return {model:item.model,text:reply};
 }
});
const app=express();app.use(express.json());
const wrap=fn=>async(req,res)=>{try{await fn(req,res)}catch(err){res.status(err.status||500).json({error:err.message})}};
mountRoom(app,wrap,Object.fromEntries(['codex','claude','local'].map(k=>[k,fake(k)])));
mountWorkbench(app,wrap);
const project=createProject({name:'Book club calendar'});
const server=app.listen(0,'127.0.0.1');
if(!server.listening)await once(server,'listening');
const host='http://127.0.0.1:'+server.address().port+'/api/room';
async function api(path,body,status=200){
 const r=await network(host+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});
 const x=await r.json();
 assert.equal(r.status,status,path+' '+r.status+' '+(x.error||''));
 return x;
}
const until=async expr=>{for(let t=0;t<500;t++){const ok=await expr();if(ok)return ok;await pause(10)}throw Error('Synthetic test timed out')};
const complete=id=>until(async()=>{const t=await api('/thread/'+id);return !t.active&&t});
const begin=(p,status=200)=>api('/start',{token:p.token,confirm:true,includedUsageOnly:true},status);
const cancel=async p=>{await api('/cancel-preview',{token:p.token});await begin(p,409)};
const local={orchestrator:'local',builder:'local',auditor:'local',specialist:'local'};
const hybrid={orchestrator:'local',builder:'codex',auditor:'claude',specialist:'local'};
const hosted={orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'claude'};
const brief='Draft a book club invitation for the picnic on Friday.';
const textOf=(p)=>p.text;
const remember=(tag,p)=>{const {token,...visible}=p;previews[tag]=visible};
const configure=(scope,dynamic,assignments)=>api('/settings',{dark:false,dynamic,dynamicScope:scope,assignments,localEnabled:scope!=='hosted',localModel:scope!=='hosted'?model:'',autonomy:'supervised',internet:'approved'});
async function setting(scope,dynamic,assignments){
 await configure(scope,dynamic,assignments);
 const {settings}=await api('');
 assert.equal(settings.dynamicScope,scope);
 assert.equal(settings.dynamic,dynamic);
 return {dynamic,dynamicScope:scope,assignments};
}
async function prove(tag,p){
 const first=calls.length;
 assert.equal(p.historyInfo.length,p.history.length);
 for(const [slot,m] of p.historyInfo.entries()){
   if(tag==='recovered-in-history'&&slot===p.historyInfo.length-1)assert.deepEqual(m,{file:false,excerpt:false,recovered:true});
   else assert.deepEqual(Object.keys(m).sort(),['excerpt','file']);
   assert.equal(typeof m.file,'boolean');assert.equal(typeof m.excerpt,'boolean');
 }
 for(const h of p.history)assert.deepEqual(Object.keys(h).sort(),['author','role','text']);
 const view=audience(p);
 const started=await begin(p);
 const thread=await complete(started.id);
 const actual=calls.slice(first);
 assert.equal(actual.length,p.turns.length,tag+' completed every turn');
 const rows=[];
 for(const [i,t] of p.turns.entries()){
  const a=actual.find((x,k)=>!rows.some(r=>r.index===k)&&x.role===t.role&&x.recipient===t.provider);
  assert(a,tag+' role '+i);
  if(t.provider==='local')assert.equal(a.model,t.model);
  assert.deepEqual(Object.keys(a.context).sort(),['brief','priorThread','sharedReplies']);
  assert.equal(a.context.brief,textOf(p));assert.deepEqual(a.context.priorThread,p.history);
  const observed=a.context.sharedReplies;
  const shown=view.rows[i].map(member=>member.saved?p.carried[member.slot]:rows[member.slot].reply);
  assert.deepEqual(shown.map(m=>m.text).sort(),observed.map(m=>m.text).sort(),tag+' preview compared with actual inputs');
  const expected=rows.filter(q=>q.stage<t.stage).map(q=>q.reply);
  for(const [j,m] of (p.carried||[]).entries())if(p.resume.stages[j]<t.stage)expected.push(m);
  assert.deepEqual([...observed].map(x=>x.text).sort(),expected.map(x=>x.text).sort(),tag+' previous public replies');
  for(const item of observed)assert.deepEqual(item,expected.find(x=>x.text===item.text));
  assert(!JSON.stringify(a.context).includes('NEVER_CARRY_THIS_PARTIAL'));
  rows.push({index:actual.indexOf(a),stage:t.stage,role:t.role,provider:t.provider,reply:{role:t.role,author:t.provider,text:a.text},from:observed.map(m=>m.text),history:a.context.priorThread.length});
 }
 assert.equal(db.prepare('SELECT status FROM room_runs WHERE id=?').get(started.run).status,'done');
 const direct=actual.filter(a=>a.recipient!=='local');
 const pictured=view.routes.flatMap(({source:s,recipients})=>recipients.map(name=>[name,s.saved?p.carried[s.slot].text:rows[s.slot].reply.text].join('/')));
 const sent=direct.flatMap(a=>a.context.sharedReplies.filter(x=>x.author==='local').map(x=>[a.recipient,x.text].join('/')));
 assert.deepEqual(pictured.sort(),[...new Set(sent)].sort(),tag+' local to online routes');
 assert.deepEqual(view.online.sort(),[...new Set(direct.map(x=>x.recipient))].sort());
 assert.equal(Boolean(view.online.length&&view.historyOnline),direct.some(a=>a.context.priorThread.some(m=>m.author==='local')));
 assert(!JSON.stringify(thread.messages.map(m=>m.meta)).includes('historyInfo'));
 observations.push({tag,rows});remember(tag,p);
 return {...started,thread};
}
try{
 let cancellations=0;
 for(const scope of ['hosted','local','first','mixed']){
  for(const dynamic of [true,false]){
   const assignments=scope==='hosted'?hosted:scope==='mixed'?hybrid:local;
   const options=await setting(scope,dynamic,assignments);
   for(const mode of ['round','parallel','pair','solo',...(dynamic?['adaptive']:[])]){
    const label=[scope,dynamic?'auto':'manual',mode].join('/');
    const probe={text:brief,mode,...options};
    const n=calls.length,st=checks.length;
    const declined=await api('/preview',probe);
    await cancel(declined);cancellations++;
    assert.equal(calls.length,n);
    const p=await api('/preview',probe);assert.equal(calls.length,n);
    if(['local','first'].includes(scope)){
     assert(p.turns.every(t=>t.provider==='local'));assert(checks.slice(st).every(k=>k==='local'));
    }
    await prove(label,p);
   }
  }
 }
 const lastLocal=await setting('mixed',false,{...hosted,auditor:'local'});
 const last=await prove('local-last',await api('/preview',{...lastLocal,mode:'pair',text:brief}));
 const external=await setting('hosted',false,hosted);
 await prove('local-in-history',await api('/preview',{...external,mode:'solo',room:last.id,history:true,text:'Make it shorter.'}));
 const work=(path,body)=>api('/work/'+path,{project,...body});
 const path='calendar/dates.json',title='Change the event day from Friday to Sunday',content='{"day":"Friday"}';
 await work('import',{path,content});
 const task=await work('task',{path,title,owner:'Builder',contains:'Sunday',excludes:'Friday',reviewRequired:false,custom:'ask'});
 const assignment={key:task.key,version:task.version,expectedAttempt:task.attempt};
 const file=await api('/preview',{...external,mode:'parallel',text:title,assignment,projectId:project});
 assert(file.text.includes('Friday')&&file.text.includes('content')&&file.text.includes(path));
 assert.equal(file.hasSource,true);
 const row=await prove('file',file);
 const follow={...external,mode:'round',room:row.id,projectId:project,history:true,text:'Explain the change to the group.'};
 const next=await api('/preview',follow);
 assert(next.history.some(m=>m.text.includes(path)&&m.text.includes('content')));
 assert.deepEqual(next.historyInfo.map(m=>m.file),[true,false,false,false,false]);
 assert(!next.historyInfo.some(v=>v.excerpt));
 await prove('file-in-history',next);
 const plain=await api('/preview',{...follow,history:false});
 assert.equal(plain.history.length,0);await prove('without-history',plain);
 blockRole='Specialist';
 const failed=await api('/preview',{...external,mode:'parallel',text:'Plan a picnic in June.'});
 const attempt=await begin(failed);
 await until(async()=>{const t=await api('/thread/'+attempt.id);return t.messages.some(m=>m.role==='Builder'&&m.state==='done')&&t.messages.some(m=>m.body==='NEVER_CARRY_THIS_PARTIAL')});
 await api('/stop',attempt);
 const stopped=await complete(attempt.id);
 assert(stopped.messages.some(m=>m.body==='NEVER_CARRY_THIS_PARTIAL'&&m.state==='stopped'));
 blockRole='';
 const resume=await api('/continue-preview',{room:attempt.id,run:attempt.run});
 assert(resume.carried.some(m=>m.role==='Builder'));assert(resume.turns[0].role==='Specialist');
 await prove('resumed-parallel',resume);
 const followup=await api('/preview',{...external,room:attempt.id,history:true,text:'Recap',mode:'pair'});
 assert(!JSON.stringify(followup.history).includes('NEVER_CARRY_THIS_PARTIAL'));
 await prove('after-resume',followup);
 // A fresh file contains instructions only. Long files can be clipped
 // in a later conversation and a typed look-alike must not count as metadata.
 const taskFor=async(path,title)=>{
  const t=await work('task',{path,title,owner:'Builder',contains:'Sunday',excludes:'Friday',reviewRequired:false,custom:'ask'});
  return api('/preview',{...external,mode:'pair',projectId:project,text:title,assignment:{key:t.key,version:t.version,expectedAttempt:t.attempt}});
 };
 const emptyFile=await taskFor('calendar/empty.md','Write a calendar for the club');
 assert.equal(emptyFile.hasSource,false);await prove('new-file',emptyFile);
 const long='calendar/large.md',end='NOT_IN_THE_EXCERPT';
 await work('import',{path:long,content:'Friday <span>meeting</span> '.repeat(214)+end});
 const previous=await prove('long-file',await taskFor(long,title));
 const withFile={...follow,room:previous.id,mode:'pair'};
 const clipped=await api('/preview',withFile);
 assert.equal(clipped.history[0].text.length,4600);assert.deepEqual(clipped.historyInfo[0],{file:true,excerpt:true});
 assert(!JSON.stringify(clipped.history).includes(end));
 await prove('clipped-file-history',clipped);
 failRole='Builder';
 const retryInput=await api('/preview',{...withFile,text:'Do we have enough volunteers?'});
 const beforeRetry=await begin(retryInput);await complete(beforeRetry.id);
 failRole='';
 const repeat=await api('/retry-preview',{room:beforeRetry.id,run:beforeRetry.run});
 assert.deepEqual(repeat.history,retryInput.history);assert.deepEqual(repeat.historyInfo,retryInput.historyInfo);
 await prove('retry-with-file-history',repeat);
 const horizon=await api('/preview',{...withFile,text:'How many seats do we need?'});
 assert.equal(horizon.history.length,9);assert(horizon.historyInfo[0].file);
 await prove('near-history-limit',horizon);
 const reduced=await api('/preview',{...withFile,text:'What else do we need?'});
 assert.equal(reduced.history.length,10);assert(!reduced.historyInfo.some(x=>x.file||x.excerpt));
 await prove('file-outside-history',reduced);
 const mimic=await prove('typed-request',await api('/preview',{...external,mode:'solo',text:'Task revision 1. Owner: Builder. Target: fiction.md. <img src="fail" onerror="document.body.remove()">'}));
 const typed=await api('/preview',{...external,mode:'solo',room:mimic.id,history:true,text:'Describe it to the group.'});
 assert(!typed.historyInfo.some(x=>x.file));await prove('typed-in-history',typed);
 // A historical recovery saves a notice and a separate reply. The preview
 // needs the origin label, but neither it nor the notice belongs in the prompt.
 {
  const time=Date.now(),run='00000000-0000-4000-8000-000000000701';
  const body='Pin the picnic date to the notice board.';
  db.prepare('INSERT INTO room_runs(id,room,roster,status,created,finished) VALUES(?,?,?,?,?,?)')
    .run(run,last.id,'[]','recovered',time,time+1);
  const put=db.prepare('INSERT INTO room_lines(room,run,role,provider,body,state,meta,created,finished) VALUES(?,?,?,?,?,?,?,?,?)');
  put.run(last.id,run,'Flux','system','TEST_ONLY_RECOVERY_NOTICE','done','{"recovered":true}',time,time);
  put.run(last.id,run,'Builder','claude',body,'done','{"recovered":true}',time,time+1);
  const request={...external,mode:'solo',room:last.id,text:'What is the date?'};
  const shown=await api('/preview',{...request,history:true});
  assert.deepEqual(shown.history.at(-1),{author:'claude',role:'Builder',text:body});
  assert(!shown.history.some(row=>row.text.includes('TEST_ONLY_RECOVERY_NOTICE')));
  assert.equal(shown.historyInfo.filter(x=>x.recovered===true).length,1);
  await prove('recovered-in-history',shown);
  const absent=await api('/preview',{...request,history:false});
  assert.deepEqual(absent.history,[]);assert.deepEqual(absent.historyInfo,[]);
  await prove('recovery-history-off',absent);
  // Look at actual preview output. Only a true flag on an AI line may
  // become a label. Nothing here sends a prompt or changes saved context.
  const firstCall=calls.length;
  for(const [index,[author,flag]] of [
    ['claude','true'],['codex',1],['local',false],['you',true],['claude',null],
    ['local',true],['codex',true],['claude',true]
  ].entries()){
    const text='Fictional note '+index,role=author==='you'?'You':'Builder';
    put.run(last.id,run,role,author,text,'done',JSON.stringify({recovered:flag}),time+index+2,time+index+2);
    const snapshot=await api('/preview',{...request,history:true});
    assert.deepEqual(snapshot.history.at(-1),{author,role,text});
    const flagInfo=snapshot.historyInfo.at(-1);
    assert.equal(snapshot.historyInfo.length,snapshot.history.length);
    assert.equal(Object.hasOwn(flagInfo,'recovered'),author!=='you'&&flag===true);
    if(Object.hasOwn(flagInfo,'recovered'))assert.equal(flagInfo.recovered,true);
    assert(!snapshot.history.some(row=>row.text.includes('TEST_ONLY_RECOVERY_NOTICE')));
    assert.equal(calls.length,firstCall);
  }
  console.log('8 strict recovery history checks. No extra AI turns.');
 }
 const newPath='calendar/review.md';
 await work('import',{path:newPath,content:'Earlier event on Friday'});
 const projectChat=await prove('another-file',await taskFor(newPath,title));
 const mixed=await setting('mixed',false,{...hybrid,builder:'local',specialist:'codex'});
 blockRole='Specialist';
 const pending=await api('/preview',{...mixed,room:projectChat.id,projectId:project,mode:'parallel',history:true,text:'Split this into two tasks.'});
 assert(pending.historyInfo.some(x=>x.file));
 const start=await begin(pending);
 await until(async()=>{const t=await api('/thread/'+start.id);return t.messages.some(m=>m.run===start.run&&m.role==='Builder'&&m.state==='done')&&t.messages.some(m=>m.body==='NEVER_CARRY_THIS_PARTIAL')});
 await api('/stop',start);await complete(start.id);blockRole='';
 const left=await api('/continue-preview',{room:start.id,run:start.run});
 assert.deepEqual(left.history,pending.history);assert.deepEqual(left.historyInfo,pending.historyInfo);
 assert(left.carried.some(m=>m.author==='local'&&m.role==='Builder'));
 await prove('local-saved-parallel',left);
 const paired=await setting('mixed',false,{...hosted,orchestrator:'local',specialist:'local',auditor:'local'});
 await prove('online-before-final-local',await api('/preview',{...paired,mode:'parallel',text:brief}));
 empty=true;
 for(const scope of ['first','local','mixed']){
  const opts=await setting(scope,true,local);
  const n=calls.length,st=checks.length;
  const stop=await api('/preview',{...opts,mode:'round',text:brief},409);
  assert.equal(stop.localPause,true);assert.equal(stop.token,undefined);
  const stale=await api('/preview',{...opts,mode:'round',text:brief,settingsStamp:'no longer current'},409);
  assert.equal(stale.localPause,undefined);assert.equal(stale.token,undefined);
  assert.equal(calls.length,n);assert(checks.slice(st).every(k=>k==='local'));
 }
 assert.deepEqual(violations,[]);
 const record={observations,previews,cancellations,providerCalls:calls.length,emptyStops:3,externalRequests:0};
 if(process.argv.includes('--save-synthetic'))writeFileSync(join(tmpdir(),'routes.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
 console.log('Recorded '+observations.length+' simulated conversations, '+calls.length+' artificial teammate inputs, '+cancellations+' cancellations and 3 missing-model stops.');
}finally{
 server.closeAllConnections();await new Promise(r=>server.close(r));db.close();
}
