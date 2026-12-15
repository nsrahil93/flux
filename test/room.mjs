// No CLI, account, or model calls. Every provider below is deliberately synthetic.
// Only this test's ephemeral loopback listener may receive an HTTP request.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash as fixtureHash} from 'node:crypto';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import express from 'express';
import {isRecoveredReply,recoverySummary,hasExtraRecovery,canShowUndo,stoppedProgress} from '../web/recovery.js';
import {draftOwner,tabDrafts,projectLabel} from '../web/drafts.js';
import {audience} from '../web/audience.js';

// The new conversation draft belongs to this tab and one exact destination.
// A similar title, another agent or a different project cannot inherit it.
{
 const a={id:11,name:'Willow',created:17,status:'active'},b={...a,id:12},items=[a,b];
 const first=draftOwner(items,a.id),second=draftOwner(items,b.id);
 const empty=draftOwner(items,null),session=tabDrafts();
 assert.notEqual(first.key,second.key);
 assert.notEqual(projectLabel(items,a),projectLabel(items,b));
 assert.equal(projectLabel([a],a),'Willow');
 assert.equal(session.previous(items),null);
 const sample='Willow draft\n  Leave my spacing.';
 session.keep(first,sample);
 assert.equal(session.previous(items),11);
 assert.equal(session.previous([b]),null);
 assert.equal(session.previous([{...a,created:42}]),null);
 assert.equal(session.previous([{...a,status:'done'}]),null);
 assert.equal(session.previous([a,a]),null);
 assert.equal(session.previous([{...a,updated:42}]),11);
 assert.equal(session.read(first),sample);
 assert.equal(session.read(draftOwner([{...a,created:42}],11)),'');
 assert.equal(session.read(second),'');
 assert.equal(session.read(empty),'');
 assert.equal(tabDrafts().read(first),'');
 for(const bad of [undefined,0,-1,1.5,NaN,Infinity,55,'11',{}])assert.equal(draftOwner(items,bad),null);
 assert.equal(draftOwner([a,a],11),null);
 for(const created of [null,undefined,-2,'17',Infinity])assert.equal(draftOwner([{...a,created}],11),null);
 const thread=draftOwner(items,11,{room:'thread-1'});
 const agent=draftOwner(items,11,{agent:7});
 const tool=draftOwner(items,11,{tool:'review'});
 const task=draftOwner(items,11,{assignment:true});
 for(const owner of [thread,agent,tool,task,null])assert.equal(session.read(owner),'');
 session.keep(thread,'Follow-up');session.keep(agent,'Agent');session.keep(tool,'Tool');
 session.keep(task,'Bound revision');session.keep(null,'Invalid');
 assert.equal(session.read(task),'');
 assert.equal(session.read(first),sample);
 assert.equal(session.read(thread),'Follow-up');
 assert.equal(session.read(draftOwner(items,12,{room:'thread-1'})),'');
 assert.equal(session.read(draftOwner(items,11,{room:'thread-2'})),'');
 assert.equal(session.read(draftOwner(items,11,{agent:8})),'');
 assert.equal(session.read(draftOwner(items,11,{tool:'status'})),'');
 assert.equal(session.previous(items),11);
 session.keep(second,'June');session.keep(empty,'General');
 assert.equal(session.previous(items),null);
 assert.equal(session.read(empty),'General');
 session.keep(second,'');
 assert.equal(session.read(second),'');assert.equal(session.read(first),sample);
 session.clear(first);
 assert.equal(session.read(first),'');assert.equal(session.read(thread),'Follow-up');
 assert.equal(session.read(empty),'General');
 console.log('Draft isolation across projects, tasks, tools, agents, tabs and conversations passed.');
}

// Only a normal project selection can become the return target. A receipt
// belongs to one exact draft, even if the user later retypes the same text.
{
 const items=[{id:9,name:'Willow',created:20,status:'active'},{id:10,name:'Juniper',created:30,status:'active'}];
 const first=draftOwner(items,9),second=draftOwner(items,10),blank=draftOwner(items,null);
 const drafts=tabDrafts();
 drafts.keep(first,'Return');
 for(const detail of [{room:'other'},{agent:5},{tool:'review'},{assignment:true}]){
  drafts.keep(draftOwner(items,10,detail),'Separate text');
  assert.equal(drafts.previous(items),9);
 }
 assert.equal(drafts.unavailable(items).length,0);
 assert.equal(drafts.unavailable([items[0]]).length,3);
 assert.equal(drafts.unavailable([items[0],{...items[1],created:42}]).length,3);
 assert.equal(drafts.unavailable([{...items[0],name:'Rename'},items[1]]).length,0);
 assert.equal(drafts.unavailable([items[1]])[0].text,'Return');
 assert.equal(drafts.unavailable([items[1]])[0].owner.label,'Willow');
 drafts.keep(blank,'Unassigned');
 const ticket=drafts.keep(first,'  First\n');
 assert.equal(drafts.keep(draftOwner(items,9),'  First\n'),ticket);
 drafts.keep(second,'Separate');
 assert.equal(drafts.complete({...ticket}),false);
 assert.equal(drafts.complete(null),false);
 assert.equal(drafts.complete(ticket),true);
 assert.equal(drafts.complete(ticket),false);
 assert.equal(drafts.read(second),'Separate');
 assert.equal(drafts.read(blank),'Unassigned');
 assert.equal(drafts.read(first),'');
 assert.equal(drafts.previous(items),10);
 const old=drafts.keep(first,'First');
 const newer=drafts.keep(first,'Newer');
 assert.equal(drafts.complete(old),false);assert.equal(drafts.read(first),'Newer');
 drafts.clear(first);drafts.keep(first,'Newer');
 assert.equal(drafts.complete(newer),false);assert.equal(drafts.read(first),'Newer');
 assert.equal(drafts.keep(draftOwner(items,9,{assignment:true}),'Task'),null);
 assert.equal(drafts.complete(tabDrafts().keep(first,'Newer')),false);
 assert.equal(drafts.unavailable([]).length,5);
 assert.equal(drafts.unavailable([items[1]])[0].text,'Newer');
 assert.equal(drafts.previous([items[1]]),null);
 assert.equal(drafts.read(draftOwner([{...items[0],created:45}],9)),'');
 console.log('Unavailable draft recovery and exact completion after navigation passed.');
}


// Keep the start flag and the number of extra replies independently guarded.
{
 const header={id:1,room:'room',run:'one',state:'done'};
 const turn={provider:'codex',role:'Builder',stage:1};
 const start={...header,provider:'you',meta:{turns:[turn],assignment:{key:'example'}}};
 const normal={...header,id:2,...turn,meta:{stage:1},body:'Draft'};
 const note={...header,id:3,provider:'system',meta:{recovered:true},body:'Separate reply'};
 const reply={...header,id:5,provider:'claude',meta:{recovered:true},body:'Answer'};
 assert.ok(hasExtraRecovery([start,normal,note,reply],'room'));
 assert.equal(hasExtraRecovery([start,normal,note,{...note,id:4},reply],'room'),false);
 for(const flag of [false,true,1,null,'true']){
  const bad={...start,meta:{...start.meta,recovered:flag}};
  assert.equal(hasExtraRecovery([bad,normal,note,reply],'room'),false);
 }
 const receipt={undoState:'available',change:{kind:'updated'},after:'b',before:'a'};
 const saved={after:'b',base:'a'};
 const complete=[start,normal],extra=[...complete,note,reply];
 assert(canShowUndo(receipt,saved,true,complete,'room'));
 assert(canShowUndo(receipt,saved,false,extra,'room'));
 assert(!canShowUndo(receipt,saved,false,[start,reply],'room'));
 assert(!canShowUndo(receipt,saved,false,[...extra,{...reply,id:6}],'room'));
 assert(!canShowUndo(receipt,saved,false,extra,'other'));
 for(const changed of [{change:null},{undoState:'saved-again'},{after:'old'},{before:'other'}]){
   assert(!canShowUndo({...receipt,...changed},saved,false,extra,'room'));
   assert(!canShowUndo({...receipt,...changed},saved,true,complete,'room'));
 }
}

