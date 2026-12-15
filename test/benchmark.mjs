// Run with node --test test/benchmark.mjs. Real Flux route handlers, private
// copies, receipts and SQLite. No sockets, provider processes or real accounts.
// The benchmark coordinates two sequential tasks. It does not simulate a
// product feature for multi-file execution, measure model quality or time people.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {Socket} from 'node:net';

const tracks=[
  {name:'manual',mode:'pair',autonomy:'autonomous'},
  {name:'solo',mode:'solo',autonomy:'supervised'},
  {name:'automatic',mode:'adaptive',autonomy:'custom'},
  {name:'local-only',mode:'adaptive',autonomy:'autonomous',offline:true}
];
const models=['fixture-coder','fixture-planner','fixture-writer'];
const assignments={orchestrator:'codex',builder:'claude',auditor:'codex'};
const planTitle='Prepare an event plan for registration and help.';
const correctedTitle='Fix accidental double clicks. Keep a deliberate second entry after two seconds.';
const helpTitle='Rewrite the help page to explain the corrected registration behavior.';
const helpPath='help.md',initialHelp='# Sign up\nClick Register.';
const updatedHelp='# Sign up\nA double-click counts once. To register again, wait two seconds.';
const updatedForm=JSON.stringify({doubleClickMs:600});
const hash=text=>createHash('sha256').update(text).digest('hex');
const key=task=>({key:task.key,version:task.version});
const fence=content=>['```',content,'```'].join('\n');
async function until(read){
  const deadline=Date.now()+5000;
  do{
    const result=await read();
    if(result)return result;
    await wait(5);
  }while(Date.now()<deadline);
  throw new Error('The synthetic workflow did not finish.');
}

