// Check the completed handoff from the real room into the private file API.
// All providers and devices are in-memory fixtures. No model, account or server.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Socket} from 'node:net';
import {syncBuiltinESMExports} from 'node:module';
import child from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';

test('Only a fully bound, independently reviewed local file record can recover missing formatting',async t=>{
 const home=mkdtempSync(join(tmpdir(),'flux-reply-'));
 const oldData=process.env.HARNESS_DATA_DIR;
 process.env.HARNESS_DATA_DIR=home;process.env.HARNESS_ENABLE_MODELS='0';
 const blocked=[];
 const deny=name=>()=>{blocked.push(name);throw Error('Unexpected '+name)};
 t.mock.method(globalThis,'fetch',deny('fetch'));t.mock.method(Socket.prototype,'connect',deny('network'));
 for(const fn of ['exec','execFile','execFileSync','execSync','fork','spawn','spawnSync'])t.mock.method(child,fn,deny(fn));
 syncBuiltinESMExports();
 const {db}=await import('../server/db.js');
 const {mountRoom,stopWorkspaceRuns}=await import('../server/room.js');
 const {mountWorkbench,exactGoals}=await import('../server/workbench.js');
 t.after(()=>{
   stopWorkspaceRuns();db.close();
   if(oldData===undefined)delete process.env.HARNESS_DATA_DIR;else process.env.HARNESS_DATA_DIR=oldData;
   rmSync(home,{recursive:true,force:true});
   t.mock.restoreAll();syncBuiltinESMExports();
   assert.deepEqual(blocked,[]);
 });
 const routes=new Map(),register=(path,fn)=>routes.set(path,fn);
 const app={locals:{},get:register,post:register};
 const models=['test-coder','test-general'];
 const row=name=>({name,size:1200000000,digest:String(models.indexOf(name)+1).repeat(64)});
 let input;
 function mock(provider){
  return {
   list:async()=>models.map(row),hardware:async()=>({specs:{kind:'unified',ramGB:24,budgetGB:16,os:{platform:'darwin'},disk:{freeGB:100}},availableGB:14}),
   ready:async(_,signal,model)=>({ready:true,model:model||'test-'+provider,...(model?row(model):{})}),
   run:async({system,prompt,model,onModel,onDelta,signal})=>{
    const role=system.match(/^You are the (\w+) /)[1];
    const ctx=JSON.parse(prompt);const n=ctx.sharedReplies.length;
    assert.deepEqual(ctx.sharedReplies,input.seen);assert.equal(ctx.brief,input.approved);
    const label=model||'test-'+provider;
    const text=n===input.last?input.final:role==='Auditor'?input.audit:role==='Builder'?'I propose the specified value.':'Check the updated file.';
    input.seen.push({author:provider,role,text});onModel(label);onDelta(text);
    if(input.interruption&&n===input.last){
      assert.equal(provider,'codex');
      await wait(45);
      if(input.interruption==='stop'){
        if(!signal.aborted)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
        throw Error('Stopped');
      }
      throw Object.assign(Error('Codex sent conflicting confirmations.'),{confirmationConflict:true});
    }
    return {model:label,text};
   }
  };
 }
 mountRoom(app,f=>f,{local:mock('local'),codex:mock('codex'),claude:mock('claude')});
 mountWorkbench(app,f=>f);
 async function api(route,body={},id){
  let result;
  await routes.get('/api/room/'+route)({body,params:{id}},{json:value=>result=JSON.parse(JSON.stringify(value))});
  return result;
 }
 const wrap=(task,content,extra={})=>JSON.stringify({file:task.path,sha256:task.base,content,...extra},null,2);
 const correct='{"doubleClickMs": 684}';
 const standard='Implement the fix for the sample sign-up form. The required doubleClickMs is 684.';
 const fence=s=>['```json',s,'```'].join('\n');
 async function run({interruption,title=standard,privateStop=false,reply=x=>wrap(x,correct),audit='Flux-check: doubleClickMs=684',autonomy='autonomous',custom='ask',reviewRequired=false,hosted=false,solo=false}={}){
  const controls={dynamic:true,dynamicScope:hosted?'hosted':'local'};
  if(hosted)await api('settings',{...controls,localEnabled:true,dark:false,autonomy,internet:'approved'});
  await api('settings',{...controls,dark:false,localEnabled:!hosted,localModel:'',internet:hosted?'approved':'offline',autonomy});
  const {project,key}=await api('work/sample'),work=(name,body={})=>api('work/'+name,{project,...body});
  const [old]=(await work('view')).tasks,path=old.path,initial=await work('file',{path});
  const job=await work('task',{key,version:old.version,expectedAttempt:old.attempt,path,title,contains:'doubleClickMs',owner:'Builder',sourceHash:initial.hash,custom,reviewRequired});
  const p=await api('preview',{text:title,mode:solo?'solo':'round',projectId:project,...controls,history:false,assignment:{key,version:job.version,expectedAttempt:job.attempt}});
  assert.equal(p.turns.length,solo?1:4);
  assert(p.turns.every(x=>(x.provider==='local')!==hosted));
  if(!solo)assert.equal(p.review.kind,'independent');
  input={interruption,last:p.turns.length-1,audit,final:reply(job),seen:[],approved:p.text};
  const {id,run}=await api('start',{token:p.token,confirm:true,includedUsageOnly:true});
  if(interruption==='stop'||interruption==='stop and conflict'){
    for(let i=0;i<100&&!input.seen.length;i++)await wait(10);
    assert.equal(input.seen.length,1);
    await api('stop',{id,run});
  }
  let thread;
  for(let i=0;i<220;i++){thread=await api('thread/:id',{},id);if(!thread.active)break;await wait(15)}
  assert.equal(!!thread.active,false);assert.equal(input.seen.length,p.turns.length);
  const view=await work('view'),jobAfter=view.tasks[0];
  if(interruption){
    const expected=interruption.startsWith('stop')?'stopped':'failed';
    assert.equal(p.turns[0].provider,'codex');
    for(const load of [thread,await api('thread/:id',{},id)]){
      const line=load.messages.find(x=>x.run===run&&x.provider==='codex');
      assert.equal(line.state,expected);
      assert.equal(line.body,interruption==='stop'?input.final:'');
    }
    const stored=db.prepare("SELECT body,chunks FROM room_lines WHERE run=? AND provider='codex'").get(run);
    assert.equal(stored.body,interruption==='stop'?input.final:'');
    assert.equal(stored.chunks,interruption==='stop'?1:0);
    assert.equal(jobAfter.status,expected);
    assert.equal(jobAfter.proposal,null);
    assert.equal(jobAfter.draft,null);
  }else if(!privateStop)assert.equal(thread.messages.at(-1).body,input.final.trim());
  const file=await work('file',{path});
  const performance=db.prepare('SELECT passed FROM room_verified_results WHERE run=?').all(run).map(x=>x.passed);
  if(jobAfter.status!=='checked'){
    assert.equal(file.hash,initial.hash);assert.equal(view.receipts.length,1);assert.equal(jobAfter.receipt,null);
  }
  return {item:jobAfter,work,initial,file,receipts:view.receipts,performance,plan:p};
 }
 for(const interruption of ['conflict','stop','stop and conflict']){
   await t.test('A streamed Codex line after reload, no score or save · '+interruption,async()=>{
     const q=await run({hosted:true,solo:true,interruption,reply:()=>fence(correct)});
     assert.deepEqual(q.performance,[]);
     assert.equal(q.file.hash,q.initial.hash);
     assert.equal(q.receipts.length,1);
   });
 }
 async function approve(result,expected=correct){
   const {item,work,file,initial,receipts,performance,plan}=result;
   assert.equal(item.status,'draft',item.note);assert.equal(item.localDraft,true);
   assert.deepEqual(plan.assignment.exactChecks,[{field:'doubleClickMs',value:684}]);
   assert.equal(receipts.length,1);assert.equal(file.hash,initial.hash);assert.deepEqual(performance,[]);
   assert.equal(item.draft,expected);assert.ok(item.review.localRecord);
   assert.equal(item.checks.length,6);assert(!item.checks.some(c=>c.kind==='readback'));assert(item.checks.every(x=>x.ok));
   assert.match(item.note,/file contents/);assert.match(item.note,/Review the draft/);
   const confirm={key:item.key,version:item.version,id:item.proposal,confirm:true};
   await assert.rejects(work('apply',{...confirm,confirm:false}),e=>e.status===403);
   const r=await work('apply',confirm);
   const read=()=>work('file',{path:item.path});
   assert.equal((await read()).content,expected);
   assert.equal(r.after,(await read()).hash);assert.equal(r.before,initial.hash);assert.equal(r.checks.length,7);
   assert(r.checks.every(x=>x.ok));assert(r.comparison.matches&&!r.comparison.self);
   assert.equal(r.team.final.provider,'local');assert.equal(r.team.final.role,'Builder');
   assert.equal(r.team.compared.role,'Auditor');assert.equal(r.team.matchesFinal,true);
   assert.equal(r.savedBy,'you');
   assert.deepEqual(db.prepare('SELECT passed FROM room_verified_results WHERE run=?').all(item.run).map(x=>x.passed),[1]);
   await assert.rejects(work('apply',confirm),e=>e.status===409);
   await work('undo',{id:r.id,confirm:true});assert.equal((await read()).hash,initial.hash);
   await assert.rejects(work('undo',{id:r.id,confirm:true}),e=>e.status===409);
   assert.equal((await read()).hash,initial.hash);
 }
 await t.test('A complete local record becomes a checked draft until approved. One save, one Undo.',async()=>{
   const result=await run();assert.equal(result.item.review?.localRecord?.layoutChanged,true);
   await approve(result);
 });
 await t.test('Key order, tabs, CRLF and a trailing newline survive manual approval',async()=>{
   const content='{\r\n\t"doubleClickMs": 684\r\n}\r\n';
   const r=await run({reply:x=>'\n   '+JSON.stringify({content,sha256:x.base,file:x.path})+'\r\n'});
   await approve(r,content);
 });
 await t.test('A value change alone does not claim the layout changed',async()=>{
   const content='{\n  "doubleClickMs": 684\n}';
   const r=await run({reply:x=>wrap(x,content)});
   assert.equal(r.item.review?.localRecord?.layoutChanged,false);assert.doesNotMatch(r.item.note,/layout changed/);
   await approve(r,content);
 });
 await t.test('A stale approval cannot save an edited local draft',async()=>{
   const {item,work,initial}=await run(),key={key:item.key,version:item.version};
   const next=await work('preview',{...key,content:'{"doubleClickMs":685}',expectedAttempt:item.attempt});
   assert.equal(next.ok,false);
   for(const id of [item.proposal,next.id])await assert.rejects(work('apply',{...key,id,confirm:true}),e=>e.status===409);
   assert.equal((await work('file',{path:item.path})).hash,initial.hash);
 });
 await t.test('An amended builder reply cannot be used to approve an earlier record',async()=>{
   const {item,work,initial}=await run();
   db.prepare('UPDATE room_lines SET body=body||? WHERE id=?').run(' after',item.review.localRecord.line);
   await assert.rejects(work('apply',{key:item.key,version:item.version,id:item.proposal,confirm:true}),e=>e.status===409);
   assert.equal((await work('file',{path:item.path})).hash,initial.hash);
 });
 await t.test('A different revision saved to this copy invalidates the review',async()=>{
   const {item,work,initial}=await run();
   const other=await work('task',{path:item.path,title:'Set doubleClickMs to 695.',contains:'doubleClickMs',sourceHash:initial.hash});
   const key={key:other.key,version:other.version};
   const patch=await work('preview',{...key,expectedAttempt:other.attempt,content:'{"doubleClickMs":695}'});
   await work('apply',{...key,id:patch.id,confirm:true});
   await assert.rejects(work('apply',{key:item.key,version:item.version,id:item.proposal,confirm:true}),e=>e.status===409);
   assert.equal((await work('file',{path:item.path})).content,'{"doubleClickMs":695}');
 });
 await t.test('Literal requirements are separate from a model recommendation and ignore unrelated prose',()=>{
   const use=s=>exactGoals('delay.json',s);
   assert.deepEqual(use(standard),[{field:'doubleClickMs',value:684}]);
   assert.deepEqual(use('The required retryLimit is 3. Set retryLimit to 3.'),[{field:'retryLimit',value:3}]);
   assert.deepEqual(use('The required delayMs is 90 ms.'),[{field:'delayMs',value:90}]);
   for(const line of ['The old delayMs is 684.','The required delayMs is 684 or 690.','The required delayMs is 684?',
       'Is the required delayMs 684?', 'The required delayMs is 684 if possible.','The required retryLimit is 2 ms.',
       'The required retryLimit is -0.','The required delay is 9007199254740993.','The required value is 2.2.'])
    assert.deepEqual(use(line),[],line);
 });
 const negative=[
  ['leading BOM',x=>'\ufeff'+wrap(x,correct)],['trailing BOM',x=>wrap(x,correct)+'\ufeff'],
  ['invisible separator',x=>'\u200b'+wrap(x,correct)],['non-breaking space',x=>wrap(x,correct)+'\u00a0'],
  ['short hash',x=>wrap(x,correct,{sha256:x.base.slice(0,63)})],['upper hash',x=>wrap(x,correct,{sha256:x.base.toUpperCase()})],
  ['different name case',x=>wrap(x,correct,{file:'Registration.json'})],['similar character',x=>wrap(x,correct,{file:'regіstration.json'})],
  ['relative path',x=>wrap(x,correct,{file:'./'+x.path})],['parent folder',x=>wrap(x,correct,{file:'../'+x.path})],
  ['non-JSON payload',x=>wrap(x,'684')],['wrapper with comment',x=>fence(wrap(x,correct))+' completed'],
  ['NUL in payload',x=>wrap(x,correct+'\0')],['nested code block',x=>wrap(x,fence(correct))],
  ['lone surrogate',x=>wrap(x,correct+'\ud801')],['unknown key',x=>wrap(x,correct,{sha256:undefined,sha:'x'})],
  ['plain duplicate key',x=>wrap(x,correct).replace('{','{"content":"first",')],
  ['number written as a fraction',x=>wrap(x,'{"doubleClickMs":684.0}')],
  ['number in scientific notation',x=>wrap(x,'{"doubleClickMs":6.84e2}')],
  ['no record',()=>correct],['no content',x=>JSON.stringify({file:x.path,sha256:x.base})],
  ['prose before',x=>'Updated\n'+wrap(x,correct)],['prose after',x=>wrap(x,correct)+'\nDone'],
  ['multiple objects',x=>wrap(x,correct)+'\n'+wrap(x,correct)],['wrapper in array',x=>'['+wrap(x,correct)+']'],
  ['mixed formatting',x=>'```json\n'+wrap(x,correct)],['stale fingerprint',x=>wrap(x,correct,{sha256:'f'.repeat(64)})],
  ['wrong file',x=>wrap(x,correct,{file:'other.json'})],['extra instruction',x=>wrap(x,correct,{approved:true})],
  ['encoded duplicate key',x=>wrap(x,correct).replace('{','{"f\\u0069le":"other.json",')],
  ['duplicate payload key',x=>wrap(x,'{"doubleClickMs":684,"doubleClickMs":684}')],
  ['nested record',x=>wrap(x,wrap(x,correct))],['not a string',x=>wrap(x,JSON.parse(correct))],
  ['extra field',x=>wrap(x,'{"doubleClickMs":684,"other":1}')],['wrong type',x=>wrap(x,'{"doubleClickMs":"684"}')],
  ['wrong key',x=>wrap(x,'{"retryLimit":684}')],['invalid JSON',x=>wrap(x,'{"doubleClickMs":684')],
  ['null inner field',x=>wrap(x,'{"doubleClickMs":null}')],['empty record unchanged',x=>wrap(x,'{"doubleClickMs":0}')]
 ];
 for(const [name,reply] of negative)await t.test('Refuses '+name,async()=>{
  const {item,performance}=await run({reply});assert.equal(item.status,'blocked');assert(!performance.includes(1));
 });
 for(const [name,options] of [
   ['hosted model',{hosted:true}],['solo role',{solo:true}],
 ])await t.test('Does not reinterpret an unfenced '+name,async()=>{
   const {item,performance}=await run(options);assert.equal(item.status,'blocked');assert.deepEqual(performance,[]);
 });
 for(const [name,options] of [
   ['supervised mode',{autonomy:'supervised'}],['ask-first rule',{autonomy:'custom'}],
   ['explicit approval',{reviewRequired:true}],['consequential wording',{title:standard+' Change who can export registrations.'}],
   ['different recommendation',{audit:'Flux-check: doubleClickMs=685'}],['missing recommendation',{audit:'Unable to verify.'}],
 ])await t.test('No automatic change with '+name,async()=>{
   const {item}=await run(options);assert(['blocked','draft'].includes(item.status),item.note);
   if(['supervised mode','ask-first rule','explicit approval'].includes(name))assert.equal(item.status,'draft');
 });
 await t.test('The team cannot override an explicit value by agreeing on a different one',async()=>{
  const {item,performance}=await run({reply:x=>wrap(x,'{"doubleClickMs":685}'),audit:'Flux-check: doubleClickMs=685'});
  assert.equal(item.status,'blocked');assert(!performance.includes(1));
 });
 for(const [name,reply] of [
   ['oversized record',x=>wrap(x,' '.repeat(40001)+correct)],
   ['escaped duplicate',x=>wrap(x,'{"doubleClickMs":684,"doubleClick\\u004ds":684}')],
   ['private instruction',x=>wrap(x,'{"doubleClickMs":684,"advice":"AGENTS.md"}')]
 ])await t.test('No draft or credit for '+name,async()=>{
  const {item,performance}=await run({reply,privateStop:true});assert(['failed','blocked'].includes(item.status));
  assert.equal(item.proposal,null);assert.deepEqual(performance,[]);
 });
 await t.test('No inference from agreement alone when the user provided no precise target',async()=>{
   const {item}=await run({title:'Fix the sample registration delay.'});assert.equal(item.status,'blocked');
 });
 await t.test('Fenced file fails if both models agree on a number contrary to the request',async()=>{
   const {item}=await run({reply:()=>fence('{"doubleClickMs":685}'),audit:'Flux-check: doubleClickMs=685'});
   assert.equal(item.status,'blocked');assert.equal(item.checks.find(c=>c.kind==='number')?.ok,false);
 });
 await t.test('A normal fenced file still saves on a reviewed team',async()=>{
   const {item,file}=await run({reply:()=>fence(correct)});assert.equal(item.status,'checked');assert.equal(file.content,correct);
 });

 await t.test('Local preview shows a minimum JSON example, with the actual approved source and no wrapper to copy',async()=>{
  const {item,plan,initial}=await run();
  assert.equal(plan.assignment.exactChecks[0].value,684);
  assert(plan.text.includes(fence(initial.content)),plan.text);
  assert(plan.text.includes(initial.hash));
  assert(!plan.text.includes('"sha256":'));
  assert.equal(plan.text.split('```').length,3);
  assert.match(plan.text,/only the updated JSON/);
  assert.equal(item.status,'draft');
 });
 await t.test('The source presentation is restricted to fresh local numeric assignments',async()=>{
  for(const opts of [{hosted:true},{solo:true},{title:'Fix the sample registration delay.'}]){
   const {plan,initial}=await run(opts);
   const payload=JSON.parse(plan.text.split('\n').at(-1));
   assert.deepEqual(payload,{file:'registration.json',sha256:initial.hash,content:initial.content});
  }
 });
 await t.test('A model following the local preview saves only the full, correct fenced contents',async()=>{
  const {item,receipts,file,initial,work}=await run({reply:()=>fence(correct)});
  assert.equal(item.status,'checked');assert(!item.localDraft);assert.equal(receipts.length,2);
  assert.equal(file.content,correct);assert.equal(receipts[0].savedBy,'flux');
  assert.equal(receipts[0].checks.length,7);assert(receipts[0].checks.every(x=>x.ok));
  await work('undo',{id:receipts[0].id,confirm:true});
  assert.equal((await work('file',{path:item.path})).hash,initial.hash);
 });
 const pad=' '.repeat(8192);
 for(const [name,reply] of [
  ['leading',x=>pad+wrap(x,correct)],['trailing',x=>wrap(x,correct)+pad],
  ['middle',x=>wrap(x,correct).replace('file":','file":'+pad)],
  ['in the file',x=>wrap(x,'{'+pad+'"doubleClickMs":684}')],
  ['escaped lines',x=>wrap(x,'{'+'\n'.repeat(1000)+'"doubleClickMs":684}')],
  ['escaped whitespace',x=>wrap(x,correct).replace('684','\\u0020'.repeat(380)+'684')],
  ['before and after',x=>' '.repeat(40)+wrap(x,correct)+' '.repeat(40)]
 ])await t.test('A mostly blank unfenced record stays blocked, '+name,async()=>{
   const {item,performance}=await run({reply});
   assert.equal(item.status,'blocked',item.note);assert(!item.proposal&&!item.localDraft);
   assert(!performance.includes(1));
 });
 await t.test('Correct extra whitespace at the limit can only become a reviewed draft',async()=>{
   const result=await run({reply:x=>'\r\n'+wrap(x,correct)+' '.repeat(62)});
   await approve(result);
 });
 const view=async(work)=>(await work('view')).tasks[0];
 const checkStale=async({item,initial,work},kind='changed')=>{
  const after=await view(work);
  assert(!after.localDraft);assert.equal(after.localDraftIssue,kind,after.note);
  assert.equal(after.status,'blocked');assert.equal(after.proposal,null);
  assert.equal(after.draft,item.draft);assert.deepEqual(after.checks,[]);
  assert.match(after.note,/nothing was saved/i);
  assert(!after.comparison?.matches);
  await assert.rejects(work('apply',{key:item.key,version:item.version,confirm:true,id:item.proposal}),e=>e.status===409);
  assert.equal((await work('file',{path:item.path})).hash,initial.hash);
  assert.equal((await work('view')).receipts.length,1);
  assert(!db.prepare('SELECT 1 FROM room_verified_results WHERE run=? AND passed=1').get(item.run));
 };
 for(const [role,column] of [['Builder','body'],['Builder','model'],['Auditor','body'],['Auditor','model']]){
  await t.test(role+' '+column+' changed after a draft, a refresh disables the old approval',async()=>{
   const q=await run();
   assert(q.item.localDraft);assert.ok(q.item.localDraftExpires);
   const id=role==='Builder'?q.item.review.localRecord.line:q.item.comparison.line;
   assert.equal(db.prepare('UPDATE room_lines SET '+column+'='+column+'||? WHERE id=?').run('X',id).changes,1);
   await checkStale(q);
  });
 }
 // A build 39 draft was created before there was a separate participation stamp.
 // The original run and its messages still have to agree, including the binary version.
 const legacy=async()=>{
   const q=await run(),{item}=q;
   const {review}=db.prepare('SELECT review FROM work_items WHERE key=?').get(item.key);
   const old=JSON.parse(review);assert(old.check.participants?.hash);delete old.check.participants;delete old.check.proofVersion;
   // A genuine 39 profile also predates the separate copy of the proof
   // in the private preview. Remove both in this synthetic fixture only.
   assert.equal(old.approvalVersion,1);delete old.approvalVersion;
   const {DatabaseSync}=await import('node:sqlite');
   const ledger=new DatabaseSync(join(home,'copies',String(item.project),'ledger.sqlite'));
   try{
     const value=JSON.parse(ledger.prepare('SELECT payload FROM draft WHERE id=?').get(item.proposal).payload);
     assert.match(value.approval,/^[a-f0-9]{64}$/);delete value.approval;
     assert.equal(ledger.prepare('UPDATE draft SET payload=? WHERE id=?').run(JSON.stringify(value),item.proposal).changes,1);
   }finally{ledger.close()}
   assert.equal(db.prepare('UPDATE work_items SET review=? WHERE key=?').run(JSON.stringify(old),item.key).changes,1);
   q.item=await view(q.work);
   assert(!q.item.review.check.participants);assert(q.item.localDraft);
   return q;
 };
 await t.test('An unchanged earlier local draft still accepts one approval and Undo',async()=>await approve(await legacy()));
 for(const [role,key] of [['Builder','role'],['Auditor','role'],['Auditor','provider'],['Auditor','model'],['Auditor','meta'],['Builder','meta']]){
   await t.test('Original '+role+' '+key+' required on older local drafts',async()=>{
     const q=await legacy(),line=role==='Builder'?q.item.review.localRecord.line:q.item.comparison.line;
     const value=key==='meta'?JSON.stringify({localDigest:'f'.repeat(64)}):key==='provider'?'codex':'another';
     assert.equal(db.prepare('UPDATE room_lines SET '+key+'=? WHERE id=?').run(value,line).changes,1);
     await checkStale(q);
   });
 }
 await t.test('A changed version in the approved team blocks the original draft',async()=>{
   const q=await legacy();
   const roster=JSON.parse(db.prepare('SELECT roster FROM room_runs WHERE id=?').get(q.item.run).roster);
   roster[2].localVersion.digest='d'.repeat(64);
   db.prepare('UPDATE room_runs SET roster=? WHERE id=?').run(JSON.stringify(roster),q.item.run);
   await checkStale(q);
 });
 const namedDraft=()=>run({hosted:true,autonomy:'supervised',reply:()=>fence(correct)});
 const setReview=(q,fn)=>{
   const k=q.item.key,orig=JSON.parse(db.prepare('SELECT review FROM work_items WHERE key=?').get(k).review);
   fn(orig);db.prepare('UPDATE work_items SET review=? WHERE key=?').run(JSON.stringify(orig),k);
 };
 const afterScores=q=>db.prepare('SELECT passed FROM room_verified_results WHERE run=?').all(q.item.run).map(x=>x.passed);
 const approveDraft=(q,more={})=>q.work('apply',{key:q.item.key,version:q.item.version,id:q.item.proposal,confirm:true,...more});
 const legacyHosted=async()=>{
   const q=await namedDraft();assert.equal(q.item.status,'draft');
   setReview(q,r=>{assert(r.check.participants?.hash);delete r.check.participants;delete r.check.proofVersion});
   return q;
 };

 const soloDraft=hosted=>run({hosted,solo:true,autonomy:'supervised',reply:()=>fence(correct)});
 await t.test('A single reply without a proposed file keeps its failure message',async()=>{
   const q=await run({solo:true,hosted:true,autonomy:'supervised',reply:()=> 'I could not return a file.'});
   const i=await view(q.work);assert.equal(i.status,'blocked');
   assert(!i.proposal&&!i.localDraftIssue);assert.match(i.note,/one complete file/);
   assert.doesNotMatch(i.note,/older draft/);assert.deepEqual(afterScores(q),[]);
 });
 const mockSoloEdit=(q,change)=>{
   const i=q.item;
   if(change==='roster')return db.prepare("UPDATE room_runs SET roster='[]' WHERE id=?").run(i.run);
   const row=db.prepare("SELECT id,provider,meta FROM room_lines WHERE run=? AND provider IN ('codex','local','claude')").get(i.run);
   if(change==='version')return db.prepare("UPDATE room_lines SET meta=? WHERE id=?").run(JSON.stringify({...JSON.parse(row.meta),localDigest:'8'.repeat(64)}),row.id);
   const fields={model:'another-model',provider:row.provider==='claude'?'codex':'claude',role:'Reviewer',body:fence('{"doubleClickMs": 686}')};
   assert(Object.hasOwn(fields,change));db.prepare('UPDATE room_lines SET '+change+'=? WHERE id=?').run(fields[change],row.id);
 };
 for(const hosted of [true,false]){
  const family=hosted?'hosted':'on-device';
  await t.test('One '+family+' author on an unchanged draft can earn exactly one verified save',async()=>{
    const q=await soloDraft(hosted);assert.equal(q.item.status,'draft');assert.deepEqual(afterScores(q),[]);
    const receipt=await approveDraft(q);assert(receipt.team.matchesFinal&&!receipt.team.compared);assert.deepEqual(afterScores(q),[1]);
    await assert.rejects(approveDraft(q),e=>e.status===409);
    await q.work('undo',{id:receipt.id,confirm:true});assert.deepEqual(afterScores(q),[1]);
  });
  for(const change of ['model','provider','role','body','roster',...hosted?[]:['version']]){
   await t.test('A changed solo '+family+' '+change+' cannot be credited or approved',async()=>{
     const q=await soloDraft(hosted);mockSoloEdit(q,change);await checkStale(q);
     const i=q.item;
     await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
     await assert.rejects(q.work('preview',{key:i.key,version:i.version,expectedAttempt:i.attempt,content:correct}),e=>e.status===409);
   });
  }
 }
 await t.test('A review with speaker records cannot silently become an older format',async()=>{
   const q=await namedDraft();setReview(q,r=>{assert(r.check.participants.first);delete r.check.proofVersion});
   await checkStale(q);
 });
 await t.test('A personal recheck after Undo cannot reuse the old team or its credit',async()=>{
   const q=await legacyHosted(),i=q.item;
   const check=async()=>{const v=await view(q.work);return q.work('preview',{key:i.key,version:i.version,content:correct,expectedAttempt:v.attempt})};
   const own=await check(),receipt=await approveDraft(q,{id:own.id,acceptDifference:true});assert(!receipt.team);
   await q.work('undo',{id:receipt.id,confirm:true});const second=await check();
   assert(second.ok&&!second.comparison?.matches);assert.notEqual(own.id,second.id);
   await assert.rejects(approveDraft(q,{id:own.id,acceptDifference:true}),e=>e.status===409);
   const saved=await approveDraft(q,{id:second.id,acceptDifference:true});
   assert(!saved.team);assert.equal(saved.savedBy,'you');assert.deepEqual(afterScores(q),[]);
   await q.work('undo',{id:saved.id,confirm:true});assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
 });
 await t.test('An older single author without a recorded identity requires personal approval',async()=>{
   const q=await soloDraft(true),i=q.item;setReview(q,r=>{delete r.writer});
   const v=await view(q.work);assert.equal(v.localDraftIssue,'unbound');assert.equal(v.proposal,null);
   await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
   const p=await q.work('preview',{key:i.key,version:i.version,content:i.draft,expectedAttempt:i.attempt});
   await assert.rejects(approveDraft(q,{id:p.id}),e=>e.status===403);
   const saved=await approveDraft(q,{id:p.id,acceptDifference:true});
   assert(!saved.team);assert.deepEqual(afterScores(q),[]);await q.work('undo',{id:saved.id,confirm:true});
 });
 for(const change of ['unchanged','role','model','provider','Builder','roster']){
  await t.test('Older hosted preview must get a fresh personal check before saving · '+change,async()=>{
   const q=await legacyHosted(),i=q.item;
   const id=i.review.check.evidence.line,final=i.review.check.participants.final;
   if(change==='Builder')db.prepare('UPDATE room_lines SET model=? WHERE id=?').run('changed',final);
   if(['role','model','provider'].includes(change))db.prepare('UPDATE room_lines SET '+change+'=? WHERE id=?').run(change==='role'?'Builder':change==='provider'?'codex':'changed',id);
   if(change==='roster')db.prepare("UPDATE room_runs SET roster='[]' WHERE id=?").run(i.run);
   const t=await view(q.work);assert.equal(t.status,'blocked');assert.equal(t.localDraftIssue,'unbound');
   assert.equal(t.proposal,null);assert.equal(t.draft,correct);assert.deepEqual(t.checks,[]);
   assert.equal(t.review.kind,'unverified');assert(!t.comparison?.matches);assert(!t.difference);
   assert.match(t.note,/Check changes/);
   await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
   assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
   await assert.rejects(q.work('preview',{key:i.key,version:i.version,content:i.draft,expectedAttempt:i.attempt-1}),e=>e.status===409);
   const preview=await q.work('preview',{key:i.key,version:i.version,content:i.draft,expectedAttempt:i.attempt});
   assert.notEqual(preview.id,i.proposal);assert.equal(preview.ok,true);
   assert(!preview.comparison.matches&&!preview.comparison.available);
   assert.match(preview.comparison.label,/who reviewed this older draft/);
   assert.equal((await view(q.work)).review.kind,'unverified');
   await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
   await assert.rejects(approveDraft(q,{id:preview.id}),e=>e.status===403);
   const receipt=await approveDraft(q,{id:preview.id,acceptDifference:true});
   assert.equal(receipt.savedBy,'you');assert(receipt.manualDifference&&!receipt.team&&!receipt.comparison?.matches);
   assert.equal((await view(q.work)).review.kind,'unverified');
   assert.equal((await q.work('file',{path:i.path})).content,correct);assert.deepEqual(afterScores(q),[]);
   await assert.rejects(approveDraft(q,{id:preview.id,acceptDifference:true}),e=>e.status===409);
   await q.work('undo',{id:receipt.id,confirm:true});
   assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
  });
 }
 await t.test('A supervised hosted draft earns a positive result only after an unchanged checked save',async()=>{
   const q=await namedDraft();assert.deepEqual(afterScores(q),[]);const receipt=await approveDraft(q);
   assert(receipt.team.matchesFinal&&receipt.comparison.matches);assert.deepEqual(afterScores(q),[1]);
   await assert.rejects(approveDraft(q),e=>e.status===409);
   assert.deepEqual(afterScores(q),[1]);await q.work('undo',{id:receipt.id,confirm:true});
 });
 for(const role of ['Builder','Auditor']){
  await t.test('A changed '+role+' invalidates a supervised hosted draft and cannot earn credit',async()=>{
    const q=await namedDraft(),i=q.item;
    const id=role==='Builder'?i.review.check.participants.final:i.comparison.line;
    db.prepare('UPDATE room_lines SET model=? WHERE id=?').run('replacement',id);
    await checkStale(q);
    const label=role==='Builder'?/builder/i:/reviewer/i;
    assert.match((await view(q.work)).note,label);
    assert.equal((await view(q.work)).review.label,'Review changed');
    await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409&&label.test(e.message));
    assert.deepEqual(afterScores(q),[]);
  });
 }
 for(const key of ['removed','empty','wrong','prior']){
  await t.test('Missing or malformed approval information cannot keep a named review · '+key,async()=>{
    const q=await namedDraft();
    setReview(q,r=>{
      if(key==='removed')delete r.check.participants;
      if(key==='empty')r.check.participants=null;
      if(key==='wrong')r.check.participants.hash='';
      if(key==='prior')r.check.participants.final-=2;
    });
    await checkStale(q);
  });
 }
 await t.test('A pending score from an old build stays private and cannot select agents after personal approval',async()=>{
   const {initReviewPolicy,verifiedHistory}=await import('../server/reviewPolicy.js');
   const q=await legacyHosted(),i=q.item;
   const id=i.review.check.participants.final;
   const old=db.prepare('SELECT model,provider,meta FROM room_lines WHERE id=?').get(id);
   const task=JSON.parse(old.meta).review.task;
   const total=()=>verifiedHistory().filter(x=>x.provider===old.provider&&x.model===old.model&&x.task===task).reduce((n,x)=>n+x.total,0);
   const before=total();
   db.prepare('INSERT INTO room_verified_results VALUES (?,?,?,?,?,?,1,?)').run(i.proposal,i.run,id,task,old.provider,old.model,Date.now());
   assert.equal(total(),before+1);
   initReviewPolicy(db);initReviewPolicy(db);
   assert.equal(total(),before);
   const preview=await q.work('preview',{key:i.key,version:i.version,content:i.draft,expectedAttempt:i.attempt});
   const saved=await approveDraft(q,{id:preview.id,acceptDifference:true});assert(!saved.team);
   initReviewPolicy(db);assert.equal(total(),before);
   assert.deepEqual(afterScores(q),[1]);
   await q.work('undo',{id:saved.id,confirm:true});
   assert.equal(total(),before);
 });
 await t.test('A checked unchanged older draft can finish its original score without double counting',async()=>{
   const {initReviewPolicy}=await import('../server/reviewPolicy.js');
   const q=await namedDraft(),i=q.item;
   const id=i.review.check.participants.final;
   const old=db.prepare('SELECT model,provider,meta FROM room_lines WHERE id=?').get(id);
   db.prepare('INSERT INTO room_verified_results VALUES (?,?,?,?,?,?,1,?)')
     .run(i.proposal,i.run,id,JSON.parse(old.meta).review.task,old.provider,old.model,Date.now());
   const flag=()=>Number(JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get('pending-score:'+i.proposal).value));
   initReviewPolicy(db);assert.equal(flag(),0);
   const saved=await approveDraft(q);assert(saved.team?.matchesFinal);
   assert.equal(flag(),1);assert.deepEqual(afterScores(q),[1]);
   await q.work('undo',{id:saved.id,confirm:true});
 });
 for(const state of ['open','failed','stopped','removed','newer','manual','archived']){
  await t.test('An old success without its exact save stays out of team selection · '+state,async()=>{
   const {initReviewPolicy,verifiedHistory}=await import('../server/reviewPolicy.js');
   const q=await namedDraft(),i=q.item,final=i.review.check.participants.final;
   const old=db.prepare('SELECT model,provider,meta FROM room_lines WHERE id=?').get(final);
   const label='history-fixture-'+state,task=JSON.parse(old.meta).review.task;
   if(state==='manual'){
     const change=await q.work('preview',{key:i.key,version:i.version,expectedAttempt:i.attempt,content:'{"doubleClickMs":684,"edited":true}'});
     const receipt=await approveDraft(q,{id:change.id,acceptDifference:true});
     assert(receipt.manualDifference&&!receipt.team.matchesFinal);
   }else if(state==='removed'){
     db.prepare("DELETE FROM work_items WHERE key=?").run(i.key);
   }else if(state==='newer'){
     db.prepare("UPDATE work_items SET run='later' WHERE key=?").run(i.key);
   }else if(state==='archived'){
     const newer=await q.work('task',{key:i.key,version:i.version,expectedAttempt:i.attempt,path:i.path,title:'Review the sample delay.',contains:'doubleClickMs',sourceHash:i.base,owner:'Builder'});
     assert(newer.version>i.version);
   }else db.prepare('UPDATE work_items SET status=?,review=NULL,draft=NULL,proposal=NULL WHERE key=?').run(state,i.key);
   db.prepare('UPDATE room_lines SET model=? WHERE id=?').run(label,final);
   db.prepare('INSERT INTO room_verified_results VALUES (?,?,?,?,?,?,1,?)').run(i.proposal,i.run,final,task,old.provider,label,Date.now());
   const total=()=>verifiedHistory().filter(x=>x.model===label).reduce((n,x)=>n+x.total,0);
   assert.equal(total(),1);
   initReviewPolicy(db);initReviewPolicy(db);assert.equal(total(),0);
   assert.deepEqual(afterScores(q),[1],'retain the original evidence');
  });
 }
 await t.test('A real save still counts once after a second start, including after Undo',async()=>{
  const {initReviewPolicy,verifiedHistory}=await import('../server/reviewPolicy.js');
  const q=await namedDraft(),i=q.item;
  const total=()=>verifiedHistory().reduce((n,x)=>n+x.total,0);
  initReviewPolicy(db);const before=total();
  const receipt=await approveDraft(q);assert.equal(total(),before+1);
  initReviewPolicy(db);assert.equal(total(),before+1);
  await q.work('undo',{id:receipt.id,confirm:true});initReviewPolicy(db);assert.equal(total(),before+1);
 });
 await t.test('Changing the task proof alone cannot change the owner of a private preview',async()=>{
   const q=await soloDraft(true);
   setReview(q,r=>{assert.equal(r.approvalVersion,1);delete r.approvalVersion});
   await checkStale(q);
 });
 await t.test('A single-model preview that loses its whole author record cannot be reused',async()=>{
   const q=await soloDraft(true),i=q.item;
   db.prepare('UPDATE work_items SET review=NULL WHERE key=?').run(i.key);
   assert.equal((await view(q.work)).localDraftIssue,'unbound');
   await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
   assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);assert.deepEqual(afterScores(q),[]);
 });
 // Upgrade fixtures. All edits here affect throwaway data only.
 async function editLedger(item,table,id,mutate){
  assert(['draft','history'].includes(table));
  const {DatabaseSync}=await import('node:sqlite');
  const ledger=new DatabaseSync(join(home,'copies',String(item.project),'ledger.sqlite'));
  try{
   const entry=JSON.parse(ledger.prepare('SELECT payload FROM '+table+' WHERE id=?').get(id).payload);
   mutate(entry);
   assert.equal(ledger.prepare('UPDATE '+table+' SET payload=? WHERE id=?').run(JSON.stringify(entry),id).changes,1);
  }finally{ledger.close()}
 }
 for(const hosted of [true,false]){
  const location=hosted?'hosted':'local';
  await t.test('An author record cannot predate its two approval marks · '+location,async()=>{
   const q=await soloDraft(hosted),i=q.item;
   await editLedger(i,'draft',i.proposal,entry=>{assert(entry.approval);delete entry.approval});
   setReview(q,r=>{assert(r.writer);delete r.approvalVersion});
   await checkStale(q);
   await assert.rejects(q.work('preview',{key:i.key,version:i.version,expectedAttempt:i.attempt,content:i.draft}),e=>e.status===409);
   assert.deepEqual(afterScores(q),[]);
  });
  for(const shape of ['missing kind','personal flag','text','array','empty','null']){
   await t.test('An incomplete older solo review needs fresh personal approval · '+location+' · '+shape,async()=>{
    const q=await soloDraft(hosted),i=q.item;
    await editLedger(i,'draft',i.proposal,entry=>{delete entry.approval});
    const old=JSON.parse(db.prepare('SELECT review FROM work_items WHERE key=?').get(i.key).review);
    delete old.writer;delete old.approvalVersion;
    if(shape==='missing kind')delete old.kind;
    if(shape==='personal flag')old.personalOnly=true;
    const value=shape==='null'?null:shape==='text'?'5':shape==='array'?[]:shape==='empty'?{}:old;
    db.prepare('UPDATE work_items SET review=? WHERE key=?').run(JSON.stringify(value),i.key);
    assert.equal((await view(q.work)).localDraftIssue,'unbound');
    await assert.rejects(approveDraft(q,{acceptDifference:true}),e=>e.status===409);
    assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
    const p=await q.work('preview',{key:i.key,version:i.version,expectedAttempt:i.attempt,content:i.draft});
    await assert.rejects(approveDraft(q,{id:p.id}),e=>e.status===403);
    const receipt=await approveDraft(q,{id:p.id,acceptDifference:true});
    assert(receipt.manualDifference&&!receipt.team);assert.deepEqual(afterScores(q),[]);
    await q.work('undo',{id:receipt.id,confirm:true});
    assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
   });
  }
  await t.test('Unreconciled successes cannot guide selection between startup steps · '+location,async()=>{
    const q=await soloDraft(hosted),i=q.item;
    const receipt=await approveDraft(q);
    assert(receipt.team.matchesFinal);
    const {DatabaseSync}=await import('node:sqlite');
    const fresh=new DatabaseSync(join(home,'harness.db'));
    const policy=await import('../server/reviewPolicy.js?startup='+location);
    try{
      policy.initReviewPolicy(fresh);
      assert.equal(policy.verifiedHistory().reduce((n,x)=>n+x.passed,0),0);
      const read=()=>new Map([[i.proposal,receipt.team.final]]);
      policy.reconcilePastScores(fresh,read);
      assert.equal(policy.verifiedHistory().reduce((n,x)=>n+x.passed,0),1);
      policy.initReviewPolicy(fresh);
      assert.equal(policy.verifiedHistory().reduce((n,x)=>n+x.passed,0),1);
    }finally{fresh.close()}
    await q.work('undo',{id:receipt.id,confirm:true});
  });
  for(const valid of [true,false]){
    await t.test('Restore past scores when review starts before the database · '+location+' · '+(valid?'matched':'missing'),async()=>{
      const q=await soloDraft(hosted),i=q.item,receipt=await approveDraft(q);
      const {DatabaseSync}=await import('node:sqlite');
      const fresh=new DatabaseSync(join(home,'harness.db'));
      const policy=await import('../server/reviewPolicy.js?early='+location+'-'+valid);
      let reads=0;
      const read=()=>{reads++;return valid?new Map([[i.proposal,receipt.team.final]]):new Map()};
      const count=()=>policy.verifiedHistory().reduce((n,x)=>n+x.passed,0);
      try{
        policy.reconcilePastScores(fresh,read);
        assert.equal(reads,0);
        policy.initReviewPolicy(fresh);
        assert.ok(reads>0);assert.equal(count(),Number(valid));
        policy.initReviewPolicy(fresh);
        assert.equal(count(),Number(valid));
        policy.reconcilePastScores(fresh,()=>new Map());
        assert.equal(count(),0);
      }finally{fresh.close()}
      await q.work('undo',{id:receipt.id,confirm:true});
      assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
    });
  }
  for(const changed of ['none','flag only','plan','different proposal','missing receipt']){
    await t.test('A pending success is rechecked at the instant it becomes eligible · '+location+' · '+changed,async()=>{
      const {initReviewPolicy,verifiedHistory,recordVerifiedOutcome}=await import('../server/reviewPolicy.js');
      const count=()=>verifiedHistory().reduce((n,x)=>n+x.passed,0);
      const q=await soloDraft(hosted),i=q.item,r=await approveDraft(q);
      assert(r.team.matchesFinal);
      const key='pending-score:'+i.proposal;
      const record=db.prepare('SELECT check_id,run,line FROM room_verified_results WHERE check_id=?').get(i.proposal);
      assert(record&&record.run===i.run);
      db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?,'false')").run(key);
      initReviewPolicy(db);
      const before=count();
      if(changed==='plan')db.prepare("UPDATE room_runs SET roster='[]' WHERE id=?").run(i.run);
      if(changed==='missing receipt')await editLedger(i,'history',r.id,o=>{delete o.proposalId});
      if(changed==='flag only')db.prepare("UPDATE settings SET value='true' WHERE key=?").run(key);
      else recordVerifiedOutcome({run:record.run,line:record.line,checkId:changed==='different proposal'?'other-proposal':i.proposal,passed:true});
      assert.equal(count(),before+Number(changed==='none'));
      assert.equal((await q.work('file',{path:i.path})).hash,r.after);
      const visible=(await q.work('view')).receipts.find(x=>x.id===r.id);
      if(changed!=='missing receipt')assert.equal(!!visible.team.unconfirmed,changed!=='none');
      if(changed==='different proposal')assert.equal(db.prepare('SELECT value FROM settings WHERE key=?').get(key).value,'false');
      await q.work('undo',{id:r.id,confirm:true});
      assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
    });
  }
  for(const change of ['unchanged','model','provider','role','roster','request','stage','reply','stamp','pending',
    ...(hosted?['no pinned model']:['version'])]){
   await t.test('Original plan checks prior success independently of the receipt · '+location+' · '+change,async()=>{
    const {initReviewPolicy,verifiedHistory}=await import('../server/reviewPolicy.js');
    const count=()=>verifiedHistory().reduce((n,r)=>n+r.total,0);
    const q=await soloDraft(hosted),i=q.item;
    initReviewPolicy(db);
    const before=count(),r=await approveDraft(q);
    assert(r.team.matchesFinal);assert.equal(count(),before+1);
    assert.match(r.team.final.replyDigest,/^[a-f0-9]{64}$/);
    const who=db.prepare("SELECT * FROM room_lines WHERE run=? AND provider IN ('claude','codex','local')").get(i.run);
    const originalRequest=db.prepare("SELECT id,meta FROM room_lines WHERE run=? AND provider='you'").get(i.run);
    const author={provider:who.provider,model:who.model,role:who.role};
    if(['model','pending'].includes(change))author.model='wrong-author';
    if(change==='provider')author.provider=who.provider==='codex'?'claude':'codex';
    if(change==='role')author.role='Reviewer';
    const update=db.prepare('UPDATE room_lines SET meta=? WHERE id=?');
    if(change==='stage'||change==='version'){
     const m=JSON.parse(who.meta);
     if(change==='stage')m.stage=99;else m.localDigest='d'.repeat(64);
     update.run(JSON.stringify(m),who.id);
    }
    if(change==='reply')db.prepare('UPDATE room_lines SET body=? WHERE id=?').run('replacement',who.id);
    if(change==='request')update.run('{}',originalRequest.id);
    if(change==='roster')db.prepare("UPDATE room_runs SET roster='[]' WHERE id=?").run(i.run);
    if(change==='no pinned model'){
     const request=JSON.parse(originalRequest.meta),m=JSON.parse(who.meta);
     delete request.turns[0].pace;delete m.pace;
     update.run(JSON.stringify(request),originalRequest.id);update.run(JSON.stringify(m),who.id);
     db.prepare('UPDATE room_runs SET roster=? WHERE id=?').run(JSON.stringify(request.turns),i.run);
    }
    db.prepare('UPDATE room_lines SET role=?,provider=?,model=? WHERE id=?').run(author.role,author.provider,author.model,who.id);
    db.prepare('UPDATE room_verified_results SET provider=?,model=? WHERE run=?').run(author.provider,author.model,i.run);
    if(change==='pending')db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('pending-score:'+i.proposal,'true');
    await editLedger(i,'history',r.id,entry=>{
      if(change==='stamp')entry.team.final.replyDigest='x';
      else if(change!=='reply')entry.team.final=author; // Legacy receipt, before the extra reply check.
    });
    initReviewPolicy(db);initReviewPolicy(db);
    assert.equal(count(),before+Number(change==='unchanged'));
    const visible=(await q.work('view')).receipts.find(x=>x.id===r.id);
    assert.equal(!!visible.team.unconfirmed,change!=='unchanged');
    assert.deepEqual(afterScores(q),[1]);assert.equal((await q.work('file',{path:i.path})).hash,r.after);
    await q.work('undo',{id:r.id,confirm:true});
    assert.equal((await q.work('file',{path:i.path})).hash,q.initial.hash);
   });
  }
 }
 await t.test('A solo preview expires after seven days, even with no reviewer',async ctx=>{
   const q=await soloDraft(false),clock=ctx.mock.method(Date,'now',(()=>{const later=Date.now()+7*86400000+1000;return ()=>later})());
   try{await checkStale(q,'expired')}finally{clock.mock.restore()}
 });
 await t.test('A saved draft shows its seven-day limit and stops at expiry even with a fresh tab',async ctx=>{
   const q=await run();const deadline=q.item.localDraftExpires;
   assert.ok(Number.isSafeInteger(deadline)&&Math.abs(deadline-Date.now()-7*86400000)<60000);
   const clock=ctx.mock.method(Date,'now',()=>deadline-1);
   try{
     assert((await view(q.work)).localDraft);
     clock.mock.mockImplementation(()=>deadline);
     await checkStale(q,'expired');
   }finally{clock.mock.restore()}
 });
 await t.test('A changed reviewer still requires a revision after expiry',async ctx=>{
   const q=await run();
   db.prepare('UPDATE room_lines SET model=? WHERE id=?').run('changed-reviewer',q.item.comparison.line);
   const clock=ctx.mock.method(Date,'now',()=>q.item.localDraftExpires+1);
   try{await checkStale(q)}finally{clock.mock.restore()}
 });
 await t.test('A live, unchanged task shows the same expiration on every refresh',async()=>{
   const q=await run();
   for(let i=0;i<3;i++){
    const t=await view(q.work);
    assert.ok(t.localDraft&&t.localDraftExpires&&t.proposal);
    assert.equal(t.localDraftExpires,q.item.localDraftExpires);assert.equal(t.proposal,q.item.proposal);
   }
   await approve(q);
 });
});