// Read-only display hints are independent of the text or the name of a role.
{
  const record=(provider,body)=>Object.freeze({provider,body,run:'example',state:'done',meta:Object.freeze({recovered:true})});
  const alert=record('system','A separate connection.');
  const draft=record('claude','A sample.');
  assert.equal(recoverySummary([alert,draft]).title,'Recovered reply');
  for(const provider of ['claude','local','codex'])assert.equal(isRecoveredReply({...draft,provider}),true);
  for(const change of [{meta:{}},{meta:{recovered:'true'}},{meta:{recovered:1}},{body:'  '},{body:null},{provider:'tool'},
    {provider:'system'},{provider:'you'},{state:'failed'},{state:'running'},{state:'interrupted'},{state:'stopped'},
    {meta:{},body:'Recovered reply. This reply was saved separately.'}]){
    assert.equal(recoverySummary([alert,{...draft,...change}]),null);
  }
  for(const lines of [[draft],[draft,alert],[alert,{...draft,run:'later'}],[alert,draft,draft],
    [{...alert,state:'failed'},draft],[record('you','A request'),draft]]){
    assert.equal(recoverySummary(lines).title,'Handoff unconfirmed');
  }
  const t=(role,stage,provider='local')=>({role,stage,provider});
  const pair=[t('Builder',1),t('Auditor',2,'claude')];
  assert.deepEqual(audience({turns:pair,history:[]}).repeated,new Set());
  assert.deepEqual(audience({turns:[...pair,t('Builder',3)],history:[]}).repeated,new Set(['Builder']));
  const saved=audience({turns:[t('Auditor',2,'claude'),t('Builder',3,'codex')],history:[],
    carried:[{role:'Builder',author:'local'}],resume:{stages:[2]}});
  assert.deepEqual(saved.repeated,new Set(['Builder']));
  assert.deepEqual(saved.rows.map(row=>row.map(x=>x.stage)),[[],[2,2]]);
}

// A verified file can still be undone after a separate reply. This predicate
// never establishes that the team finished, or authorizes a file operation.
{
  const scope={room:'room-A',run:'run-A',state:'done'};
  const turns=[{provider:'codex',role:'Builder',stage:1},{provider:'claude',role:'Auditor',stage:2}];
  const start={...scope,id:1,provider:'you',meta:{turns,assignment:{key:'demo'}}};
  const steps=turns.map((t,i)=>({...scope,id:i+2,provider:t.provider,role:t.role,body:'Response '+i,meta:{stage:t.stage}}));
  const reply={...scope,id:6,provider:'claude',body:'Separate answer',meta:{recovered:true}};
  const notice={...scope,id:5,provider:'system',body:'Separate channel',meta:{recovered:true}};
  const lines=[start,...steps,reply];
  const okay=x=>hasExtraRecovery(x,scope.room);
  assert.ok(okay(lines));
  assert.ok(okay([start,...steps,notice,reply]));
  for(const who of ['local','codex','claude'])assert.ok(okay([start,...steps,{...reply,provider:who}]));
  const no=x=>assert.equal(okay(x),false);
  for(const bad of [null,[],[start],[reply],[start,...steps],[start,...steps,notice],[start,...steps,reply,reply],
      [start,...steps,notice,notice,reply],[start,reply,...steps],[start,steps[0],reply],[start,steps[1],steps[0],reply],
      [start,...steps,{...notice,meta:{}},reply],[start,...steps,{...notice,body:' '},reply],[start,...steps,{...notice,provider:'you'},reply]])no(bad);
  assert.equal(hasExtraRecovery(lines,'other'),false);
  for(let i=0;i<lines.length;i++){
    for(const diff of [{state:'stopped'},{state:'failed'},{state:'running'},{state:'interrupted'},{id:0},{id:1.1},{room:'elsewhere'},{run:'another'}]){
      no(lines.map((l,j)=>j===i?{...l,...diff}:l));
    }
  }
  for(const diff of [{meta:{}},{meta:{turns}},{meta:{turns:[],assignment:{}}},{provider:'claude'}])no([{...start,...diff},...steps,reply]);
  for(const diff of [{provider:'tool'},{provider:'you'},{provider:'claude'},{role:'Auditor'},{body:' '},{body:null},{meta:{stage:2}},{meta:{stage:1,recovered:true}},{id:3}])
    no([start,{...steps[0],...diff},steps[1],reply]);
  for(const diff of [{meta:{}},{meta:{recovered:1}},{meta:{recovered:'true'}},{body:''},{provider:'you'},{provider:'system'},{id:2}])
    no([start,...steps,{...reply,...diff}]);
  for(const diff of [{run:' '},{room:' '},{id:Number.MAX_SAFE_INTEGER+1}])
    no(lines.map(l=>({...l,...diff})));
  no([start,null,steps[1],reply]);
  for(const bad of [null,{},'1',1.5,0,-1]){
    const planned=[{...turns[0],stage:bad},turns[1]];
    no([{...start,meta:{...start.meta,turns:planned}},{...steps[0],meta:{stage:bad}},steps[1],reply]);
  }
  for(const flag of [null,1,true,'true'])no([start,{...steps[0],meta:{stage:1,recovered:flag}},steps[1],reply]);
  for(const diff of [{run:'other'},{room:''},{state:'failed'},{id:6},{meta:{recovered:1}}])no([start,...steps,{...notice,...diff},reply]);
  assert.ok(okay(Object.freeze(lines.map(l=>Object.freeze(l)))));
  assert.equal(recoverySummary(lines).title,'Handoff unconfirmed');
  console.log('Separate reply after an exact saved turn sequence. Unsafe and incomplete combinations refused.');
}


const data=mkdtempSync(join(tmpdir(),'flux-rooms-test-'));
process.env.HARNESS_DATA_DIR=data;
process.env.HARNESS_ENABLE_MODELS='0';
const localFetch=globalThis.fetch;
const violations=[];
const forbid=action=>()=>{violations.push(action);throw new Error('Unexpected '+action)};
globalThis.fetch=forbid('outgoing fetch');
for(const method of ['spawn','spawnSync','exec','execSync','fork','execFile','execFileSync']) child[method]=forbid(method);
syncBuiltinESMExports();
const {mountRoom}=await import('../server/room.js');
const {recordVerifiedOutcome,verifiedHistory}=await import('../server/reviewPolicy.js');
const H=await import('../server/harness.js');
const {db,getSetting,setSetting}=await import('../server/db.js');
const calls=[],checks=[];
const ready={codex:true,claude:true,local:true};
const installed='fixture:1b',alternate='fixture:2b';
let availableModels=[installed,installed,alternate,'fixture:cloud','other-remote','../other'];
let lists=0,overrideModel='',listPause=null;
let onTurn=async()=>{},onCheck=async()=>{};
let inflight=0,peak=0;
const replacements=new Map();
function fixtureVersion(name){
  return {size:name==='qwen2.5-coder:7b'?4700000000:1400000000,
    digest:fixtureHash('sha256').update(replacements.get(name)??name).digest('hex')};
}
function fake(name) {
  return {
    ready:async (cwd,signal,model)=>{
      assert.ok(existsSync(cwd));
      checks.push(name);
      await onCheck(name);
      if(name==='local')assert.ok([installed,alternate,...availableModels].includes(model));
      return {ready:ready[name],...(name==='local'?fixtureVersion(model):{}),model:name==='local'?(overrideModel||model):undefined,detail:'Test connection unavailable'};
    },
    run:async spec=>{
      const {system,prompt,signal,cwd,onDelta,onModel}=spec;
      assert.ok(existsSync(cwd));
      const call={name,system,context:JSON.parse(prompt),index:calls.length+1,cwd,model:spec.model};
      calls.push(call);
      const model=name==='local'?spec.model:'test-'+name;
      peak=Math.max(peak,++inflight);
      try{
        onModel(model);
        onDelta('Part ');
        const custom=await onTurn(call,signal);
        if(signal.aborted) throw new Error('Stopped');
        const suffix=custom||String(call.index);
        onDelta(suffix);
        return {text:'Part '+suffix,model};
      }finally{inflight--}
    }
  };
}
const providers={codex:fake('codex'),claude:fake('claude'),local:{...fake('local'),list:async()=>{
  lists++;
  if(listPause)await listPause.promise;
  return availableModels.map(name=>({name,...fixtureVersion(name)}));
}}};
const wrap=handler=>async(req,res)=>{
  try{await handler(req,res)}catch(e){res.status(e.status||500).json({error:e.message})}
};
const app=express();
app.use(express.json());
mountRoom(app,wrap,providers);
// The approval handler calls the same transaction as the main Studio endpoint.
app.post('/answer',wrap((req,res)=>res.json(H.answerDecision(req.body.id,req.body.answer,req.body.version))));
const server=app.listen(0,'127.0.0.1');
if(!server.listening) await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
async function api(route='',body,expected=200) {
  const request=route==='/answer'?route:'/api/room'+route;
  const response=await localFetch(base+request,{method:body===undefined?'GET':'POST',
    body:JSON.stringify(body),redirect:'error',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(5000)});
  const result=await response.json();
  assert.equal(response.status,expected,request+' returned '+response.status+' '+(result.error||''));
  return result;
}
const thread=id=>api('/thread/'+id);
const preview=(text,props={},status=200)=>api('/preview',{text,mode:'round',dynamic:false,...props},status);
const start=(plan,props={},status=200)=>api('/start',{includedUsageOnly:true,token:plan.token,confirm:true,...props},status);
const pin=(room,line,status=200)=>api('/pin',{room,line},status);
const status=run=>db.prepare('SELECT status FROM room_runs WHERE id=?').get(run).status;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {resolve,promise}};
async function until(predicate,description) {
  const expires=Date.now()+4000;
  do {
    const value=await predicate();
    if(value)return value;
    await wait(8);
  }while(Date.now()<expires);
  throw new Error('Timeout waiting for '+description);
}
const complete=({id,run},wanted='done')=>until(async()=>{
  const value=await thread(id);
  if(value.active)return;
  assert.equal(status(run),wanted);
  return value;
},'completion of '+run);