test('Event project benchmark with scripted providers and a temporary workspace',async t=>{
  const root=mkdtempSync(join(tmpdir(),'flux-benchmark-'));
  const previous={data:process.env.HARNESS_DATA_DIR,models:process.env.HARNESS_ENABLE_MODELS};
  let db;
  t.after(()=>{
    db?.close();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for(const [name,value] of [['HARNESS_DATA_DIR',previous.data],['HARNESS_ENABLE_MODELS',previous.models]]){
      if(value===undefined)delete process.env[name];
      else process.env[name]=value;
    }
    rmSync(root,{recursive:true,force:true});
  });
  process.env.HARNESS_DATA_DIR=root;
  process.env.HARNESS_ENABLE_MODELS='0';
  const outside=[];
  const deny=name=>()=>{outside.push(name);throw Error('Unexpected '+name)};
  t.mock.method(globalThis,'fetch',deny('network request'));
  t.mock.method(Socket.prototype,'connect',deny('socket'));
  for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']){
    t.mock.method(child,name,deny(name));
  }
  syncBuiltinESMExports();
  const storage=await import('../server/db.js');
  assert.equal(storage.dataDir,root);
  db=storage.db;
  const {mountRoom}=await import('../server/room.js');
  const {mountWorkbench}=await import('../server/workbench.js');
  const routes=new Map();
  const register=(path,fn)=>routes.set(path,fn);
  const app={locals:{},post:register,get:register};
  let trial;
  const modelRow=name=>({name,size:1200000000,digest:String(models.indexOf(name)+1).repeat(64)});
  function provider(name){
    return {
      list:async()=>{trial.discovery++;return models.map(modelRow)},
      ready:async(_,signal,model)=>{
        trial.probes.push(name);
        return {ready:true,model:model||trial.name+'-'+name,...(name==='local'?modelRow(model):{})};
      },
      run:async({system,prompt,model,signal,onModel,onDelta})=>{
        const label=model||trial.name+'-'+name;
        onModel(label);
        const context=JSON.parse(prompt);
        trial.calls.push({name,label,context});
        // Only the test decides when to release one deliberately late answer.
        if(trial.hold)await Promise.race([trial.hold.promise,new Promise(resolve=>
          signal.addEventListener('abort',()=>resolve(),{once:true}))]);
        if(signal.aborted)throw Error('Cancelled fixture');
        const text=context.sharedReplies.length===trial.finalIndex?trial.reply:
          (system.startsWith('You are the Auditor ')&&system.includes('Flux-check: doubleClickMs=N'))?
          'I tested the proposed timing.\nFlux-check: doubleClickMs=600':
          // For a full-file agreement the earlier author must supply
          // the entire proposal. A status update is never a match.
          system.includes('Give the reviewer a complete draft')||
          system.includes('If you can recommend one complete file')?trial.reply:
          'Fixture '+label+' handoff '+(context.sharedReplies.length+1)+'. Check the stated criteria.';
        onDelta(text);
        return {model:label,text};
      }
    };
  }
  mountRoom(app,fn=>fn,{codex:provider('codex'),claude:provider('claude'),local:provider('local')});
  mountWorkbench(app,fn=>fn);
  async function api(path,body={},id){
    const handler=routes.get('/api/room/'+path);
    assert.ok(handler,'Missing route '+path);
    let value;
    await handler({body,params:{id}},{json:result=>{value=JSON.parse(JSON.stringify(result))}});
    return value;
  }
  for(const track of tracks)await t.test(track.name+' / '+track.autonomy,async check=>{
    trial={...track,discovery:0,probes:[],calls:[],handoffs:0,approvals:0};
    const dynamic=track.mode==='adaptive',dynamicScope=track.offline?'local':'hosted';
    await api('settings',{assignments,dynamic,dynamicScope,dark:false,autonomy:track.autonomy,
      localEnabled:!!track.offline,localModel:'',internet:track.offline?'offline':'approved'});
    const {project,key:formKey}=await api('work/sample');
    const work=(route,body={})=>api('work/'+route,{project,...body});
    const view=()=>work('view');
    const task=async id=>(await view()).tasks.find(t=>t.key===id);
    const file=path=>work('file',{path});
    const form=await task(formKey);
    const original=await file(form.path);
    assert.deepEqual(JSON.parse(original.content),{doubleClickMs:0});
    assert.deepEqual(form.baseline.map(c=>c.ok),[false,true]);
    await work('import',{path:helpPath,content:initialHelp});
    const help=await work('task',{path:helpPath,title:helpTitle,owner:'Help editor',
      contains:'wait two seconds',custom:'ask'});
    async function preview(job,kind){
      const preview=await api('preview',{projectId:project,assignments,dynamic,dynamicScope,
        mode:track.mode,text:job?.title||planTitle,assignment:job?{...key(job),expectedAttempt:job.attempt}:undefined});
      assert.equal(preview.review.task,kind);
      assert.equal(preview.review.history.total,0,'Fixtures start without cross-track evidence');
      assert.equal(preview.review.kind,track.mode==='solo'?'none':'independent');
      assert.deepEqual(preview.history,[]);
      const lead=preview.turns.find(t=>t.role==='Builder')||preview.turns[0];
      const localChoice={coding:'fixture-coder',writing:'fixture-writer','project planning':'fixture-planner'};
      if(track.offline){
        assert.equal(lead.model,localChoice[kind]);
        assert.ok(preview.turns.every(t=>t.provider==='local'&&models.includes(t.model)));
      }else if(dynamic){
        assert.equal(lead.provider,kind==='coding'?'codex':'claude');
      }else{
        assert.deepEqual(preview.turns.map(t=>t.provider),track.mode==='solo'?['codex']:['claude','codex']);
      }
      if(job){
        assert.ok(preview.text.startsWith(job.title+'\n'));
        assert.equal(preview.assignment.version,job.version);
        const src=JSON.parse(preview.text.split('\n').at(-1));
        assert.equal(src.file,job.path);
        assert.equal(src.sha256,job.base);
        assert.equal(hash(src.content),job.base);
      }
      return preview;
    }
    const start=p=>api('start',{includedUsageOnly:true,token:p.token,confirm:true});
    const finish=run=>until(async()=>{
      const result=await api('thread/:id',{},run.id);
      return result.active?false:result;
    });
    async function deliver(p,reply){
      trial.reply=reply;
      trial.finalIndex=p.turns.length-1;
      const offset=trial.calls.length;
      const result=await finish(await start(p));
      assert.ok(result.messages.every(m=>m.state==='done'));
      assert.equal(result.messages.at(-1).body,reply);
      const actual=trial.calls.slice(offset);
      assert.equal(actual.length,p.turns.length);
      for(const [i,call] of actual.entries()){
        assert.equal(call.name,p.turns[i].provider);
        assert.equal(call.context.brief,p.text);
        assert.deepEqual(call.context.priorThread,[]);
        assert.deepEqual(call.context.sharedReplies,result.messages.slice(1,i+1).map(m=>
          ({role:m.role,author:m.provider,text:m.body})));
        if(i)trial.handoffs++;
      }
      return result.messages.at(-1);
    }
    const scored=()=>db.prepare('SELECT v.* FROM room_verified_results v JOIN room_runs u ON u.id=v.run JOIN rooms r ON r.id=u.room WHERE r.project=?').all(project);
    await deliver(await preview(null,'project planning'),'Builder fixes registration. Help editor updates guidance.');
    assert.equal(scored().length,0,'A planning message is not test evidence');
    async function interrupt(job,kind,correct){
      const p=await preview(job,kind);
      trial.reply=fence('{"doubleClickMs":9000}');
      trial.finalIndex=0;
      trial.hold=Promise.withResolvers();
      const count=trial.calls.length;
      const run=await start(p);
      await until(()=>trial.calls.length>count);
      try{
        if(correct)await work('task',{...key(job),expectedAttempt:(await task(job.key)).attempt,path:job.path,title:correctedTitle,owner:job.owner,
          contains:'doubleClickMs',custom:'builder',sourceHash:original.hash});
        else await api('stop',run);
      }finally{
        trial.hold.resolve();
        trial.hold=null;
      }
      const thread=await finish(run);
      assert.equal(thread.messages.at(-1).state,correct?'failed':'stopped');
      assert.equal(trial.calls.length,count+1);
      assert.equal((await file(job.path)).hash,job.base);
      assert.equal((await task(job.key)).status,correct?'open':'stopped');
    }
    const pending=await preview(form,'coding');
    await interrupt(form,'coding',true);
    await assert.rejects(start(pending),{status:409});
    assert.equal(scored().length,0);
    const corrected=await task(formKey);
    assert.equal(corrected.title,correctedTitle);
    assert.equal(corrected.version,form.version+1);
    async function implement(job,kind,content){
      const p=await preview(job,kind);
      const final=await deliver(p,fence(content));
      let current=await task(job.key);
      const waiting=track.autonomy==='supervised'||(track.autonomy==='custom'&&job.custom!=='builder');
      assert.equal(current.status,waiting?'draft':'checked');
      if(waiting){
        assert.equal((await file(job.path)).hash,job.base);
        const edit=await work('preview',{...key(current),expectedAttempt:current.attempt,content:current.draft});
        const exact={...key(current),id:edit.id,confirm:true};
        await work('apply',exact);
        await assert.rejects(work('apply',exact),{status:409});
        trial.approvals++;
        current=await task(job.key);
      }
      const saved=await file(job.path);
      assert.equal(current.status,'checked');
      assert.equal(current.owner,job.owner);
      assert.equal(saved.content,content);
      if(track.mode!=='solo')assert.equal(current.comparison?.matches,true);
      assert.equal(saved.hash,hash(content));
      const receipt=(await view()).receipts.find(r=>r.id===current.receipt);
      assert.equal(receipt.before,job.base);
      assert.equal(receipt.after,saved.hash);
      assert.ok(receipt.checks.length&&receipt.checks.every(c=>c.ok));
      assert.equal(receipt.checks.filter(c=>c.kind==='readback').length,1);
      assert.equal(receipt.checks.filter(c=>c.kind==='sample').length,kind==='coding'?2:0);
      const score=scored().find(r=>r.line===final.id);
      assert.equal(score.task,kind);
      assert.equal(score.model,final.model);
      assert.equal(score.provider,final.provider);
      assert.equal(score.passed,1);
      return receipt;
    }
    const code=await implement(corrected,'coding',updatedForm);
    await interrupt(help,'writing',false);
    assert.equal(scored().length,1);
    assert.equal((await task(formKey)).receipt,code.id);
    const docs=await implement(await task(help.key),'writing',updatedHelp);
    const closed=await view();
    assert.equal(closed.receipts.filter(r=>r.action==='apply').length,2);
    assert.equal(scored().length,2);
    assert.deepEqual((await task(formKey)).baseline.map(c=>c.ok),[true,true]);
    const delay=JSON.parse((await file(form.path)).content).doubleClickMs;
    assert.ok(delay>180&&delay<=2000);
    assert.match((await file(helpPath)).content,/double-click counts once.*wait two seconds/);
    await work('undo',{id:docs.id,confirm:true});
    assert.equal((await file(form.path)).hash,code.after);
    assert.equal((await file(helpPath)).content,initialHelp);
    await work('undo',{id:code.id,confirm:true});
    assert.equal((await file(form.path)).hash,original.hash);
    assert.deepEqual((await task(form.key)).baseline.map(c=>c.ok),[false,true]);
    assert.equal((await view()).receipts.filter(r=>r.action==='undo').length,2);
    assert.equal(trial.calls.length,{manual:8,solo:5,automatic:10,'local-only':10}[track.name]);
    assert.equal(trial.handoffs,{manual:3,solo:0,automatic:5,'local-only':5}[track.name]);
    assert.equal(trial.approvals,{supervised:2,custom:1,autonomous:0}[track.autonomy]);
    assert.ok(trial.probes.length>0);
    assert.ok(trial.probes.every(name=>(name==='local')===!!track.offline));
    assert.equal(trial.discovery>0,!!track.offline);
    assert.deepEqual(outside,[]);
    check.diagnostic(JSON.stringify({track:track.name,simulatedHostedTurns:trial.calls.filter(c=>c.name!=='local').length,
      simulatedLocalTurns:trial.calls.filter(c=>c.name==='local').length,automaticHandoffs:trial.handoffs,
      manualFileApprovals:trial.approvals,failedBaselineChecks:form.baseline.filter(c=>!c.ok).length,
      verifiedChecks:code.checks.length+docs.checks.length,verifiedFiles:scored().length,
      privateChangesUndone:(await view()).receipts.filter(r=>r.action==='undo').length,
      externalCalls:outside.length}));
  });
});
