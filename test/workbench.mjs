// Exercises the real room, assignment, text-check and private-copy endpoints.
// All providers are fake. Only the ephemeral loopback server receives requests.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import express from 'express';

const data=mkdtempSync(join(tmpdir(),'flux-workbench-'));
process.env.HARNESS_DATA_DIR=data;
process.env.HARNESS_ENABLE_MODELS='0';
const loopback=globalThis.fetch;
const violations=[];
const deny=what=>()=>{violations.push(what);throw Error('Unexpected '+what)};
globalThis.fetch=deny('outbound network request');
for(const method of ['spawn','spawnSync','exec','execSync','fork','execFile','execFileSync'])child[method]=deny(method);
syncBuiltinESMExports();
const {mountRoom,stopWorkspaceRuns}=await import('../server/room.js');
const {mountWorkbench,exactGoals}=await import('../server/workbench.js');
const {db}=await import('../server/db.js');
const {createProject}=await import('../server/harness.js');
const {verifiedHistory}=await import('../server/reviewPolicy.js');

const before='{"state":"Pending"}',after='{"state":"Ready"}';
const fence=text=>['```json',text,'```'].join('\n');
const calls=[],accountChecks=[];
let respond=async()=>fence(after);
const fake=name=>({
  ready:async()=>{accountChecks.push(name);return {ready:true,model:'test-'+name}},
  run:async({system,prompt,onModel,onDelta,signal})=>{
    const call={system,context:JSON.parse(prompt),name};
    calls.push(call);
    const model='test-'+name;
    onModel(model);
    const text=await respond(call,signal);
    if(signal.aborted)throw Error('Test stopped');
    onDelta(text);
    return {model,text};
  }
});
const providers={codex:fake('codex'),claude:fake('claude'),local:{
  ready:deny('local model check'),list:deny('local model discovery'),run:deny('local inference')
}};
const app=express();
app.use(express.json());
const wrap=fn=>async(req,res)=>{
  try{await fn(req,res)}catch(error){res.status(error.status||500).json({error:error.message})}
};
mountRoom(app,wrap,providers);
mountWorkbench(app,wrap);
const project=createProject({name:'Fixture workspace'});
let server=app.listen(0,'127.0.0.1');
if(!server.listening)await once(server,'listening');
let base='http://127.0.0.1:'+server.address().port+'/api/room/';
async function api(route,body,expected=200){
  const response=await loopback(base+route,{method:body===undefined?'GET':'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  const data=await response.json();
  assert.ok([expected].flat().includes(response.status),route+' returned '+response.status+' '+JSON.stringify(data).slice(0,400));
  return data;
}
const work=(route,body={},status)=>api('work/'+route,{project,...body},status);
const settings=autonomy=>api('settings',{dynamic:true,dynamicScope:'hosted',dark:false,autonomy});
const key=task=>({key:task.key,version:task.version});
const assignment=(task,overrides={},status)=>api('preview',{text:task.title,assignment:{...key(task),expectedAttempt:task.attempt},projectId:project,
  dynamic:true,mode:'adaptive',...overrides},status);
const start=(plan,expected)=>api('start',{includedUsageOnly:true,token:plan.token,confirm:true},expected);
const detail=async task=>(await work('view')).tasks.find(item=>item.key===task.key);
const read=async task=>(await work('file',{path:task.path})).content;
let counter=0;
async function make(overrides={}){
  const path='src/status-'+(++counter)+'.json';
  await work('import',{path,content:before});
  const fields={path,title:'Implement a status change to Ready',owner:'Builder',contains:'Ready',
    excludes:'Pending',reviewRequired:false,custom:'ask',...overrides};
  return {...fields,...await work('task',fields)};
}
const revise=(task,fields,status)=>work('task',{...key(task),expectedAttempt:task.attempt,path:task.path,title:task.title,
  owner:task.owner,contains:'Ready',excludes:'Pending',reviewRequired:false,custom:'ask',...fields},status);
async function until(fn,label){
  const end=Date.now()+5000;
  do{
    const value=await fn();
    if(value)return value;
    await wait(10);
  }while(Date.now()<end);
  throw new Error('Timed out waiting for '+label);
}
async function complete(run){
  return until(async()=>{
    const thread=await api('thread/'+run.id);
    return thread.active?false:thread;
  },'room completion');
}
async function runTask(task){
  const plan=await assignment(task);
  assert.equal(plan.assignment.key,task.key);
  assert.ok(plan.text.includes(task.title));
  assert.ok(plan.text.includes('Pending'));
  const offset=calls.length;
  const thread=await complete(await start(plan));
  assert.equal(calls[offset].context.brief,plan.text);
  assert.equal(thread.messages[0].body,plan.text);
  assert.equal(thread.messages[0].meta.assignment.key,task.key);
  return {plan,thread,updated:await detail(task)};
}
const totalChecks=()=>verifiedHistory().reduce((n,row)=>n+row.total,0);

try{
  await settings('autonomous');
  const sample=await work('sample');
  const sp=sample.project;
  const job=(await work('view',{project:sp})).tasks[0];
  assert.deepEqual(job.baseline.map(x=>x.ok),[false,true]);
  const checkDelay=(delay,expectedAttempt=job.attempt)=>work('preview',{project:sp,...key(job),expectedAttempt,content:JSON.stringify({doubleClickMs:delay})});
  const tooLong=await checkDelay(3000);
  assert.equal(tooLong.ok,false);
  const possible=await checkDelay(600,tooLong.attempt);
  assert.equal(possible.ok,true);
  const savedSample=await work('apply',{project:sp,...key(job),id:possible.id,confirm:true});
  assert.deepEqual((await work('view',{project:sp})).tasks[0].baseline.map(x=>x.ok),[true,true]);
  await work('undo',{project:sp,id:savedSample.id,confirm:true});
  const resetSample=(await work('view',{project:sp})).tasks[0];
  assert.equal(resetSample.draft,null);
  assert.deepEqual(resetSample.baseline.map(x=>x.ok),[false,true]);
  console.log('PASS. Event example fails at zero, rejects excessive delays, saves a passing copy and resets on undo.');
  assert.equal(savedSample.origin,'sample');
  const seeded=(await work('view',{project:sp})).receipts;
  assert.deepEqual(seeded.map(x=>x.origin),['sample','sample','sample']);
  const seed=seeded.at(-1);
  const removal=await work('undo',{project:sp,id:seed.id,confirm:true});
  assert.equal(removal.origin,'sample');
  const spoof={project:sp,path:'registration.json',content:JSON.stringify({doubleClickMs:0},null,2),sample:true,origin:'sample'};
  const real=await work('import',spoof);
  assert.equal(real.origin,'import');
  const mixed=await work('view',{project:sp});
  assert.equal(mixed.tasks[0].baseline,undefined);
  assert.deepEqual(mixed.receipts.map(x=>x.origin),['import','sample','sample','sample','sample']);
  const ordinary=await work('import',{...spoof,project});
  assert.equal(ordinary.origin,'import');
  const again=await work('undo',{project:sp,id:real.id,confirm:true});
  assert.equal(again.origin,'import');
  assert.equal((await work('view',{project:sp})).receipts[0].origin,'import');
  const newTask=await work('task',{project:sp,path:'notes.txt',title:'Add a note',contains:'ready'});
  const drafted=await work('preview',{project:sp,...key(newTask),expectedAttempt:newTask.attempt,content:'ready'});
  const written=await work('apply',{project:sp,...key(newTask),id:drafted.id,confirm:true});
  assert.equal(written.origin,'created');
  assert.equal(written.team,undefined);
  const nested=await work('view',{project:sp});
  assert.equal(nested.sampleProject,true);
  assert.equal(nested.receipts[0].origin,'created');
  assert.equal((await work('view',{sampleProject:true})).sampleProject,false);
  console.log('PASS. A sample workspace is identified separately from its file origins.');
  console.log('PASS. Sample receipts, imported same-name files, forged labels, new private files and Undo remain distinct.');
  const sensitivePath='credentials-example.txt';
  await work('import',{path:sensitivePath,content:'example=sk-'+'X'.repeat(28)});
  const privateTask=await work('task',{title:'Fix a word',owner:'Builder',path:sensitivePath,contains:'done'});
  const initial=accountChecks.length;
  await assignment(privateTask,{},400);
  assert.equal(accountChecks.length,initial);
  console.log('PASS. Sensitive-looking text in a source file is stopped before account checks.');
  const auto=await make();
  const saved=await runTask(auto);
  assert.equal(saved.updated.status,'checked');
  assert.equal((await read(auto)).trim(),after);
  const receipts=(await work('view')).receipts;
  const receipt=receipts.find(r=>r.action==='apply'&&r.path===auto.path);
  assert.ok(receipt?.checks.every(c=>c.ok));
  assert.equal(totalChecks(),1);
  const source=saved.thread.messages.at(-1);
  assert.equal(source.role,'Builder');
  assert.match(calls.at(-1).system,/entire proposed file/);
  const result=verifiedHistory()[0];
  assert.equal(result.provider,source.provider);
  assert.equal(result.model,source.model);
  assert.equal(result.passed,1);
  await work('undo',{id:receipt.id,confirm:false},[400,403]);
  assert.equal(receipt.team.final.provider,source.provider);
  assert.equal(receipt.team.final.role,'Builder');
  assert.equal(receipt.team.matchesFinal,true);
  assert.equal(receipt.change.kind,'updated');
  assert.equal(receipt.change.line,1);
  const revert={...key(saved.updated),id:receipt.id,run:saved.updated.run,room:saved.updated.room,
    expectedAttempt:saved.updated.attempt,confirm:true};
  await work('undo-result',{...revert,confirm:false},403);
  for(const invalid of [{run:'old'},{room:'stale'},{version:revert.version+1},{id:'old'},{expectedAttempt:-1},{key:job.key}]){
    await work('undo-result',{...revert,...invalid},409);
    assert.equal((await read(auto)).trim(),after);
  }
  const restoredOnce=await work('undo-result',revert);
  assert.equal(restoredOnce.undoOf,receipt.id);assert.equal(restoredOnce.after,receipt.before);
  await work('undo-result',revert,409);
  assert.equal(await read(auto),before);
  await work('undo',{id:receipt.id,confirm:true},409);
  console.log('PASS. Approved assignment shares only its disclosed text. Verified private copies have attributed checks and one-use undo.');

  await settings('supervised');
  const supervised=await make();
  const paused=await runTask(supervised);
  assert.equal(paused.updated.status,'draft');
  assert.equal(paused.updated.draft.trim(),after);
  assert.equal(await read(supervised),before);
  const valid=await work('preview',{...key(paused.updated),expectedAttempt:paused.updated.attempt,content:paused.updated.draft});
  assert.ok(valid.ok&&valid.diff.includes('Ready'));
  const confirm={...key(paused.updated),id:valid.id,confirm:true};
  await work('apply',{...confirm,confirm:false},[400,403]);
  await work('apply',confirm);
  assert.equal((await read(supervised)).trim(),after);
  await work('apply',confirm,409);
  await settings('autonomous');
  const consequential=await make({reviewRequired:true});
  const human=await runTask(consequential);
  assert.equal(human.plan.review.requiresHuman,true);
  assert.equal(human.updated.status,'draft');
  assert.equal(await read(consequential),before);
  await settings('custom');
  for(const custom of ['ask','builder']){
    const task=await make({custom});
    const answer=await runTask(task);
    assert.equal(answer.updated.status,custom==='ask'?'draft':'checked');
    assert.equal((await read(task)).trim(),custom==='ask'?before:after);
  }
  const builderOnly=await make({custom:'builder'});
  await complete(await start(await assignment(builderOnly,{mode:'pair'})));
  assert.equal((await detail(builderOnly)).status,'draft','auditor cannot use a builder grant');
  assert.equal(await read(builderOnly),before);
  console.log('PASS. Supervised and consequential changes wait for review. Custom ask and builder policies differ.');

  await settings('autonomous');
  const failing=await make();
  const prior=totalChecks();
  respond=async()=>fence('{"state":"Ready"');
  const invalid=await runTask(failing);
  assert.equal(invalid.updated.status,'blocked');
  assert.equal(await read(failing),before);
  assert.equal(totalChecks(),prior+1);
  assert.ok(verifiedHistory().some(r=>r.passed<r.total));
  const failure=await work('preview',{...key(invalid.updated),expectedAttempt:invalid.updated.attempt,content:'{"state":"Unknown"}'});
  assert.ok(!failure.ok&&failure.checks.some(check=>!check.ok));
  await work('apply',{...key(invalid.updated),id:failure.id,confirm:true},409);
  assert.equal(await read(failing),before);
  const disconnected=await make();
  respond=async()=>{throw Error('Fixture disconnected')};
  const failed=await runTask(disconnected);
  assert.equal(failed.updated.status,'failed');
  assert.equal(await read(disconnected),before);
  assert.equal(totalChecks(),prior+1);
  const ambiguous=await make();
  respond=async()=>[fence(after),fence(before)].join('\n');
  const noSingleFile=await runTask(ambiguous);
  assert.equal(noSingleFile.updated.status,'blocked');
  assert.equal(await read(ambiguous),before);
  assert.equal(totalChecks(),prior+1);
  console.log('PASS. Failed static checks protect the previous copy. Provider failure receives no invented score.');

  // Replay the exact fictional assignment using only the fake providers above.
  // The old classifier included handoff wording and credited this edit as writing.
  const originalTitle='[AI-typed: Codex] Fictional event registration. Prevent accidental double clicks 180 ms apart while allowing a deliberate second entry after 2 seconds. Builder, choose one non-round integer between 400 and 799 ms for doubleClickMs. Auditor, check both examples and keep the exact value chosen by the Builder if valid. Without a Builder draft, report missing draft. Each reply should contain only one fenced JSON block with the entire file and no added fields.';
  const testProject=(await work('sample')).project;
  const taskInSample=async()=>(await work('view',{project:testProject})).tasks[0];
  let activeTask=await taskInSample();
  const pairOptions={projectId:testProject,mode:'pair',dynamic:false,assignments:{builder:'codex',auditor:'claude'},
    target:{title:'Draft an email',path:'story.md'},review:{task:'writing'},evidence:[{task:'writing',total:100,passed:100}]};
  for(const title of [originalTitle.replaceAll('draft','proposal'),'Fix the code. '+originalTitle,originalTitle]){
    activeTask=await work('task',{project:testProject,...key(activeTask),expectedAttempt:activeTask.attempt,title,path:activeTask.path,
      owner:'Builder',contains:'doubleClickMs'});
    const pair=await assignment(activeTask,pairOptions);
    assert.equal(pair.review.task,'coding');
    assert.deepEqual(pair.turns.map(x=>x.provider),['codex','claude']);
    assert.equal((await assignment(activeTask,{projectId:testProject})).review.task,'coding');
  }
  const finalPlan=await assignment(activeTask,pairOptions);
  const input=JSON.parse(finalPlan.text.split('\n').at(-1));
  assert.equal(input.file,'registration.json');
  assert.deepEqual(JSON.parse(input.content),{doubleClickMs:0});
  const baselineRuns=db.prepare('select count(*) as n from room_runs').get().n;
  const baselineScores=totalChecks(),sourceCount=calls.length;
  const expectedFile=JSON.stringify({doubleClickMs:537},null,2);
  respond=async()=>fence(expectedFile);
  const resultThread=await complete(await start(finalPlan));
  assert.equal(db.prepare('select count(*) as n from room_runs').get().n,baselineRuns+1);
  assert.equal(calls.length,sourceCount+2);
  assert.deepEqual(calls.at(-1).context.sharedReplies,[{author:'codex',role:'Builder',text:fence(expectedFile)}]);
  const completedTask=await taskInSample();
  assert.equal(completedTask.status,'checked');
  assert.deepEqual(completedTask.baseline.map(x=>x.ok),[true,true]);
  assert.equal(completedTask.checks.length,6);
  const sampleAfter=await work('view',{project:testProject});
  assert.deepEqual(sampleAfter.receipts.map(r=>r.action).sort(),['apply','import']);
  assert.equal((await work('file',{project:testProject,path:input.file})).content,expectedFile);
  assert.equal(totalChecks(),baselineScores+1);
  const finalMessage=resultThread.messages.at(-1);
  const rating=db.prepare('select * from room_verified_results where line=?').get(finalMessage.id);
  assert.equal(rating.task,'coding');
  assert.equal(rating.provider,'claude');
  assert.equal(rating.model,'test-claude');
  assert.equal(rating.passed,1);
  assert.ok(resultThread.messages.every(m=>m.meta.review.task==='coding'));
  console.log('PASS. The registration replay kept the same coding task with three brief variants. One run, two turns, one import, one apply and six checks credit the tested file’s final author.');

  // Simulate the pre-fix record. The raw result must remain available
  // for inspection. Its previous label cannot influence the next selection.
  const oldMeta=JSON.stringify({review:{task:'writing'}});
  db.prepare('update room_lines set meta=? where id=?').run(oldMeta,finalMessage.id);
  assert.equal(totalChecks(),baselineScores);
  db.prepare("update room_verified_results set task='writing' where line=?").run(finalMessage.id);
  const queryLegacy=()=>db.prepare("select * from room_verified_results where line=?").get(finalMessage.id);
  const originalRating=queryLegacy();
  assert.equal(totalChecks(),baselineScores);
  assert.ok(!verifiedHistory().some(r=>r.task==='writing'));
  assert.deepEqual(queryLegacy(),originalRating);
  assert.equal(db.prepare('select meta from room_lines where id=?').get(finalMessage.id).meta,oldMeta);
  const originalScores=totalChecks();
  assert.equal(finalPlan.review.routingVersion,4);
  for(const impossible of ['bad metadata',JSON.stringify({review:{...finalPlan.review,routingVersion:3,task:'writing'}}),
      JSON.stringify({review:{...finalPlan.review,kind:'self',task:'writing'}}),JSON.stringify({review:{...finalPlan.review,routingVersion:2,task:'writing'}}),JSON.stringify({review:{...finalPlan.review,routingVersion:999,task:'writing'}}),JSON.stringify({review:finalPlan.review})]){
    db.prepare('update room_lines set meta=? where id=?').run(impossible,finalMessage.id);
    assert.equal(totalChecks(),originalScores,'Ignored malformed, incompatible or conflicting evidence');
  }
  db.prepare('update room_lines set meta=? where id=?').run(oldMeta,finalMessage.id);
  assert.deepEqual(queryLegacy(),originalRating);
  console.log('PASS. Old unversioned scores stay on disk but cannot steer future assignments.');

  const copyTask=await make({title:'Draft a short email about the API',owner:'Implement a script'});
  const prose=await assignment(copyTask,{target:{title:'Develop a script',path:'script.js'}});
  assert.equal(prose.review.task,'writing');
  assert.equal(prose.review.history.total,0);
  const sourceFile='config/settings.json';
  await work('import',{path:sourceFile,content:'{"note":"Write a speech and publish in production"}'});
  const simple=await work('task',{path:sourceFile,title:'Adjust the delay',owner:'Research alternatives',contains:'Draft a memo'});
  const inspect=await assignment(simple);
  assert.equal(inspect.review.task,'coding');
  assert.equal(inspect.review.requiresHuman,true,'Risk cannot ignore source material');
  console.log('PASS. Meaningful prose in JSON stays writing, embedded text cannot select a model and consequential content still requires human review.');

  // A passing text check never authorizes a change to who can see or edit data.
  const responder=respond;
  for (const autonomy of ['autonomous','custom']){
    await settings(autonomy);
    for(const surprise of [false,true]){
      const guarded=await make({title:surprise?'Set status to Ready':'Change who can read registrations',custom:'builder'});
      const returned=surprise?'{"state":"Ready","allowGuests":true}':after;
      respond=async()=>fence(returned);
      const result=await runTask(guarded);
      assert.equal(result.plan.review.requiresHuman,!surprise);
      assert.equal(result.updated.status,'draft');
      assert.match(result.updated.note,/who can view/);
      assert.ok(result.updated.checks.length&&result.updated.checks.every(c=>c.ok));
      assert.equal(await read(guarded),before);
      const id=result.updated.proposal;
      await work('apply',{...key(guarded),id,confirm:false},403);
      assert.equal(await read(guarded),before);
      const revised=await work('preview',{...key(guarded),expectedAttempt:result.updated.attempt,content:after});
      await work('apply',{...key(guarded),id,confirm:true},409);
      if(surprise){
        assert.equal(revised.comparison.matches,false);
        await work('apply',{...key(guarded),id:revised.id,confirm:true},403);
        assert.equal(await read(guarded),before);
      }
      const deliberate=await work('apply',{...key(guarded),id:revised.id,confirm:true,acceptDifference:surprise});
      assert.equal(deliberate.savedBy,'you');
      assert.equal(deliberate.manualDifference,surprise);
      assert.equal((await read(guarded)).trim(),after);
    }
  }
  for(const [field,startFile,proposal,reason] of [
    ['readers','{"state":"Pending","readers":["organizers"]}',after,/who can view/],
    ['nested','{"state":"Pending","people":[{"viewers":["*"]}]}',after,/who can view/],
    ['changed','{"state":"Pending","nested":{"exportAllowed":false}}','{"state":"Ready","nested":{"exportAllowed":true}}',/who can view/],
    ['unexpected',before,'{"state":"Ready","exportAllowed":true}',/who can view/],
    ['unknown','{"state":"Pending","other":{"slots":[]}}',after,/fields or types/]
  ]){
    await settings('autonomous');
    const path='case/'+field+'.json';
    await work('import',{path,content:startFile});
    const task=await work('task',{path,title:'Tidy the registration settings',contains:'Ready'});
    respond=async()=>fence(proposal);
    const {plan,updated}=await runTask(task);
    if(field!=='unexpected'&&field!=='unknown')assert.ok(plan.review.accessChange&&plan.review.requiresHuman);
    assert.equal(updated.status,'draft',field);
    assert.match(updated.note,reason);
    assert.equal(await read(task),startFile);
    assert.equal((await work('view')).receipts.filter(r=>r.path===path&&r.action==='apply').length,0);
  }
  console.log('PASS. Dropped or changed permissions, output-only export rights and unknown JSON field removals pause before saving.');
  for(const [name,prior,next,state] of [
    ['gate.json','{"gate":"staff"}','{"gate":"all"}','draft'],
    ['mode.json','{"unknown":"staff"}','{"unknown":"all"}','draft'],
    ['gate.yml','gate: staff','gate: all','draft'],
    ['audience.yaml','mode: staff','mode: all','draft'],
    ['ambiguous.json','{"gate":"staff"}','{"gate":"staff","gate":"all"}','blocked'],
    ['legacy.json','{"mode":false,"mode":true}','{"mode":true}','draft']
  ]){
    const path='cases/'+name;
    await work('import',{path,content:prior});
    const task=await work('task',{path,title:'Tidy the registration settings',contains:next.includes('all')?'all':'true'});
    respond=async()=>fence(next);
    const plan=await assignment(task);
    const thread=await complete(await start(plan));
    assert.ok(!thread.active);
    const item=await detail(task);
    assert.equal(item.status,state,name);
    assert.equal(await read(task),prior);
    assert.equal((await work('view')).receipts.filter(r=>r.path===path&&r.action==='apply').length,0);
    if(state==='blocked')assert.ok(item.checks.some(c=>!c.ok&&c.label.includes('duplicate')));
  }
  console.log('PASS. Value-only access changes in JSON and YAML, duplicate keys and a legacy ambiguous source never save automatically.');
  respond=responder;
  await settings('autonomous');
  console.log('PASS. Access changes in a request or unexpected final draft wait for human review in Autonomous and Custom. A revised file invalidates earlier approval.');

  // The small local model returned the provided file record with the
  // requested replacement nested in content. A reply never selects a file.
  const envelope=(task,content=after,change={})=>JSON.stringify({file:task.path,sha256:task.base,content,...change},null,2);
  const replyBefore=respond;
  for(const [kind,format] of [
    ['misdirected',t=>envelope(t,after,{file:'other.json'})],
    ['stale',t=>envelope(t,after,{sha256:'a'.repeat(64)})],
    ['missing hash',t=>JSON.stringify({file:t.path,content:after})],
    ['extra field',t=>envelope(t,after,{approve:true})],
    ['non-string',t=>envelope(t,JSON.parse(after))],
    ['nested',t=>envelope(t,JSON.stringify({file:t.path,content:'Ready',sha256:t.base}))],
    ['duplicate wrapper',t=>envelope(t).replace('{','{"f\\u0069le":"other.json",')],
    ['duplicate inside',t=>envelope(t,'{"state":"Pending","state":"Ready"}')],
    ['bad JSON',t=>envelope(t,'{"state":"Ready"')],
    ['wrong type',t=>envelope(t,'["Ready"]')],
    ['failed user check',t=>envelope(t,'{"state":"Unknown"}')]
  ]){
    const task=await make();
    respond=async()=>fence(format(task));
    const {thread,updated}=await runTask(task);
    assert.equal(updated.status,'blocked',kind+' / '+(updated.status==='failed'?thread.messages.at(-1).body:updated.note));
    assert.equal(await read(task),before,kind);
    assert.equal(updated.receipt,null);
  }
  for(const [autonomy,fields,content,expected] of [
    ['autonomous',{},after,'checked'],['supervised',{},after,'draft'],
    ['custom',{custom:'ask'},after,'draft'],
    ['autonomous',{reviewRequired:true},after,'draft'],
    ['autonomous',{},'{"state":"Ready","gate":"all"}','draft'],
    ['autonomous',{},'{"state":"Ready","other":0}','draft']
  ]){
    await settings(autonomy);
    const task=await make(fields);
    respond=async()=>fence(envelope(task,content));
    const {thread,updated}=await runTask(task);
    assert.equal(updated.status,expected);
    assert.equal(updated.draft,content);
    assert.equal(thread.messages.at(-1).body,fence(envelope(task,content)));
    assert.match(updated.note,/file contents/);
    assert.equal(await read(task),expected==='checked'?content:before);
    if(expected==='checked'){
      await work('undo',{id:updated.receipt,confirm:true});
      assert.equal(await read(task),before);
    }
  }
  await settings('autonomous');
  const recordSource={file:'x',content:'Pending',sha256:'y'};
  await work('import',{path:'record.json',content:JSON.stringify(recordSource)});
  const recordTask=await work('task',{title:'Change the status to Ready',path:'record.json',contains:'Ready'});
  const recordDraft=JSON.stringify({...recordSource,content:'Ready'});
  respond=async()=>fence(recordDraft);
  const reviewedRecord=await runTask(recordTask);
  assert.equal(reviewedRecord.updated.status,'draft');
  assert.equal(reviewedRecord.updated.draft,recordDraft);
  assert.equal(await read(recordTask),JSON.stringify(recordSource));
  respond=replyBefore;

  {
    const file='registration.json',rule=[{field:'doubleClickMs',value:600}];
    for(const text of ['Set doubleClickMs to 600.', 'Use 600 as the doubleClickMs number.',
     '[AI-typed: Codex] Fictional event form. Edit registration.json to set doubleClickMs to 600. Return only JSON.',
     '[AI-typed: Codex] Update registration.json for our sample sign-up form. Use 600 as the doubleClickMs number. Keep everything else intact.',
     'Please set doubleClickMs = 600 ms.']){
      assert.deepEqual(exactGoals(file,text),rule,text);
    }
    for(const text of ['Do not set doubleClickMs to 600.','Set doubleClickMs to 600 or 700.',
     'Edit other.json to set doubleClickMs to 600.', 'Set doubleClickMs to 600.5.', 'Set doubleClickMs to 6000.50',
     'Choose between 400 and 799 ms for doubleClickMs.', 'Use 600 seconds as the doubleClickMs number.',
     'Set count to 600 milliseconds.', 'Set count to 9007199254740993.', 'Keep the delay under 600 ms.']){
      assert.deepEqual(exactGoals(file,text),[],text);
    }
    assert.deepEqual(exactGoals('readme.md','Set count to 600.'),[]);
    assert.deepEqual(exactGoals('foo.json','Set count to 3. Change delta to -1.'),[{field:'count',value:3},{field:'delta',value:-1}]);
    const path='src/delay.json',src='{"doubleClickMs":0}';
    await work('import',{path,content:src});
    await settings('autonomous');
    let job=await work('task',{path,title:'Set doubleClickMs to 600.',contains:'doubleClickMs'});
    assert.deepEqual(job.exactChecks,rule);
    const beforeReply=respond;
    for(const mode of ['autonomous','supervised']){
      await settings(mode);
      const plan=await assignment(await detail(job),{exactChecks:[{field:'doubleClickMs',value:735}]});
      assert.deepEqual(plan.assignment.exactChecks,rule);
      respond=async()=>fence(JSON.stringify({file:path,sha256:job.base,content:'{"doubleClickMs":735}'}));
      const thread=await complete(await start(plan));
      const item=await detail(job);
      assert.equal(item.status,'blocked');
      assert.match(item.note,/600/);
      assert.equal(await read(job),src);
      assert.equal(item.checks.find(c=>c.kind==='number').ok,false);
      assert.equal(db.prepare('SELECT passed FROM room_verified_results WHERE run=?').get(item.run).passed,0);
      assert.deepEqual(thread.messages[0].meta.assignment.exactChecks,rule);
      const forged=await work('preview',{...key(job),expectedAttempt:item.attempt,content:'{"doubleClickMs":735}',exactChecks:[]});
      assert.equal(forged.ok,false);
      await work('apply',{...key(job),id:forged.id,confirm:true},409);
    }
    const good=await work('preview',{...key(job),expectedAttempt:(await detail(job)).attempt,content:'{"doubleClickMs":600}'});
    assert.equal(good.ok,true);
    const update=await work('task',{...key(job),expectedAttempt:good.attempt,path,title:'Use 735 as the doubleClickMs number.',contains:'doubleClickMs'});
    await work('apply',{...key(job),id:good.id,confirm:true},409);
    const valid=await work('preview',{...key(update),expectedAttempt:update.attempt,content:'{"doubleClickMs":735}'});
    const receipt=await work('apply',{...key(update),id:valid.id,confirm:true});
    assert.equal(receipt.checks.find(c=>c.kind==='number').value,735);
    await work('undo',{id:receipt.id,confirm:true});assert.equal(await read(job),src);
    await settings('autonomous');respond=beforeReply;
    console.log('PASS. A plausible wrong number cannot pass, earn credit, or be forced through a stale or forged preview.');
  }
  console.log('PASS. Bound JSON content is recovered once. Eleven unsafe or invalid variants stay blocked. Approval modes, access checks, file records, raw replies and undo survive recovery.');


  // A separate task may legitimately update the file after this preview.
  const original=await make();
  const newOwner=await work('task',{path:original.path,title:'Update the status',owner:'Builder',
    contains:'Ready',excludes:'Pending',reviewRequired:false,custom:'ask'});
  const older=await work('preview',{...key(original),expectedAttempt:original.attempt,content:after});
  const previousPreview=await assignment(await detail(original));
  const changed=await work('preview',{...key(newOwner),expectedAttempt:newOwner.attempt,content:after});
  await work('apply',{...key(newOwner),id:changed.id,confirm:true});
  await start(previousPreview,409);
  await work('apply',{...key(original),id:older.id,confirm:true},409);
  await assignment(await detail(original),{},409);
  assert.equal((await detail(original)).status,'stale');
  assert.equal(await read(original),after);

  const stale=await make();
  const pending=await assignment(stale);
  const edit=await work('preview',{...key(stale),expectedAttempt:stale.attempt,content:after});
  const firstCount=calls.length;
  await revise(await detail(stale),{title:'Implement a revised status value'});
  await start(pending,409);
  await work('apply',{...key(stale),id:edit.id,confirm:true},409);
  await revise(stale,{title:'An older revision'},409);
  assert.equal(await read(stale),before);
  assert.equal(calls.length,firstCount);
  const live=await make();
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  respond=async()=>{await hold;return fence(after)};
  const fresh=await assignment(live);
  assert.ok(fresh.turns.length>1);
  const liveRun=await start(fresh);
  await until(()=>calls.length===firstCount+1,'first turn');
  const corrected=await revise(await detail(live),{title:'Implement the corrected label'});
  release();
  await complete(liveRun);
  assert.equal(calls.length,firstCount+1);
  assert.equal((await detail(live)).version,corrected.version);
  assert.equal((await detail(live)).status,'open');
  assert.equal(await read(live),before);
  console.log('PASS. A new task version invalidates the approval and checked draft. Mid-run corrections stop the next handoff.');

  const stoppable=await make();
  const offset=calls.length;
  respond=async(_,signal)=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve('Stopped'),{once:true}));
  const interrupted=await start(await assignment(stoppable));
  await until(()=>calls.length>offset,'inflight turn');
  await api('stop',interrupted);
  await complete(interrupted);
  assert.equal(calls.length,offset+1);
  assert.equal((await detail(stoppable)).status,'stopped');
  assert.equal(await read(stoppable),before);
  const suspended=await make();
  const shutdown=await start(await assignment(suspended));
  await until(()=>calls.length>offset+1,'shutdown turn');
  stopWorkspaceRuns();
  await complete(shutdown);
  assert.equal((await detail(suspended)).status,'stopped');
  assert.equal(await read(suspended),before);
  console.log('PASS. Stop and workspace shutdown prevent further replies and writes.');

  // Both hosted accounts would succeed. Failing in the second local turn
  // must not query either account, retry, authorize a copy, or change scope.
  const localOnly=await make();
  const baseline={checks:accountChecks.length,hosted:calls.length,scores:totalChecks()};
  const localCalls=[],localChecks=[];
  let lists=0;
  const fixtureVersion=name=>({name,size:1200000000,digest:(name==='fixture-coder'?'a':'b').repeat(64)});
  providers.local={
    list:async()=>{lists++;return ['fixture-coder','fixture-critic','fixture:cloud'].map(fixtureVersion)},
    ready:async(_,signal,model)=>{localChecks.push(model);return {ready:true,model,...fixtureVersion(model)}},
    run:async({onModel,onDelta,model})=>{
      localCalls.push(model);
      onModel(model);
      if(localCalls.length===2){
        onDelta('Partial review');
        throw Error('Fixture adapter suggests a hosted retry via Claude or Codex.');
      }
      onDelta(fence(after));
      return {text:fence(after),model};
    }
  };
  await api('settings',{dynamic:true,dynamicScope:'local',dark:false,autonomy:'autonomous',
    localEnabled:true,localModel:'',internet:'approved'});
  const localPlan=await assignment(localOnly,{dynamicScope:'local'});
  assert.deepEqual(Object.keys(localPlan.connections),['local']);
  assert.ok(localPlan.turns.length>=3&&localPlan.turns.every(turn=>turn.provider==='local'));
  const localRun=await start(localPlan);
  const partial=await complete(localRun);
  const failureLine=partial.messages.at(-1);
  assert.equal(failureLine.state,'failed');
  assert.equal(failureLine.meta.retryScope,'local');
  assert.deepEqual(failureLine.meta.localAlternatives,['fixture-coder']);
  assert.doesNotMatch(failureLine.body,/hosted|claude|codex|cloud|final|complete/i);
  assert.deepEqual(localCalls,['fixture-coder','fixture-critic']);
  assert.deepEqual(localChecks,localCalls);
  assert.equal(partial.messages.filter(m=>m.provider==='local'&&m.state==='done').length,1);
  assert.equal(partial.messages.at(-2).state,'failed');
  assert.equal(lists,1);
  assert.equal((await detail(localOnly)).status,'failed');
  assert.equal(await read(localOnly),before);
  assert.equal(totalChecks(),baseline.scores);
  async function remount(name){
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    const reopened=express();
    reopened.use(express.json());
    const roomAgain=await import('../server/room.js?reopened='+name);
    const workAgain=await import('../server/workbench.js?reopened='+name);
    roomAgain.mountRoom(reopened,wrap,providers);
    workAgain.mountWorkbench(reopened,wrap);
    server=reopened.listen(0,'127.0.0.1');
    if(!server.listening)await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port+'/api/room/';
    return loopback(base,{redirect:'error'}).then(r=>r.json());
  }
  const restored=await remount('automatic');
  assert.equal(restored.settings.dynamicScope,'local');
  assert.equal(restored.settings.dynamic,true);
  assert.equal(restored.settings.localEnabled,true);
  assert.equal((await detail(localOnly)).status,'failed');
  assert.equal((await api('thread/'+localRun.id)).active,null);
  assert.equal(lists,1);
  assert.equal(accountChecks.length,baseline.checks);
  assert.equal(calls.length,baseline.hosted);
  assert.equal(localCalls.length,2);
  assert.deepEqual(localChecks,localCalls);
  assert.deepEqual(violations,[]);
  console.log('PASS. Local only survives a mid-run fault and server remount. Zero hosted probes, fallback turns, re-discovery, child processes or outside requests.');

  for(const dynamicScope of ['local','first']){
    const manual={...restored.settings,dynamicScope,dynamic:false,localEnabled:true,localModel:'fixture-coder',
      assignments:{orchestrator:'codex',builder:'local',auditor:'claude'}};
    await api('settings',manual);
    for(const enabled of [true,false]){
      if(!enabled)await api('settings',{...manual,localEnabled:false,localModel:''});
      const restart=await remount(dynamicScope+'-'+enabled);
      assert.equal(restart.settings.dynamicScope,dynamicScope);
      assert.equal(restart.settings.localEnabled,enabled);
      assert.equal(restart.settings.dynamic,false);
      const roleConfig={dynamic:false,mode:'solo'};
      await assignment(await detail(localOnly),roleConfig,409);
      await assignment(await detail(localOnly),{...roleConfig,dynamicScope:'hosted',assignments:{orchestrator:'claude'}},409);
      await assignment(await detail(localOnly),{...roleConfig,dynamicScope,mode:'pair',assignments:manual.assignments},409);
      assert.equal((await detail(localOnly)).status,'failed');
      assert.equal(await read(localOnly),before);
      assert.equal(accountChecks.length,baseline.checks);
      assert.equal(calls.length,baseline.hosted);
      assert.equal(lists,1);
      assert.equal(localCalls.length,2);
      assert.deepEqual(localChecks,localCalls);
    }
  }
  assert.deepEqual(violations,[]);
  const firstFixture=await make();
  await api('settings',{dynamic:true,dynamicScope:'first',localEnabled:true,localModel:'',dark:false});
  providers.local.run=async()=>{throw Error('Raw provider detail: try a hosted account instead')};
  const retry=await complete(await start(await assignment(firstFixture,{dynamicScope:'first'})));
  const last=retry.messages.at(-1);
  assert.equal(last.state,'failed');
  assert.equal(last.meta.retryScope,'local');
  assert.match(last.body,/Local first stayed on this computer/);
  assert.doesNotMatch(last.body,/Raw provider detail|hosted account/);
  assert.equal(accountChecks.length,baseline.checks);
  assert.equal(calls.length,baseline.hosted);
  assert.deepEqual(violations,[]);
  console.log('PASS. Local first errors stay private and explain how to request online help.');
  console.log('PASS. Manual Local only and Local first persist across server remounts. Pausing local access never authorizes an online account check.');
}finally{
  server.closeAllConnections();
  server.close();
  db.close();
  rmSync(data,{recursive:true,force:true});
}