async function stream(id) {
  const response=await localFetch(base+'/api/room/events/'+id,{redirect:'error',signal:AbortSignal.timeout(6000)});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/text\/event-stream/);
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let remainder='';
  return {
    async match(test) {
      for(;;) {
        const end=remainder.indexOf('\n\n');
        if(end<0){
          const {done,value}=await reader.read();
          assert.ok(!done,'stream closed before expected event');
          remainder+=value;
          continue;
        }
        const frame=remainder.slice(0,end);
        remainder=remainder.slice(end+2);
        if(!frame.startsWith('data: '))continue;
        const item=JSON.parse(frame.slice(6));
        if(test(item))return item;
      }
    },
    close:()=>reader.cancel()
  };
}

try {
  const initial=await api();
  assert.deepEqual(initial.threads,[]);assert.deepEqual(initial.projects,[]);
  assert.equal(initial.facts,0);assert.equal(checks.length,0);
  assert.equal(initial.settings.localEnabled,false);
  assert.equal(initial.settings.dynamicScope,'hosted');
  assert.equal(initial.settings.localModel,'');
  assert.equal(initial.settings.autonomy,'autonomous');
  assert.equal(initial.settings.internet,'approved');
  const settings={dark:true,dynamic:true,dynamicScope:'hosted',assignments:{orchestrator:'claude',builder:'codex',auditor:'claude',specialist:'codex'},localEnabled:false,localModel:'',autonomy:'autonomous',internet:'approved'};
  const current=(await api('/settings',{...settings,settingsStamp:initial.settingsStamp})).settingsStamp;
  assert.notEqual(initial.settingsStamp,current);
  assert.equal((await api()).settingsStamp,current);
  const privatePrefs=await api('/settings',{...settings,internet:'offline',settingsStamp:current});
  await api('/settings',{...settings,dark:false,settingsStamp:current},409);
  assert.equal((await api()).settings.internet,'offline');
  const mismatch=await preview('Draft a note',{settingsStamp:current},409);
  assert.match(mismatch.error,/another window/);
  assert.equal(checks.length,0);
  await api('/settings',{...settings,settingsStamp:privatePrefs.settingsStamp});
  assert.deepEqual((await api()).settings,settings);
  assert.deepEqual(getSetting('personalSettings'),settings);
  await api('/settings',{...settings,dark:'on'},400);
  assert.deepEqual((await api()).settings,settings);
  await api('/settings',{...settings,dark:false,dynamic:false});
  assert.equal((await api()).settings.dynamic,false);
  assert.equal((await api()).settings.dark,false);
  assert.equal(checks.length,0);
  console.log('PASS. Clean workspace, dark appearance and dynamic/manual settings persist with no provider checks.');

  // Built-in tools produce real, isolated project steps and source-linked notes.
  const local=await api('/tool',{tool:'plan',text:'Plan an open house\n- Choose a date\n- Confirm the venue'});
  const linked=await thread(local.id);
  const projectId=linked.project;
  assert.ok(Number.isSafeInteger(projectId));
  assert.equal((await api()).projects[0].steps.length,2);
  const context={room:local.id,projectId};
  await api('/tool',{...context,tool:'status',text:'What is next?'});
  await api('/tool',{...context,tool:'review',text:'Review these notes',attachment:{name:'minutes.md',text:'TODO: Invite the panel\nDecision: Meet Friday'}});
  const review=(await thread(local.id)).messages.at(-1);
  assert.equal(review.provider,'tool');
  assert.match(review.meta.artifact.text,/Line 1.*Invite the panel/);
  await pin(local.id,review.id,400);
  await api('/tool',{text:'   ',tool:'auto'},400);
  const attachmentOnly=await api('/tool',{tool:'review',attachment:{name:'test.md',text:'TODO: Verify the date'}});
  const attachmentRoom=await thread(attachmentOnly.id);
  assert.ok(attachmentRoom.title.trim() && attachmentRoom.messages[0].body.trim());
  const statusOnly=await api('/tool',{tool:'status'});
  assert.ok((await thread(statusOnly.id)).messages[0].body.trim());
  await preview('Mis-scoped',{room:local.id},409);
  assert.equal(checks.length,0);assert.equal(calls.length,0);
  console.log('PASS. Local plans, project scopes, status, and attachment review work without invoking a provider.');

  await preview(' ',{},400);
  await preview('Prompt',{mode:'unknown'},400);
  await preview('/Users/sample/private.txt',{},400);
  await preview('Read C:\\Users\\sample\\private.txt',{},400);
  await preview('Read D:/Data/private.txt',{},400);
  await preview('Read \\\\server\\share\\report.txt',{},400);
  await preview('Read /home/sample/private.txt',{},400);
  assert.equal(checks.length,0);
  ready.claude=false;
  await preview('Prepare a test report',{dynamic:true},409);
  const fallback=await preview('Draft a memo',{mode:'solo',dynamic:true});
  assert.equal(fallback.turns[0].provider,'codex');
  // Move only the clock in this isolated test process. Never wait 3 minutes.
  const wallClock=Date.now;
  try {
    Date.now=()=>wallClock()+181000;
    await start(fallback,{},409);
  } finally { Date.now=wallClock }
  assert.equal(calls.length,0);
  ready.claude=true;
  const plan=await preview('Draft a short memo',context);
  const stale=await preview('Alternate plan',context);
  const other=await preview('Second thread');
  assert.deepEqual(plan.turns.map(t=>t.role),['Orchestrator','Builder','Auditor','Builder']);
  assert.equal(plan.history.length,0);
  await start(plan,{confirm:false},403);
  await start(plan,{confirm:'true'},403);
  await start({token:'missing'},{},409);
  assert.equal(calls.length,0);
  assert.equal((await thread(local.id)).messages.length,linked.messages.length+4);
  const pause=deferred();
  onTurn=async call=>{if(call.index===1)await pause.promise};
  const sse=await stream(local.id);
  await sse.match(t=>t.active===null);
  const run=await start(plan,{text:'This must not override what was approved',mode:'solo'});
  assert.equal(run.id,local.id);
  const chunk=await sse.match(t=>t.active===run.run && t.messages.at(-1)?.body==='Part ');
  assert.equal(chunk.messages.at(-1).state,'running');
  assert.equal(chunk.messages.at(-1).model,'test-codex');
  await start(plan,{},409);
  await start(other,{},409);
  await preview('Busy',context,409);
  await api('/tool',{...context,tool:'status',text:'Next?'},409);
  await api('/stop',{id:run.id,run:'wrong'},409);
  assert.equal(calls.length,1);
  pause.resolve();
  const finished=await sse.match(t=>!t.active&&t.messages.at(-1)?.run===run.run);
  await sse.close();
  assert.equal(status(run.run),'done');
  assert.equal(peak,1);
  const replies=finished.messages.filter(m=>m.run===run.run);
  assert.equal(replies.length,5);
  assert.equal(replies[0].body,plan.text);
  assert.deepEqual(replies.slice(1).map(m=>m.provider),['codex','claude','codex','claude']);
  for(const [i,c] of calls.entries()){
    assert.equal(c.context.brief,plan.text);
    assert.deepEqual(c.context.priorThread,[]);
    assert.deepEqual(c.context.sharedReplies.map(r=>r.text),replies.slice(1,i+1).map(m=>m.body));
    assert.equal(replies[i+1].chunks,2);
    assert.equal(replies[i+1].model,'test-'+c.name);
    assert.equal(replies[i+1].state,'done');
    assert.equal(existsSync(c.cwd),false);
  }
  assert.equal(calls.length,4);
  await start(stale,{},409);
  assert.equal(calls.length,4);
  console.log('PASS. Previews do not run. Event stream shows partial and final replies. Four ordered handoffs, immutable plan, exclusivity, stale and replay checks passed.');

  const finalLine=replies.at(-1);
  const note=await pin(local.id,finalLine.id);
  const pending=(await api()).decisions.find(d=>d.id===note.id);
  assert.equal(pending.actionType,'leftoff');
  assert.equal(pending.context,finalLine.body);
  assert.equal((await api()).projects[0].left_off||'','');
  const yes={id:note.id,answer:'yes',version:pending.version};
  await api('/answer',{...yes,version:'old'},409);
  await api('/answer',yes);
  assert.equal((await api()).projects[0].left_off,finalLine.body);
  await api('/answer',yes,409);
  assert.equal((await api()).receipts.length,1);
  const pending2=await pin(local.id,replies[1].id);
  const d2=(await api()).decisions.find(d=>d.id===pending2.id);
  H.updateProject(projectId,{left_off:'Edited after review'});
  await api('/answer',{id:pending2.id,answer:'yes',version:d2.version},409);
  assert.equal((await api()).projects[0].left_off,'Edited after review');
  console.log('PASS. Project notes require a versioned approval. Replay and later project edits block the write.');

  onTurn=async()=>{};
  const optIn=await preview('Add a conclusion',{...context,mode:'solo',history:true,dynamic:true});
  assert.ok(optIn.history.some(h=>h.text===finalLine.body));
  assert.ok(!JSON.stringify(optIn.history).includes('Invite the panel'));
  const follow=await start(optIn);
  assert.equal(follow.id,local.id);
  await complete(follow);
  assert.deepEqual(calls.at(-1).context.priorThread,optIn.history);
  const optOut=await preview('Standalone conclusion',{...context,mode:'solo',history:false,assignments:settings.assignments});
  assert.equal(optOut.turns[0].provider,'claude');
  assert.deepEqual(optOut.history,[]);
  await complete(await start(optOut));
  assert.deepEqual(calls.at(-1).context.priorThread,[]);
  console.log('PASS. Continued thread includes only previewed prior messages with opt-in. Opt-out sends an empty history.');

  // Pause an account check while a second tab appends to the same thread.
  // No token may be minted with a pre-check context and a post-check hash.
  const block=deferred(),beforeCheck=checks.length,turnCount=calls.length;
  onCheck=async()=>block.promise;
  const slow=preview('Check this thread',{...context,mode:'solo',history:true},409);
  await until(()=>checks.length>beforeCheck,'account check');
  await api('/tool',{...context,tool:'status'});
  block.resolve();
  const conflict=await slow;
  assert.match(conflict.error,/conversation changed/i);
  assert.ok(!conflict.token);
  onCheck=async()=>{};
  const fresh=await preview('Updated conversation',{...context,mode:'solo',history:true});
  assert.equal(fresh.history.at(-1).text,'Show project status');
  assert.equal(calls.length,turnCount);
  console.log('PASS. Changes during account checks invalidate the preview before any approval token is issued.');

  // Hold both parallel tasks, release the specialist first, and require stable handoff order.
  peak=0;
  const builder=deferred(),specialist=deferred();
  const offset=calls.length;
  onTurn=async call=>{
    if(call.index===offset+2)await builder.promise;
    if(call.index===offset+3)await specialist.promise;
  };
  const parallel=await preview('Implement a function to summarize data',{mode:'parallel',dynamic:true});
  assert.deepEqual(parallel.turns.map(t=>t.stage),[1,2,2,3]);
  const team=await start(parallel);
  await until(()=>inflight===2,'two parallel turns');
  assert.equal(peak,2);
  const second=calls[offset+1],third=calls[offset+2];
  assert.deepEqual(second.context,third.context);
  assert.equal(second.context.sharedReplies.length,1);
  specialist.resolve();
  await until(()=>inflight===1,'specialist finish');
  assert.equal(calls.length,offset+3);
  builder.resolve();
  const parallelResult=await complete(team);
  const parallelReplies=parallelResult.messages.slice(1);
  assert.equal(parallelReplies.length,4);
  assert.deepEqual(calls.at(-1).context.sharedReplies.map(s=>s.text),parallelReplies.slice(0,3).map(m=>m.body));
  assert.equal(calls.at(-1).context.sharedReplies.length,3);
  console.log('PASS. Parallel roles start together and receive identical context. Auditor waits for both and sees stable role order.');

  const beforeStop=calls.length;
  onTurn=async (call,signal)=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
  const stop=await start(await preview('Cancel this sample'));
  await until(()=>inflight===1,'a cancellable turn');
  await api('/stop',stop);
  const halted=await complete(stop,'stopped');
  assert.equal(calls.length,beforeStop+1);
  assert.equal(halted.messages.at(-1).state,'stopped');
  assert.ok(!halted.messages.some(m=>m.state==='running'));
  // A Stop request may finish either side of the terminal event.
  // Only the final state of this exact room and run warrants confirmation.
  {
    const record={done:0,total:halted.messages[0].meta.turns.length};
    assert.deepEqual(stoppedProgress(stop,halted),record);
    assert.equal(stoppedProgress({...stop,id:'another'},halted),null);
    assert.equal(stoppedProgress({...stop,run:'another'},halted),null);
    assert.equal(stoppedProgress(null,halted),null);
    assert.equal(stoppedProgress(stop,null),null);
    const modified=edit=>{
      const t=structuredClone(halted);edit(t,t.messages[0],t.messages[1],t.messages.at(-1));return t;
    };
    for(const mutate of [
      t=>{t.active=stop.run},t=>{delete t.active},t=>{t.id='elsewhere'},
      t=>{t.messages.pop()},t=>{t.messages.push({...t.messages.at(-1),run:'later'})},
      (t,q)=>{q.provider='local'},(t,q)=>{q.state='running'},(t,q)=>{q.meta.turns=[]},
      (t,q)=>{q.meta.resume={completed:'2',total:5}},(t,q)=>{q.meta.resume={completed:0,total:999}},
      (t,q,m)=>{m.room='other'},(t,q,m)=>{m.run='other'},(t,q,m)=>{m.state='failed'},
      (t,q,m)=>{m.state='running'},(t,q,m)=>{m.state='done';m.body=' '},
      (t,q,m)=>{m.role='not a planned role'},(t,q,m)=>{m.meta.stage=-1},(t,q,m)=>{m.provider='system'},
      (t,q,m)=>{m.meta.recovered=true},(t,q,m,end)=>{end.id=m.id},
      (t,q,m,end)=>{end.state='failed'},(t,q,m,end)=>{end.state='done';end.body='Run stopped'},
      (t,q,m,end)=>{end.provider='claude'},(t,q,m,end)=>{end.run='unrelated'}
    ])assert.equal(stoppedProgress(stop,modified(mutate)),null);
    assert.deepEqual(stoppedProgress(stop,modified((t,q,m)=>{m.state='done';m.body='Complete.'})),{...record,done:1});
    assert.deepEqual(stoppedProgress(stop,modified((t,q)=>{q.meta.resume={completed:1,total:record.total+1}})),{done:1,total:record.total+1});
    assert.deepEqual(stoppedProgress(stop,modified((t,q)=>{t.messages.unshift({...q,run:'earlier',id:q.id-1})})),record);
    assert.deepEqual(stoppedProgress(stop,modified(t=>{t.messages.splice(1,1)})),record);
    console.log('PASS. Stop confirmation uses the final status, matching run, finished replies and earlier saved replies only.');
  }

  await api('/stop',stop,409);
  await pin(stop.id,halted.messages[1].id,400);
  const safeHistory=await preview('Resume after stop',{room:stop.id,history:true});
  assert.ok(!safeHistory.history.some(m=>m.text==='Part '));

  const beforeError=calls.length;
  onTurn=async()=>'/Users/test/forbidden.txt';
  const bad=await start(await preview('Reject unsafe reply'));
  const failed=await complete(bad,'failed');
  assert.equal(calls.length,beforeError+1);
  assert.ok(!failed.messages.some(m=>m.provider!=='you' && m.state==='done'));
  assert.ok(!JSON.stringify(failed).includes('forbidden.txt'),'unsafe output must not remain in the room');
  assert.equal((await api()).threads.filter(t=>t.active).length,0);
  onTurn=async()=>{};
  const last=await preview('Simultaneous approvals',{mode:'solo'});
  const prevCalls=calls.length;
  const attempts=await Promise.all([1,2].map(async()=>{
    const r=await localFetch(base+'/api/room/start',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({includedUsageOnly:true,token:last.token,confirm:true})});
    return {status:r.status,result:await r.json()};
  }));
  assert.deepEqual(attempts.map(v=>v.status).sort(),[200,409]);
  const winner=attempts.find(a=>a.status===200).result;
  const accepted=await complete(winner);
  assert.equal(calls.length,prevCalls+1);
  assert.equal(accepted.messages.length,2);
  const replyId=accepted.messages[1].id;
  const previous=(await api()).decisions.length;
  setSetting('yes:real:prefs',{learning_paused:true});
  const blocked=await pin(winner.id,replyId,409);
  assert.match(blocked.error,/Resume learning/);
  setSetting('yes:real:prefs',{learning_paused:false});
  // Protect older rooms imported before provider-side privacy validation.
  const changeBody=db.prepare('UPDATE room_lines SET body=? WHERE id=?');
  changeBody.run('/Users/test/do-not-save.txt',replyId);
  const denied=await pin(winner.id,replyId,400);
  assert.match(denied.error,/private information/i);
  assert.ok(!denied.error.includes('do-not-save'));
  changeBody.run(accepted.messages[1].body,replyId);
  assert.equal((await api()).decisions.length,previous);
  console.log('PASS. Blank tool requests are handled. Paused memory and sensitive replies cannot create a pin proposal.');
  const candidate=await pin(winner.id,accepted.messages[1].id);
  const fact=(await api()).decisions.find(d=>d.id===candidate.id);
  assert.equal(fact.actionType,'remember');
  assert.equal((await api()).facts,0);
  await api('/answer',{id:fact.id,answer:'no',version:fact.version});
  assert.equal((await api()).facts,0);

  // A simulated restart marks orphaned work interrupted. It never retries a turn.
  db.prepare("UPDATE room_runs SET status='running' WHERE id=?").run(winner.run);
  db.prepare("UPDATE room_lines SET state='running' WHERE id=?").run(accepted.messages[1].id);
  mountRoom(express(),wrap,providers);
  assert.equal(status(winner.run),'interrupted');
  assert.equal((await thread(winner.id)).messages.at(-1).state,'interrupted');
  assert.equal(calls.length,prevCalls+1);
  console.log('PASS. Expired and concurrent starts are rejected. Declining a memory leaves it unsaved. Interrupted work never resumes automatically.');
  const allLocal={orchestrator:'local',builder:'local',auditor:'local',specialist:'local'};
  const localPrefs={...settings,dynamic:false,assignments:allLocal,localEnabled:true,localModel:installed};
  const manual={dynamic:false,assignments:allLocal};
  let checkAt=checks.length,callAt=calls.length;
  await api('/local-models',undefined,409);
  await preview('Disabled local',manual,409);
  await preview('Cannot choose a local model via the preview alone',{...manual,localEnabled:true,localModel:installed},409);
  for(const badName of ['fixture:cloud','remote','../outside','https://example.com/model','bad\nmodel',42])
    await api('/settings',{...localPrefs,localModel:badName},400);
  await api('/settings',{...localPrefs,localEnabled:1},400);
  assert.equal(lists,0);
  assert.equal(checks.length,checkAt);
  await api('/settings',{...localPrefs,localModel:''});
  await preview('Choose a model first',manual,409);
  assert.equal(lists,0);
  assert.deepEqual(await api('/local-models'),{models:[installed,alternate]});
  await api('/settings',localPrefs);
  assert.deepEqual((await api()).settings,localPrefs);
  await preview('Stale picker',{...manual,localModel:alternate},409);
  assert.equal(checks.length,checkAt);
  overrideModel=alternate;
  await preview('Different model was returned',manual,409);
  overrideModel='';
  ready.local=false;
  await preview('Unavailable at preview',manual,409);
  ready.local=true;
  const localPreview=await preview('Plan an event. Source https://example.org/event',manual);
  assert.deepEqual(Object.keys(localPreview.connections),['local']);
  assert.equal(localPreview.connections.local.model,installed);
  assert.deepEqual(localPreview.turns.map(t=>t.model),Array(4).fill(installed));
  assert.equal(calls.length,callAt);
  const localRun=await start(localPreview,{localModel:alternate,assignments:settings.assignments});
  const localThread=await complete(localRun);
  assert.deepEqual(calls.slice(callAt).map(c=>[c.name,c.model]),Array(4).fill(['local',installed]));
  assert.ok(checks.slice(checkAt).every(id=>id==='local'));
  assert.equal(localThread.messages.at(-1).model,installed);
  assert.equal(localThread.messages.at(-1).provider,'local');
  const priorLocal=await preview('Same model and prior context',{...manual,room:localRun.id,history:true});
  assert.equal(priorLocal.history.filter(m=>m.author==='local').length,4);
  console.log('PASS. Local models opt in explicitly, use only installed names, and run four isolated turns with no hosted account checks.');

  checkAt=checks.length;
  callAt=calls.length;
  const hostedOnly=await preview('Write a note',{mode:'solo',assignments:{orchestrator:'codex',builder:'local'}});
  const automatic=await preview('Write a newsletter',{dynamic:true,assignments:allLocal});
  assert.deepEqual(automatic.turns.map(t=>t.provider),['codex','claude','codex','claude']);
  assert.ok(!automatic.connections.local);
  await complete(await start(automatic));
  assert.ok(checks.slice(checkAt).every(id=>id!=='local'));
  assert.ok(calls.slice(callAt).every(c=>c.name!=='local'));
  assert.equal(lists,1);
  await api('/settings',{...localPrefs,localEnabled:false});
  await api('/settings',localPrefs);
  await start(priorLocal,{},409);
  await complete(await start(hostedOnly));
  const changedModel=await preview('Invalidate this name',manual);
  await api('/settings',{...localPrefs,localModel:alternate});
  await api('/settings',localPrefs);
  await start(changedModel,{},409);
  const hold=deferred();
  checkAt=checks.length;
  onCheck=async()=>hold.promise;
  const delayed=preview('Local readiness pending',manual,409);
  await until(()=>checks.length>checkAt,'local readiness');
  await api('/settings',{...localPrefs,localEnabled:false});
  await api('/settings',localPrefs);
  hold.resolve();
  await delayed;
  onCheck=async()=>{};
  listPause=deferred();
  const delayedList=api('/local-models',undefined,409);
  await until(()=>lists===2,'model list');
  await api('/settings',{...localPrefs,localEnabled:false});
  listPause.resolve();
  await delayedList;
  listPause=null;
  await api('/settings',localPrefs);
  console.log('PASS. Dynamic and manual hosted modes never query local models. Pending local approvals and discovery are invalidated on any switch or model change.');

  callAt=calls.length;
  const disappearing=await preview('No fallback',manual);
  ready.local=false;
  const unavailableModel=await complete(await start(disappearing),'failed');
  assert.equal(calls.length,callAt);
  assert.match(unavailableModel.messages.at(-1).body,/local model/i);
  ready.local=true;
  const gate=deferred();
  onTurn=async()=>gate.promise;
  const combo=await preview('Draft and check together',{mode:'pair',assignments:{builder:'codex',auditor:'local'}});
  assert.match(combo.reason,/mixed team/);
  const mixedRun=await start(combo);
  await until(()=>inflight===1,'first mixed turn');
  await api('/settings',{...localPrefs,localEnabled:false},409);
  await api('/settings',{...localPrefs,localModel:alternate},409);
  await api('/settings',{...localPrefs,dark:false});
  gate.resolve();
  await complete(mixedRun);
  assert.deepEqual(calls.slice(callAt).map(c=>c.name),['codex','local']);
  assert.equal(calls.at(-1).context.sharedReplies[0].author,'codex');
  assert.equal(calls.at(-1).model,installed);
  onTurn=async()=>{};
  await api('/settings',{...localPrefs,localEnabled:false});
  console.log('PASS. Approved model availability is rechecked before each local turn. Mixed teams require explicit roles and lock local settings while active.');
  // A stale or incomplete request must never determine where a private task goes.
  const dynamicLocal={dynamic:true,dynamicScope:'local'};
  const dynamicMixed={dynamic:true,dynamicScope:'mixed'};
  const localAutoSettings={...localPrefs,...dynamicLocal,localModel:''};
  const mixedAutoSettings={...localAutoSettings,...dynamicMixed};
  await api('/settings',{...settings,dynamicScope:'outside'},400);
  await api('/settings',{...settings,dynamicScope:'local'},409);
  await preview('Not opted in',dynamicLocal,409);
  await preview('Unknown scope',{dynamic:true,dynamicScope:'outside'},400);
  await api('/settings',localAutoSettings);
  assert.equal((await api()).settings.dynamicScope,'local');
  let priorLists=lists;
  checkAt=checks.length;
  await preview('Older client',{dynamic:true},409);
  await preview('Conflicting scope',dynamicMixed,409);
  assert.equal(checks.length,checkAt);
  assert.equal(lists,priorLists);
  const coder='test-coder:7b',writer='test-writer:8b';
  availableModels=[writer,coder,installed,'fixture:cloud'];
  const allLocalAuto=await preview('Implement an API',dynamicLocal);
  assert.deepEqual(Object.keys(allLocalAuto.connections),['local']);
  assert.equal(allLocalAuto.dynamicScope,'local');
  assert.deepEqual(allLocalAuto.turns.map(t=>t.model),[coder,coder,installed,coder]);
  assert.deepEqual(allLocalAuto.connections.local.models,[coder,installed]);
  assert.equal(allLocalAuto.connections.local.model,coder);
  assert.equal(allLocalAuto.turns.filter(t=>t.provider!=='local').length,0);
  assert.equal(checks.length,checkAt);
  callAt=calls.length;
  const baseRun=providers.local.run;
  providers.local.run=async spec=>({...await baseRun(spec),localMemory:{
    before:{count:1,bytes:1234567890,extra:'private fixture name'},
    after:{count:2,bytes:3234567890},providerOnly:'private fixture name'
  }});
  const autoRun=await start(allLocalAuto,{dynamicScope:'hosted',turns:[{provider:'codex'}],localModel:writer});
  const autoThread=await complete(autoRun);
  providers.local.run=baseRun;
  assert.equal(autoThread.messages[0].meta.dynamicScope,'local');
  for(const m of autoThread.messages.slice(1))assert.deepEqual(m.meta.localMemory,
   {before:{count:1,bytes:1234567890},after:{count:2,bytes:3234567890}});
  assert.doesNotMatch(JSON.stringify(autoThread),/private fixture name/);
  assert.doesNotMatch(JSON.stringify(calls.slice(callAt)),/private fixture name|localMemory|1234567890|3234567890/);
  assert.deepEqual(autoThread.messages[0].meta.turns,allLocalAuto.turns);
  assert.deepEqual(autoThread.messages.slice(1).map(m=>m.model),allLocalAuto.turns.map(t=>t.model));
  assert.deepEqual(calls.slice(callAt).map(c=>c.model),allLocalAuto.turns.map(t=>t.model));
  assert.ok(checks.slice(checkAt).every(k=>k==='local'));
  assert.equal(checks.length,checkAt+4);
  availableModels=[writer];
  const oneModel=await preview('Write a memo',{...dynamicLocal,mode:'parallel'});
  assert.ok(oneModel.turns.every(t=>t.provider==='local'&&t.model===writer));
  assert.match(oneModel.reason,/one installed model/i);
  overrideModel=installed;
  callAt=calls.length;
  await complete(await start(oneModel),'failed');
  assert.equal(calls.length,callAt);
  overrideModel='';
  console.log('PASS. Local dynamic selection requires matching consent and supports an empty preferred model. Every approved local model is frozen, rechecked and identified without hosted contact.');

  const pendingScope=await preview('Pending local team',dynamicLocal);
  await api('/settings',mixedAutoSettings);
  await api('/settings',localAutoSettings);
  await start(pendingScope,{},409);
  listPause=deferred();
  priorLists=lists;
  const duringList=preview('Scope changed during discovery',dynamicLocal,409);
  await until(()=>lists>priorLists,'discovery before scope change');
  await api('/settings',mixedAutoSettings);
  listPause.resolve();
  await duringList;
  listPause=null;
  checkAt=checks.length;
  await preview('No local consent',dynamicLocal,409);
  availableModels=['vendor:cloud','fake-remote'];
  await preview('Should not start a hosted team',dynamicMixed,409);
  assert.equal(checks.length,checkAt);
  availableModels=[coder,writer];
  const singleMixed=await preview('Draft a newsletter',{...dynamicMixed,mode:'solo'});
  assert.deepEqual(Object.keys(singleMixed.connections),['local']);
  assert.equal(singleMixed.turns[0].model,writer);
  await complete(await start(singleMixed));
  assert.ok(checks.slice(checkAt).every(k=>k==='local'));
  assert.equal(calls.at(-1).name,'local');
  ready.codex=ready.claude=false;
  await preview('No hosted reviewer',dynamicMixed,409);
  ready.codex=true;
  const duo=await preview('Draft a newsletter',{...dynamicMixed,mode:'pair'});
  assert.deepEqual(duo.turns.map(t=>[t.provider,t.model]),[['local',writer],['codex',undefined]]);
  callAt=calls.length;
  const delayReview=deferred();
  onTurn=async call=>{if(call.name==='local')await delayReview.promise};
  const duoRun=await start(duo);
  await until(()=>inflight===1,'locked local first turn');
  await api('/settings',localAutoSettings,409);
  await api('/settings',{...mixedAutoSettings,localEnabled:false},409);
  delayReview.resolve();
  await complete(duoRun);
  assert.deepEqual(calls.slice(callAt).map(c=>c.name),['local','codex']);
  assert.equal(calls.at(-1).context.sharedReplies[0].author,'local');
  onTurn=async()=>{};
  ready.claude=true;
  const disableAuto=await preview('Changing scope',dynamicMixed);
  await api('/settings',{...mixedAutoSettings,localEnabled:false});
  const reset=(await api()).settings;
  assert.equal(reset.dynamic,false);
  assert.equal(reset.dynamicScope,'hosted');
  assert.equal(reset.localEnabled,false);
  await start(disableAuto,{},409);
  console.log('PASS. Scope changes invalidate approvals and in-progress discovery. Mixed solo stays local. Mixed teams need both kinds of provider. Disabling local access resets dynamic selection.');
  const adaptive={mode:'adaptive',dynamic:true};
  await api('/settings',{...settings,internet:'always'},400);
  await api('/settings',{...settings,autonomy:'always'},400);
  await api('/settings',settings);
  const unapproved=await preview('Draft a memo',adaptive);
  await api('/settings',{...settings,autonomy:'supervised',internet:'trusted'});
  await start(unapproved,{},409);
  ready.claude=false;
  const self=await preview('Deploy the API to production',adaptive);
  assert.equal(self.review.kind,'self');
  assert.equal(self.review.requiresHuman,true);
  assert.equal(self.autonomy,'supervised');
  assert.equal(self.internet,'trusted');
  assert.equal(self.turns.length,3);
  const selfRun=await start(self,{turns:[],review:{kind:'independent',requiresHuman:false}});
  const selfThread=await complete(selfRun);
  assert.ok(selfThread.messages.every(message=>message.meta.review.label==='Self-reviewed'));
  assert.deepEqual(selfThread.messages.at(-1).meta.review,self.review);
  assert.match(calls.at(-1).system,/fresh review/i);
  assert.match(calls.at(-1).system,/person to review/);
  assert.notEqual(calls.at(-1).cwd,calls.at(-2).cwd);
  ready.claude=true;
  console.log('PASS. Changed settings revoke pending approvals. The only available hosted provider receives a fresh self-check prompt. Risk labels persist.');

  const first={...adaptive,dynamicScope:'first'};
  const firstSettings={...localAutoSettings,dynamicScope:'first',autonomy:'custom',internet:'offline'};
  const oldHosted=await preview('Pending manual preview',{mode:'solo'});
  checkAt=checks.length;
  priorLists=lists;
  await api('/settings',{...settings,internet:'offline'});
  await preview('No offline hosted checks',adaptive,409);
  await preview('No manual hosted checks',{mode:'solo'},409);
  await api('/settings',{...mixedAutoSettings,internet:'offline'});
  await preview('No offline mixed accounts',{...dynamicMixed,mode:'adaptive'},409);
  assert.equal(checks.length,checkAt);
  assert.equal(lists,priorLists);
  await api('/settings',firstSettings);
  assert.deepEqual((await api()).settings,firstSettings);
  await start(oldHosted,{},409);
  callAt=calls.length;
  checkAt=checks.length;
  availableModels=[];
  const unavailable=await preview('Write a memo',first,409);
  assert.match(unavailable.error,/new preview/);
  assert.equal(unavailable.localPause,true);
  assert.equal(unavailable.token,undefined);
  await preview('Bypass dynamic scope',{mode:'solo'},409);
  await preview('Old client',adaptive,409);
  availableModels=[writer];
  const freshLocal=await preview('Draft a memo',{...first,evidence:[{passed:0,total:10}],reviewRequired:true});
  assert.equal(freshLocal.turns.length,1);
  assert.equal(freshLocal.review.requiresHuman,false);
  assert.equal(freshLocal.review.history.total,0);
  const doneLocal=await start(freshLocal,{dynamicScope:'mixed'});
  const resultLocal=await complete(doneLocal);
  assert.deepEqual(verifiedHistory(),[],'completed text never counts as evidence');
  const observation={run:doneLocal.run,line:resultLocal.messages.at(-1).id,checkId:'fixture-check',passed:false};
  assert.throws(()=>recordVerifiedOutcome({...observation,run:selfRun.run}),/attributable/);
  assert.throws(()=>recordVerifiedOutcome({...observation,line:resultLocal.messages[0].id}),/attributable/);
  assert.throws(()=>recordVerifiedOutcome({...observation,passed:'true'}),/verified check/);
  assert.equal(recordVerifiedOutcome({...observation,model:coder,provider:'claude',task:'coding'}),true);
  assert.equal(recordVerifiedOutcome({...observation,passed:true}),false);
  assert.equal(recordVerifiedOutcome({...observation,checkId:'attempt-two'}),false);
  assert.deepEqual(verifiedHistory().map(row=>({...row})),[{task:'writing',provider:'local',model:writer,passed:0,total:1}]);
  // A pre-upgrade negative result belongs to the exact saved version only.
  const oldLine=db.prepare('SELECT meta FROM room_lines WHERE id=?').get(observation.line).meta;
  const oldRoster=db.prepare('SELECT roster FROM room_runs WHERE id=?').get(observation.run).roster;
  const storedVersions=new Map([[writer,fixtureVersion(writer).digest]]);
  const updateRoster=db.prepare('UPDATE room_runs SET roster=? WHERE id=?');
  const updateMeta=db.prepare('UPDATE room_lines SET meta=? WHERE id=?');
  const earlier=JSON.parse(oldLine);
  delete earlier.localDigest;
  updateMeta.run(JSON.stringify(earlier),observation.line);
  assert.equal(verifiedHistory(storedVersions).length,1);
  assert.equal(verifiedHistory(new Map([[writer,'e'.repeat(64)]])).length,0);
  for(const roster of [[],[...JSON.parse(oldRoster),...JSON.parse(oldRoster)],['malformed']]){
    updateRoster.run(JSON.stringify(roster),observation.run);
    assert.deepEqual(verifiedHistory(storedVersions),[]);
  }
  updateRoster.run(oldRoster,observation.run);
  updateMeta.run(JSON.stringify({...earlier,stage:-12}),observation.line);
  assert.deepEqual(verifiedHistory(storedVersions),[]);
  updateMeta.run(oldLine,observation.line);

  const revised=await preview('Draft a memo',first);
  assert.equal(revised.review.kind,'self');
  assert.equal(revised.review.history.total,1);
  assert.equal(revised.turns.length,3);
  await complete(await start(revised));
  assert.match(calls.at(-1).system,/fresh review/i);
  // A different file using the same tag cannot inherit the previous failure.
  replacements.set(writer,'new version of the same tag');
  const updatedLocal=await preview('Draft a memo',first);
  assert.equal(updatedLocal.review.history.total,0);
  assert.equal(updatedLocal.turns.length,1);
  replacements.delete(writer);
  assert.equal((await preview('Draft a memo',first)).review.history.total,1);
  assert.ok(calls.every(call=>!JSON.stringify(call.context).includes(fixtureVersion(writer).digest)));
  const localFailure=await preview('Draft another note',first);
  ready.local=false;
  await complete(await start(localFailure),'failed');
  assert.ok(checks.slice(checkAt).every(provider=>provider==='local'));
  assert.ok(calls.slice(callAt).every(call=>call.name==='local'));
  ready.local=true;
  assert.equal(verifiedHistory()[0].total,1);
  console.log('PASS. Local first never probes hosted providers. Only a verified check for the saved model and task can change future review depth.');

  for(const scope of ['local','first']){
    const online={...settings,dynamic:false,localEnabled:true,localModel:writer};
    await api('/settings',online);
    const hostedToken=await preview('Pending online',{mode:'solo'});
    const locked={...online,dynamicScope:scope};
    await api('/settings',{...locked,previousScope:'hosted',dynamic:true});
    await api('/settings',{...locked,previousScope:scope});
    assert.equal((await api()).settings.dynamic,false);
    checkAt=checks.length;
    callAt=calls.length;
    priorLists=lists;
    await start(hostedToken,{},409);
    // A stale settings window and a stale preview cannot loosen the scope.
    await api('/settings',{...online,dark:false,previousScope:'hosted'},409);
    await preview('Implicit hosted role',{mode:'solo'},409);
    await preview('Explicit hosted role',{mode:'solo',dynamicScope:scope,assignments:{orchestrator:'claude'}},409);
    await preview('Old window',{mode:'solo',dynamicScope:'hosted'},409);
    await preview('Manual hybrid',{mode:'pair',assignments:{builder:'local',auditor:'codex'}},409);
    assert.equal(checks.length,checkAt);
    assert.equal(lists,priorLists);
    const localManual=await preview('Manual private team',{...manual,mode:'solo',dynamicScope:scope});
    assert.equal(localManual.dynamicScope,scope);
    assert.deepEqual(Object.keys(localManual.connections),['local']);
    await complete(await start(localManual));
    assert.ok(checks.slice(checkAt).every(key=>key==='local'));
    assert.deepEqual(calls.slice(callAt).map(call=>call.name),['local']);
    const pending=await preview('Paused local team',{...manual,mode:'solo'});
    checkAt=checks.length;
    // Legacy clients used to include an implicit hosted reset when disabling.
    await api('/settings',{...online,localEnabled:false,localModel:''});
    const paused=(await api()).settings;
    assert.equal(paused.dynamicScope,scope);
    assert.equal(paused.localEnabled,false);
    assert.equal(paused.dynamic,false);
    await start(pending,{},409);
    await api('/settings',{...paused,dark:false,previousScope:scope});
    await preview('Cannot use hosted with local off',{mode:'solo'},409);
    await preview('Cannot use a disabled model',{...manual,mode:'solo'},409);
    assert.equal(checks.length,checkAt);
    await api('/settings',{...paused,dynamicScope:'hosted',previousScope:scope});
    const authorized=await preview('Explicitly reopened online access',{mode:'solo'});
    assert.deepEqual(checks.slice(checkAt),['codex']);
    assert.equal(calls.length,callAt+1);
    await api('/settings',locked);
    await api('/settings',online);
    await start(authorized,{},409);
    const changedRole=await preview('Manual role revision',{mode:'solo',assignments:online.assignments});
    await api('/settings',{...online,assignments:allLocal});
    await api('/settings',online);
    await start(changedRole,{},409);
  }
  console.log('PASS. Both local scopes persist with Automatic off and local runtime disabled. Manual online and hybrid requests cannot probe accounts. A new explicit scope and approval are required.');
  // Models and available memory here are fixtures. Preserve earlier providers'
  // hardware-free behavior, and never inspect the machine running this test.
  {
    const heavy='qwen2.5-coder:7b',light='qwen3:1.7b';
    const text='Write a function to count unique strings in JavaScript.';
    const solo={...dynamicLocal,mode:'solo'};
    const originalModels=availableModels,originalOnTurn=onTurn,priorReady=providers.local.ready;
    let reportSize=true;
    providers.local.ready=async(...args)=>{
      const s=await priorReady(...args);
      if(reportSize)s.size=s.model===heavy?4700000000:1400000000;
      else delete s.size;
      return s;
    };
    let freeGB=4,reads=0;
    availableModels=[heavy,light];
    providers.local.hardware=async()=>{
      reads++;
      return {specs:{kind:'unified',ramGB:24,budgetGB:16,os:{platform:'darwin'},disk:{freeGB:134}},availableGB:freeGB};
    };
    const onlyLocalSince=offset=>assert.ok(checks.slice(offset).every(name=>name==='local'),'No hosted account check was expected');
    const totalRuns=()=>db.prepare('SELECT COUNT(*) AS n FROM room_runs').get().n;
    try{
      checkAt=checks.length;
      callAt=calls.length;
      await api('/settings',{...localAutoSettings,localModel:heavy});
      assert.deepEqual((await api('/local-models')).models,[light],'The model picker should show the same fit as chat');
      const small=await preview(text,solo);
      assert.equal(small.review.task,'coding');
      assert.deepEqual(small.turns.map(t=>[t.provider,t.model]),[['local',light]]);
      assert.deepEqual(small.connections.local.models,[light]);
      assert.ok(reads>0,'Preview must consult the simulated memory budget');
      const decisionReads=reads;
      await complete(await start(small));
      assert.ok(reads>decisionReads,'Check memory again before running');
      assert.deepEqual(calls.slice(callAt).map(c=>[c.name,c.model]),[['local',light]]);
      assert.equal((await api()).settings.localModel,heavy,'Automatic selection preserves the user preference');
      onlyLocalSince(checkAt);
      console.log('PASS. At 4 GB available, automatic coding chooses the smaller installed model over a preferred 7B coder and verifies memory again before dispatch.');

      freeGB=1;
      callAt=calls.length;
      const beforeRefusals=totalRuns();
      for(const dynamicScope of ['local','first','mixed']){
        // Internet is permitted here. A mixed pair would normally probe both
        // subscriptions, so it must stop at local preflight before either probe.
        await api('/settings',{...localAutoSettings,dynamicScope,internet:'approved'});
        const beforeReads=reads;
        checkAt=checks.length;
        const result=await preview(text,{dynamic:true,dynamicScope,mode:'pair'},409);
        assert.equal(result.token,undefined);
        assert.match(result.error,/memory/i);
        assert.equal(result.localPause,true);
        assert.ok(reads>beforeReads,'Memory check missing for '+dynamicScope);
        onlyLocalSince(checkAt);
        assert.equal(calls.length,callAt);
      }
      // The model list can fail after a settings write from a different
      // window. Only a known connection problem under unchanged settings is
      // a local pause. Never check an account as a fallback.
      {
        const originalList=providers.local.list;
        const startChecks=checks.length;
        const failures=['Cannot reach Ollama on this computer. Check that it is running.',
          'Ollama timed out. No retry was started.','Unexpected inventory error'];
        try{
          for(const dynamicScope of ['local','first','mixed']){
            const base={...localAutoSettings,dynamicScope,internet:'approved'};
            for(const fault of failures)for(const change of ['none','scope','model','restore','theme']){
              const {settingsStamp}=await api('/settings',base);
              const saved=(await api()).settings;
              let expected=saved;
              providers.local.list=async()=>{
                if(change==='scope')await api('/settings',{...base,dynamicScope:dynamicScope==='local'?'first':'local'});
                if(change==='model'||change==='restore')await api('/settings',{...base,localModel:heavy});
                if(change==='restore')await api('/settings',base);
                if(change==='theme')await api('/settings',{...base,dark:!base.dark});
                expected=(await api()).settings;
                throw Error(fault);
              };
              const stale=!['none','theme'].includes(change);
              const pause=!stale&&fault!==failures[2];
              const result=await preview(text,{settingsStamp,dynamic:true,dynamicScope,mode:'pair'},stale||pause?409:500);
              assert.equal(result.token,undefined);
              assert.equal(result.localPause,pause?true:undefined);
              if(stale)assert.match(result.error,/settings changed/);
              else if(pause)assert.match(result.error,/could not reach Ollama/);
              else assert.equal(result.error,fault);
              assert.deepEqual((await api()).settings,expected);
              assert.equal(totalRuns(),beforeRefusals);
              assert.equal(checks.length,startChecks);
              assert.equal(calls.length,callAt);
            }
          }
        }finally{
          providers.local.list=originalList;
          await api('/settings',{...localAutoSettings,dynamicScope:'mixed',internet:'approved'});
        }
        console.log('PASS. All 45 combinations of settings and inventory errors preserve the correct explanation with no account checks or turns.');
      }
      // The last selection was Hybrid. Without a reliable measurement it cannot
      // silently switch to a hosted model or send the brief to an online reviewer.
      freeGB=null;
      const unknown=await preview(text,{...dynamicMixed,mode:'pair'},409);
      assert.equal(unknown.token,undefined);
      assert.match(unknown.error,/memory/i);
      assert.equal(unknown.localPause,true);
      onlyLocalSince(checkAt);
      freeGB=4;
      await api('/settings',{...localPrefs,dynamicScope:'local',localModel:heavy});
      checkAt=checks.length;
      const beforeManual=reads;
      const refused=await preview(text,{...manual,mode:'solo',localModel:heavy},409);
      assert.equal(refused.token,undefined);
      assert.match(refused.error,/memory/i);
      assert.equal(refused.localPause,true);
      assert.ok(reads>beforeManual);
      assert.equal((await api()).settings.localModel,heavy);
      assert.equal(calls.length,callAt);
      assert.equal(totalRuns(),beforeRefusals);
      onlyLocalSince(checkAt);
      console.log('PASS. When nothing fits, Local only, Local first and Hybrid refuse before hosted checks. A manual oversized selection is refused without a substitution.');

      freeGB=12;
      await api('/settings',{...localAutoSettings,localModel:heavy});
      checkAt=checks.length;
      const frozen=await preview(text,solo);
      assert.deepEqual(frozen.turns.map(t=>t.model),[heavy]);
      const beforeDrop=await api(),beforeDropReads=reads;
      freeGB=4; // The smaller model still fits, but was never approved here.
      const stopped=await complete(await start(frozen),'failed');
      assert.ok(reads>beforeDropReads);
      assert.equal(calls.length,callAt);
      assert.deepEqual(stopped.messages[0].meta.turns,frozen.turns);
      assert.match(stopped.messages.at(-1).body,/approved model no longer fits in memory/i);
      assert.doesNotMatch(stopped.messages.at(-1).body,/no installed model fits/i);
      assert.equal(stopped.messages.at(-1).meta.retryScope,'local');
      assert.ok(!stopped.messages.some(m=>m.provider==='local'&&m.state==='done'));
      const afterDrop=await api();
      assert.equal(afterDrop.settingsStamp,beforeDrop.settingsStamp);
      assert.deepEqual(afterDrop.decisions,beforeDrop.decisions);
      await start(frozen,{},409);
      assert.equal(totalRuns(),beforeRefusals+1);
      assert.equal(calls.length,callAt);
      onlyLocalSince(checkAt);
      console.log('PASS. A memory drop after preview stops the approved turn without running another model, changing settings, changing decisions or reusing the preview.');

      freeGB=12;
      const pair=await preview(text,{...dynamicLocal,mode:'pair'});
      assert.deepEqual(pair.turns.map(t=>t.model),[heavy,light]);
      let atHandoff=0;
      onTurn=async()=>{atHandoff=reads;freeGB=1};
      const interrupted=await complete(await start(pair),'failed');
      assert.ok(atHandoff>0&&reads>atHandoff,'Every handoff needs its own fresh memory check');
      assert.deepEqual(calls.slice(callAt).map(c=>[c.name,c.model]),[['local',heavy]]);
      assert.deepEqual(interrupted.messages[0].meta.turns,pair.turns);
      assert.deepEqual(interrupted.messages.at(-1).meta.localAlternatives,[],'Never suggest a now-oversized model');
      const completed=interrupted.messages.filter(m=>m.provider==='local'&&m.state==='done');
      assert.deepEqual(completed.map(m=>[m.role,m.model,m.body]),[['Builder',heavy,'Part '+(callAt+1)]]);
      onlyLocalSince(checkAt);
      console.log('PASS. A memory drop between builder and auditor leaves the first reply intact and prevents the second model call.');
      freeGB=12;
      peak=0;
      callAt=calls.length;
      onTurn=async()=>{await wait(10)};
      const peers=await preview(text,{...dynamicLocal,mode:'parallel'});
      assert.match(peers.reason,/one at a time/);
      await complete(await start(peers));
      assert.equal(peak,1);
      const actual=calls.slice(callAt);
      assert.equal(actual.length,4);
      assert.deepEqual(actual[1].context.sharedReplies,actual[2].context.sharedReplies);
      assert.equal(actual[3].context.sharedReplies.length,3);
      onlyLocalSince(checkAt);
      console.log('PASS. Independent local roles share the same brief. Only one model call runs at once.');
      callAt=calls.length;
      reportSize=false;
      const missing=await complete(await start(await preview(text,solo)),'failed');
      assert.match(missing.messages.at(-1).body,/verify the model size/);
      assert.equal(calls.length,callAt);
      reportSize=true;
      const mismatch=await preview(text,solo);
      overrideModel=light;
      const changed=await complete(await start(mismatch),'failed');
      assert.equal(changed.messages[1].state,'failed');
      assert.equal(calls.length,callAt);
      overrideModel='';
      console.log('PASS. A missing readiness size or a different model name blocks the approved model before dispatch.');
      onTurn=async call=>{if(call.index===callAt+2)throw Error('First local peer failed');};
      const failed=await complete(await start(await preview(text,{...dynamicLocal,mode:'parallel'})),'failed');
      assert.deepEqual(failed.messages.filter(m=>m.provider==='local').map(m=>[m.role,m.state]),
        [['Orchestrator','done'],['Builder','failed'],['Specialist','stopped']]);
      assert.equal(calls.length,callAt+2);
      assert.ok(!failed.messages.some(m=>m.state==='running'));
      onlyLocalSince(checkAt);
      console.log('PASS. After the local builder fails the queued specialist stops without dispatch and no row remains running.');
    }finally{
      providers.local.ready=priorReady;
      overrideModel='';
      delete providers.local.hardware;
      availableModels=originalModels;
      onTurn=originalOnTurn;
    }
  }
  assert.deepEqual(violations,[]);
  console.log('PASS. Stop and rejected handoffs cancel all remaining turns. Zero external fetches and zero child processes.');
} finally {
  server.closeAllConnections();
  server.close();
  db.close();
  rmSync(data,{force:true,recursive:true});
}
