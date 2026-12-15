// Simulate app-server over pipes. No CLI, home configuration, account or network.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import child from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';

let ack,ackDelay,ackError,account,events,calls,kills,deltas,catalog,tier,usage,earlyUpdate,afterCompletion;
const threadId='fixture',turnId='fixture-turn';
const thread={thread:{id:threadId},model:'fixture-model',serviceTier:'default',modelProvider:'openai',
  sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',instructionSources:[]};
const item=(id,phase,text)=>({id,type:'agentMessage',phase,text});
const start=item=>['item/started',{item}];
const delta=(itemId,delta)=>['item/agentMessage/delta',{itemId,delta}];
const done=item=>['item/completed',{item}];
const end=(...items)=>['turn/completed',{turn:{id:turnId,status:'completed',items}}];

mock.method(fs,'existsSync',()=>false);
mock.method(fs,'statSync',file=>({isFile:()=>/[\\/]codex(?:\.exe)?$/.test(file)}));
mock.method(child,'spawn',()=>{
  const proc=Object.assign(new EventEmitter(),{stdout:new PassThrough(),exitCode:null,signalCode:null});
  proc.kill=signal=>{kills.push(signal);proc.signalCode=signal;proc.stdout.end();return true};
  function send(m){if(!proc.signalCode)proc.stdout.write(JSON.stringify(m)+'\n')}
  proc.stdin=new Writable({write(chunk,enc,next){
    const {method,id,params,error}=JSON.parse(chunk);
    calls.push({method,params});
    next();
    if(id==null)return;
    // A rejected server request ends the exchange. Do not invent a
    // further response to the client's response using the same ID.
    if(!method){
      assert.equal(error?.code,-32601);
      assert.equal(error?.message,'This conversation cannot invoke tools.');
      return;
    }
    queueMicrotask(()=>{
      const replies={
        initialize:{},'config/read':{config:{service_tier:tier}},
        'account/read':{account},'account/rateLimits/read':usage,
        'thread/start':thread,'turn/start':ack
      };
      if(method==='model/list'&&earlyUpdate)send({method:earlyUpdate[0],params:earlyUpdate[1]});
      if(method==='model/list')send({id,...catalog(params)});
      else if(method==='turn/start'&&ackDelay){
        const response=ackError==='null'?{id,result:ack,error:null}:ackError?{id,error:{code:409,message:'fixture declined'}}:{id,result:ack};
        setTimeout(()=>send(response),ackDelay);
      }else send({id,result:replies[method]});
      if(method==='turn/start'){
        for(const [name,body] of events)send({method:name,params:{threadId,...body}});
        if(afterCompletion)afterCompletion(send,id);
      }
    });
  }});
  return proc;
});
syncBuiltinESMExports();
const {codexStatus,codexTurn}=await import('../server/codexRoom.js');
const run=opts=>codexTurn({prompt:'fixture',system:'fixture',cwd:'/fixture',onDelta:text=>deltas.push(text),...opts});
const entry=(model,...levels)=>({model,id:model+'-id',supportedReasoningEfforts:levels.map(reasoningEffort=>({reasoningEffort}))});
const selected={effort:'high',expectedModel:thread.model};
test.beforeEach(()=>{
  ack={turn:{id:turnId,status:'inProgress',items:[],error:null}};ackDelay=0;ackError=false;
  earlyUpdate=null;afterCompletion=null;calls=[];kills=[];deltas=[];account={type:'chatgpt',planType:'pro'};
  events=[end(item('a','final_answer','Done'))];
  tier='default';thread.serviceTier='default';
  usage={ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:19},credits:{hasCredits:false}}};
  catalog=()=>({result:{data:[entry(thread.model,'low','medium','high')],nextCursor:null}});
});
test.after(()=>{mock.restoreAll();syncBuiltinESMExports()});

test('Preview shows only known levels offered by the exact Codex model',async()=>{
  catalog=({cursor,modelProvider})=>{
    assert.equal(modelProvider,'openai');
    if(!cursor)return {result:{data:[{...entry('other','max'),id:thread.model}],nextCursor:'next'}};
    assert.equal(cursor,'next');
    return {result:{data:[entry(thread.model,'low','low','future',null,'high','xhigh')],nextCursor:null}};
  };
  const status=await codexStatus('/fixture');
  assert.deepEqual(status.efforts,['low','high','xhigh']);
  assert.equal(status.model,thread.model);
  assert.equal(status.tier,'default');
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Missing, ambiguous and unsupported catalogs offer no overrides',async()=>{
  for(const reply of [
    {error:{code:-32601}},
    {result:{}},
    {result:{data:[entry('other','high')],nextCursor:'stuck'}},
    {result:{data:[entry(thread.model,'low'),entry(thread.model,'high')]}},
    {result:{data:[{model:thread.model,supportedReasoningEfforts:['high']}]}}
  ]){
    catalog=()=>reply;
    assert.deepEqual((await codexStatus('/fixture')).efforts,[]);
    await assert.rejects(run(selected),/intelligence/);
  }
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Codex effort is explicit, rechecked and scoped to one standard-speed request',async()=>{
  assert.equal((await run(selected)).text,'Done');
  assert.equal(calls.at(-2).method,'model/list');
  assert.equal(calls.at(-1).method,'turn/start');
  assert.equal(calls.at(-1).params.effort,'high');
  assert.equal(calls.at(-1).params.serviceTier,'default');
  assert.equal((await run()).text,'Done');
  assert.equal('effort' in calls.at(-1).params,false);
  assert.equal(calls.filter(c=>c.method==='model/list').length,1);
});
test('Changed model, changed levels or missing approval block the prompt',async()=>{
  assert.ok((await codexStatus('/fixture')).efforts.includes('high'));
  catalog=()=>({result:{data:[entry(thread.model,'low')]}});
  for(const opts of [selected,{effort:'low'},{expectedModel:'other'},{...selected,effort:['low']},{...selected,effort:null}])
    await assert.rejects(run(opts),/model|intelligence/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Raw Fast flags and unexpected priority readback are blocked on Standard',async()=>{
  await assert.rejects(run({...selected,fast:true}),/speed/);
  assert.equal(calls.length,0);
  thread.serviceTier='priority';
  try{await assert.rejects(run(selected),/isolated Codex/)}
  finally{thread.serviceTier='default'}
  tier='priority';
  assert.equal((await codexStatus('/fixture')).ready,false);
  await assert.rejects(run(selected),/service tier/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('A catalog refusal is not treated as an older client or a successful check',async()=>{
  catalog=()=>({error:{code:-32600,message:'private'}});
  const status=await codexStatus('/fixture');
  assert.equal(status.ready,false);
  assert.doesNotMatch(status.detail,/private/);
  await assert.rejects(run(selected),/refused/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});

test('Only personal ChatGPT subscriptions reach a turn at standard speed',async()=>{
  for(const planType of ['free','unknown','self_serve_business_usage_based','enterprise_cbp_usage_based','future',null]){
    account.planType=planType;
    await assert.rejects(run(),/subscription/);
  }
  account={type:'apiKey',planType:'pro'};
  await assert.rejects(run(),/subscription/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
  for(const planType of ['go','plus','pro','prolite','promax']){
    account={type:'chatgpt',planType};
    assert.equal((await run()).text,'Done');
    assert.equal(calls.at(-1).params.serviceTier,'default');
  }
});
test('Only answer text streams once, commentary and private metadata stay out',async()=>{
  const note=item('1','commentary','private');
  const answer=item('2','final_answer','Done ✓');
  events=[start(note),delta('1','private'),done(note),['item/reasoning/textDelta',{delta:'private'}],
    start(answer),delta('2','Done '),delta('2','✓'),done(answer),done(answer),end(note,answer)];
  assert.equal((await run()).text,'Done ✓');
  assert.deepEqual(deltas,['Done ','✓']);
});
test('Completed sections survive repeated items and cumulative finals without duplication',async()=>{
  const part=item('1','partial_answer','First.');
  for(const text of ['Last.','First.\n\nLast.']){
    deltas=[];
    const final=item('2','final_answer',text);
    events=[start(part),delta('1','First.'),done(part),start(final),delta('2',text),done(final),end(part,final)];
    const answer=await run();
    assert.equal(answer.text,'First.\n\nLast.');
    assert.equal(deltas.join(''),answer.text);
  }
});
test('Legacy replies use completed text, never raw or unclassified deltas',async()=>{
  const final=item('1',null,'Legacy');
  events=[start(final),delta('1','private'),done(final),end(final)];
  assert.equal((await run()).text,'Legacy');
  assert.deepEqual(deltas,['Legacy']);
});
test('A commentary-only, partial-only, interrupted or oversized reply cannot complete',async()=>{
  for(const trace of [[end(item('1','commentary','private'))],[end(item('1','partial_answer','partial'))],
    [delta('1','private'),end()],[end(item('1','final_answer','x'.repeat(32001)))],
    [done(item('1','final_answer','x')),['turn/completed',{turn:{id:turnId,status:'interrupted'}}]]]){
    events=trace;
    await assert.rejects(run(),/did not complete|exceeded/);
  }
});
test('Even a retryable error immediately closes the CLI and prevents a handoff',async()=>{
  events=[['error',{willRetry:true,error:{message:'private'}}],end(item('1','final_answer','unexpected'))];
  await assert.rejects(run(),/No follow-up/);
  assert.deepEqual(kills,['SIGTERM']);
  assert.deepEqual(deltas,[]);
  assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
});

const priority={id:'priority',name:'Fast',description:'More usage'};
const supportsFast={serviceTiers:[priority]};
const fastOptions={speed:'fast',expectedModel:thread.model};
const advertise=(capability=supportsFast)=>{catalog=()=>({result:{data:[{...entry(thread.model,'low','high'),...capability}]}})};
test('Fast is advertised only for the exact visible model with a recognized speed tier',async()=>{
  for(const info of [supportsFast,{additionalSpeedTiers:['fast']}]){
    advertise(info);
    const status=await codexStatus('/fixture');
    assert.deepEqual(status.speeds,['standard','fast']);
    assert.deepEqual(status.efforts,['low','high']);
    const params=calls.findLast(c=>c.method==='thread/start').params;
    assert.equal(params.serviceTier,'default');
    assert.equal(params.config.service_tier,'default');
  }
  for(const info of [
    {},{hidden:true,...supportsFast},{model:'another',...supportsFast},
    {serviceTiers:[{id:'other',name:'Fast'}]}, {serviceTiers:['priority']},
    {serviceTiers:[],additionalSpeedTiers:['fast']},{serviceTiers:null,additionalSpeedTiers:['fast']},
    {additionalSpeedTiers:['priority','ultrafast']},{additionalSpeedTiers:'fast'}
  ]){
    advertise(info);
    assert.deepEqual((await codexStatus('/fixture')).speeds,['standard']);
  }
  catalog=()=>({result:{data:[{...entry(thread.model,'low'),...supportsFast},entry(thread.model,'high')]}});
  assert.deepEqual((await codexStatus('/fixture')).speeds,['standard']);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('High and Fast are independent, default effort stays omitted, next turn returns to Standard',async()=>{
  advertise();
  for(const speed of ['fast','standard','fast',undefined]){
    const serviceTier=speed==='fast'?'priority':'default';
    thread.serviceTier=serviceTier;
    const effort=calls.length?undefined:'high';
    const result=await run({expectedModel:thread.model,speed,effort});
    assert.equal(result.tier,serviceTier);
    const started=calls.findLast(c=>c.method==='thread/start').params;
    assert.equal(started.ephemeral,true);
    assert.equal(started.serviceTier,serviceTier);
    assert.equal(started.config.service_tier,serviceTier);
    const turn=calls.at(-1);
    assert.equal(turn.method,'turn/start');
    assert.equal(turn.params.serviceTier,serviceTier);
    assert.equal(turn.params.effort,effort);
    assert.equal('effort' in turn.params,!!effort);
  }
});
test('Fast can be requested when a model has no adjustable reasoning',async()=>{
  advertise({...supportsFast,supportedReasoningEfforts:[]});
  const status=await codexStatus('/fixture');
  assert.deepEqual(status.speeds,['standard','fast']);
  assert.deepEqual(status.efforts,[]);
  thread.serviceTier='priority';
  await assert.rejects(run({...fastOptions,effort:'high'}),/intelligence/);
  await run(fastOptions);
  assert.equal(calls.at(-1).params.serviceTier,'priority');
  assert.equal('effort' in calls.at(-1).params,false);
});
test('A Fast request cannot silently change tiers, models or fall back if support disappears',async()=>{
  advertise();
  assert.deepEqual((await codexStatus('/fixture')).speeds,['standard','fast']);
  for(const value of ['default','fast',null,undefined,'other']){
    thread.serviceTier=value;
    await assert.rejects(run(fastOptions),/speed|tier|isolated/);
  }
  thread.serviceTier='priority';
  advertise({...supportsFast,model:'replacement'});
  await assert.rejects(run(fastOptions),/speed|Fast/);
  advertise({});
  await assert.rejects(run(fastOptions),/speed|Fast/);
  advertise();
  const original=thread.model;
  thread.model='replacement';
  try{await assert.rejects(run(fastOptions),/model|Fast/)}finally{thread.model=original}
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Invalid speeds or unbound Fast do not start the CLI',async()=>{
  for(const opts of [{speed:'fast'}, {...fastOptions,expectedModel:' '}, {...fastOptions,expectedModel:3}, {...fastOptions,fast:true},
    ...[true,'priority','ultrafast',null,['fast'],''].map(speed=>({...fastOptions,speed}))])
    await assert.rejects(run(opts),/speed|model/);
  assert.equal(calls.length,0);
});
test('Fast retains the personal subscription, included usage and default configuration guards',async()=>{
  advertise();
  thread.serviceTier='priority';
  tier='priority';
  await assert.rejects(run(fastOptions),/service tier/);
  tier='default';
  account.type='apiKey';
  await assert.rejects(run(fastOptions),/subscription/);
  account.type='chatgpt';
  for(const report of [{ordinaryUsageAllowed:false,rateLimits:{}},{ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:95}}},{ordinaryUsageAllowed:true,rateLimits:{spendControlReached:true}}]){
    usage=report;
    await assert.rejects(run(fastOptions),/included usage/);
  }
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});

const usageUpdate=(rateLimits,rest={})=>['account/rateLimits/updated',{threadId:undefined,rateLimits,...rest}];
test('A global usage stop closes Codex mid-turn before any handoff, even after an item completes',async()=>{
  const part=item('a','final_answer','Unfinished text only');
  for(const warning of [
    usageUpdate({primary:{usedPercent:95}}),usageUpdate({secondary:{usedPercent:99}}),
    usageUpdate({spendControlReached:true}),usageUpdate({rateLimitReachedType:'rate_limit_reached'}),
    usageUpdate({},{ordinaryUsageAllowed:false})
  ]){
    kills=[];deltas=[];
    events=[start(part),delta('a','Unfinished'),done(part),warning,end(item('b','final_answer','DO NOT SEND'))];
    await assert.rejects(run(),/included usage/i);
    assert.deepEqual(kills,['SIGTERM']);
    assert.equal(deltas.join(''),part.text);
  }
  assert.equal(calls.filter(c=>c.method==='turn/start').length,5);
});
test('An incomplete notification does not invent a warning or clear a limit',async()=>{
  events=[usageUpdate({primary:null,secondary:null,spendControlReached:null}),usageUpdate({primary:{usedPercent:94}}),end(item('b','final_answer','Allowed'))];
  assert.equal((await run()).text,'Allowed');
  events=[usageUpdate({secondary:{usedPercent:95}}),usageUpdate({secondary:null}),end(item('b','final_answer','Should be blocked'))];
  await assert.rejects(run(),/included usage/i);
});
test('Account limits still apply when an explicit Fast turn is in progress',async()=>{
  thread.serviceTier='priority';
  catalog=()=>({result:{data:[{...entry(thread.model,'high'),serviceTiers:[{id:'priority'}]}],nextCursor:null}});
  events=[usageUpdate({primary:{usedPercent:100}}),end(item('a','final_answer','Late'))];
  await assert.rejects(run({...selected,speed:'fast'}),/included usage/i);
  assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
  assert.equal(deltas.length,0);
});
test('A global warning during model lookup blocks the next prompt',async()=>{
  earlyUpdate=usageUpdate({spendControlReached:true});
  await assert.rejects(run(selected),/included usage/i);
  assert.equal(calls.filter(c=>c.method==='turn/start').length,0);
  assert.equal(kills.length,1);
});

test('After a continuation preview loses Fast, the Codex adapter sends no new prompt',async()=>{
  const {approvePace,providerPace}=await import('../server/pace.js');
  advertise();
  const ready=await codexStatus('/fixture');
  assert.deepEqual(ready.speeds,['standard','fast']);
  const plan={turns:[{provider:'codex',pace:{speed:'standard',model:ready.model,level:'high'}}],
    resume:{fastEligible:[0]},nextCheckpoint:{slots:[1],standardSlots:[1]}};
  approvePace(plan,{resumeFast:[0]});
  advertise({serviceTiers:[]});
  await assert.rejects(run(providerPace(plan.turns[0])),/Fast speed is unavailable/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
  assert.equal(calls.filter(c=>c.method==='thread/start').length,1);
});

test('No missing, out-of-range or ambiguous allowance window starts a Codex turn',async()=>{
  for(const report of [{},{primary:{}},{primary:{usedPercent:-1}},{primary:{usedPercent:null}},
     {primary:{usedPercent:'18'}},{primary:{usedPercent:NaN}},
     {primary:{usedPercent:5},secondary:{usedPercent:'unknown'}},{primary:{usedPercent:18},isUsingOverage:true}]){
    usage={ordinaryUsageAllowed:true,rateLimits:report};
    await assert.rejects(run(),/included usage/i);
  }
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Only a conservative usage percentage and credit availability leave the allowance check',async()=>{
  usage={ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:9},secondary:{usedPercent:73.25},
    credits:{hasCredits:true,balance:'never-output-this',unlimited:false}}};
  const p=await codexStatus('/fixture');
  assert.equal(p.ready,true);
  assert.deepEqual(p.allowance,{highestUsed:74,creditsAvailable:true});
  assert.ok(!JSON.stringify(p).includes('never-output-this'));
  usage={ordinaryUsageAllowed:true,rateLimits:{primary:null,secondary:{usedPercent:0}}};
  assert.deepEqual((await codexStatus('/fixture')).allowance,{highestUsed:0,creditsAvailable:null});
});
test('A reported switch to extra usage stops Codex before a handoff',async()=>{
  for(const flags of [{isUsingOverage:true},{usingCredits:true},{isUsingExtraUsage:true}]){
    events=[usageUpdate(flags),end(item('x','final_answer','Do not share'))];
    await assert.rejects(run(),/included usage/i);
  }
});

test('A different credit availability report after review stops before Codex receives a prompt',async()=>{
  for(const [seen,next] of [[false,true],[null,true],[true,false],[false,undefined],[true,undefined]]){
    usage={ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:11},credits:{hasCredits:next}}};
    await assert.rejects(run({reviewedCredits:seen}),/credit availability changed/i);
  }
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('An unchanged credit flag never substitutes for included usage or selects Fast automatically',async()=>{
  for(const seen of [false,true,null]){
    usage={ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:4},credits:{hasCredits:seen}}};
    const a=await run({reviewedCredits:seen});
    assert.equal(a.text,'Done');
    assert.equal(calls.at(-1).params.serviceTier,'default');
    usage.ordinaryUsageAllowed=false;
    await assert.rejects(run({reviewedCredits:seen}),/included usage/i);
  }
});
test('An explicitly changed credit flag stops a live stream, a sparse update leaves approval alone',async()=>{
  usage={ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:4},credits:{hasCredits:false}}};
  events=[usageUpdate({primary:{usedPercent:12}}),end(item('n','final_answer','Completed'))];
  assert.equal((await run({reviewedCredits:false})).text,'Completed');
  events=[usageUpdate({credits:{hasCredits:true}}),end(item('y','final_answer','Must not finish'))];
  await assert.rejects(run({reviewedCredits:false}),/credit availability changed/i);
  assert.ok(!deltas.join('').includes('Must not finish'));
});

test('When credits are available or uncertain, only Standard can reach a thread, still with independent reasoning',async()=>{
  catalog=()=>({result:{data:[{...entry(thread.model,'low','high'),serviceTiers:[{id:'priority'}]}]}});
  for(const credits of [{hasCredits:true},undefined,{hasCredits:'false'},{}]){
    usage.rateLimits={primary:{usedPercent:79},credits};
    const {speeds,efforts}=await codexStatus('/fixture');
    assert.deepEqual(speeds,['standard']);
    assert.deepEqual(efforts,['low','high']);
    const before=calls.filter(c=>c.method==='thread/start').length;
    await assert.rejects(run(fastOptions),/Standard|Fast/);
    assert.equal(calls.filter(c=>c.method==='thread/start').length,before);
    await run(selected);
    assert.equal(calls.at(-1).params.effort,'high');
    assert.equal(calls.at(-1).params.serviceTier,'default');
  }
});
test('Apply the Flux reserve before preview and prompt, including 94 percent and a secondary window',async()=>{
  for(const credits of [{hasCredits:true},undefined,{hasCredits:null}]){
    for(const usedPercent of [79.01,80,94,100]){
      usage.rateLimits={primary:{usedPercent:2},secondary:{usedPercent},credits};
      const r=await codexStatus('/fixture');
      assert.equal(r.ready,false);
      assert.match(r.detail,/included usage/i);
      assert.match(r.detail,/Local only|offline sample/);
      await assert.rejects(run({reviewedCredits:credits?.hasCredits??null}),/included usage/i);
    }
  }
  assert.equal(calls.some(c=>['thread/start','turn/start'].includes(c.method)),false);
});
test('Confirmed no credits allows eligible Fast below reserve and stops on rounded 95 percent',async()=>{
  usage.rateLimits.primary.usedPercent=94;
  catalog=()=>({result:{data:[{...entry(thread.model,'low','high'),serviceTiers:[{id:'priority'}]}]}});
  assert.deepEqual((await codexStatus('/fixture')).speeds,['standard','fast']);
  usage.rateLimits.primary.usedPercent=94.01;
  await assert.rejects(run(fastOptions),/included usage/i);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});
test('Sparse usage updates retain the reserve during an active Standard reply',async()=>{
  for(const seen of [true,null,false]){
    usage.rateLimits={primary:{usedPercent:5},credits:{hasCredits:seen}};
    events=[usageUpdate({secondary:{usedPercent:seen===false?94.6:79.5}}),end(item('a','final_answer','Not for the auditor'))];
    await assert.rejects(run({reviewedCredits:seen}),/included usage/i);
  }
  assert.deepEqual(deltas,[]);
});
test('When Codex reaches the reserve while checking a model, the prompt is never sent',async()=>{
  usage.rateLimits.credits={hasCredits:true};
  earlyUpdate=usageUpdate({secondary:{usedPercent:80}});
  await assert.rejects(run({...selected,reviewedCredits:true}),/included usage/i);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
});

test('A changed Codex default at Standard never receives the actual request',async()=>{
  const prompt='PRIVATE DEFAULT MODEL FIXTURE';
  await assert.rejects(run({prompt,speed:'standard',expectedModel:'previous-model'}),/model changed/);
  assert.equal(calls.some(c=>c.method==='turn/start'),false);
  assert.equal(JSON.stringify(calls).includes(prompt),false);
  assert.equal(calls.find(c=>c.method==='thread/start').params.serviceTier,'default');
  assert.deepEqual(deltas,[]);
});

test('A reroute during a Codex turn stops even if a complete replacement answer follows',async()=>{
 const swap=['model/rerouted',{fromModel:thread.model,toModel:'fixture-other',turnId:'mock'}];
 events=[swap,end(item('a','final_answer','Substitution'))];
 await assert.rejects(run(selected),/model changed during this reply/);
 assert.deepEqual(deltas,[]);
 events=[['model/rerouted',{...swap[1],threadId:'unrelated'}],end(item('a','final_answer','Confirmed'))];
 assert.equal((await run(selected)).text,'Confirmed');
});

test('A Standard preview needs both a model and a conversation identifier before sending anything',async()=>{
 for(const [row,key] of [[thread,'model'],[thread.thread,'id']]){
   const old=row[key];
   try{
     for(const value of [undefined,null,'',' ',{},17,'fake\nname','  padded  ']){
       row[key]=value;
       const status=await codexStatus('/fixture');
       assert.equal(status.ready,false);
       assert.match(status.detail,/confirm the model and conversation/);
       await assert.rejects(run({speed:'standard'}),{modelIssue:'unverified'});
     }
   }finally{row[key]=old}
 }
 assert.equal(calls.some(c=>c.method==='turn/start'),false);
 assert.deepEqual(deltas,[]);
});
test('A switch without a usable conversation ID interrupts even after text has streamed',async()=>{
 for(const threadId of [undefined,null,'',' ',{},17,'bad id']){
   events=[start(item('a','final_answer','')),delta('a','Partial'),['model/rerouted',{threadId}],end(item('a','final_answer','Replacement'))];
   await assert.rejects(run(selected),{modelIssue:'unverified'});
   assert.deepEqual(deltas,['Partial']);deltas=[];
 }
});
test('A switch during model lookup is caught before the prompt, even with no conversation ID',async()=>{
 for(const id of [threadId,undefined]){
   earlyUpdate=['model/rerouted',{threadId:id}];
   await assert.rejects(run(selected),{modelIssue:id?'changed':'unverified'});
 }
 assert.equal(calls.some(c=>c.method==='turn/start'),false);
 earlyUpdate=['model/rerouted',{threadId:'other-conversation'}];
 assert.equal((await run(selected)).text,'Done');
});
test('An early switch before a priority thread is identified is checked against the actual conversation',async()=>{
 advertise();
 earlyUpdate=['model/rerouted',{threadId}];
 await assert.rejects(run(fastOptions),/model changed/);
 assert.equal(calls.some(c=>c.method==='turn/start'),false);
});

test('A separate read reporting a switch immediately after completion prevents a handoff',async()=>{
 for(const id of [threadId,undefined,'another-thread']){
   afterCompletion=send=>setTimeout(()=>send({method:'model/rerouted',params:{threadId:id,toModel:'replacement'}}),24);
   if(id==='another-thread')assert.equal((await run(selected)).text,'Done');
   else await assert.rejects(run(selected),{modelIssue:id?'changed':'unverified'});
 }
 assert.equal(calls.filter(c=>c.method==='turn/start').length,3);
});
test('Stop still works during the last Codex check and there is no automatic retry',async()=>{
 const ctl=new AbortController();
 afterCompletion=()=>setTimeout(()=>ctl.abort(),24);
 await assert.rejects(run({...selected,signal:ctl.signal}),/Stopped/);
 assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
});

// All traffic here is simulated with in-memory streams. No account is used.
for(const [name,reply] of [
 ['missing',undefined],['empty',{}],['null',{turn:null}],
 ['missing id',{turn:{status:'inProgress'}}],['empty id',{turn:{id:'',status:'inProgress'}}],
 ['malformed id',{turn:{id:{},status:'inProgress'}}],['other id',{turn:{id:'other',status:'inProgress'}}],
 ['other thread',{threadId:'different',turn:{id:turnId,status:'inProgress'}}],
 ['failed',{turn:{id:turnId,status:'failed'}}],['unknown state',{turn:{id:turnId,status:'unknown'}}],
 ['interrupted',{turn:{id:turnId,status:'interrupted'}}],
 ['reported error',{turn:{id:turnId,status:'inProgress',error:{message:'failed'}}}]
]){
 test('Codex refuses an unconfirmed acknowledgement · '+name,async()=>{
   ack=reply;
   await assert.rejects(run(selected),/could not confirm which request/);
   assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
 });
}
for(const [name,updates] of [
 ['missing close id',[['turn/completed',{turn:{status:'completed',items:[item('a','final_answer','Complete')]}}]]],
 ['inconsistent start',[['turn/started',{turn:{id:'another'}}],end(item('a','final_answer','Complete'))]],
 ['changed item',[['item/completed',{turnId:'changed',item:item('b','final_answer','Wrong')}],end(item('a','final_answer','Complete'))]],
 ['mixed deltas',[start(item('a','final_answer','')),['item/agentMessage/delta',{turnId:'wrong',itemId:'a',delta:'Wrong'}],end(item('a','final_answer','Complete'))]],
 ['duplicate result',[end(item('a','final_answer','First')),end(item('a','final_answer','Second'))]],
 ['different second result',[end(item('a','final_answer','First')),['turn/completed',{turn:{id:'second',status:'completed',items:[]}}]]]
]){
 test('Codex rejects conflicting turn evidence · '+name,async()=>{
   events=updates;
   await assert.rejects(run(selected),/could not confirm which request/);
   assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
   assert.ok(!deltas.join('').includes('Wrong'));
 });
}
for(const kind of ['accepted','declined','foreign','switched','budget','stop','failure']){
 test('A final answer arrives 280 ms before the request confirmation · '+kind,async()=>{
  ackDelay=280;ackError=kind==='declined';
  if(kind==='foreign')ack.turn.id='not-the-request';
  const controller=new AbortController();
  const before=performance.now();
  afterCompletion=send=>{
    if(kind==='switched')setTimeout(()=>send({method:'model/rerouted',params:{threadId,toModel:'other'}}),202);
    if(kind==='budget')setTimeout(()=>send({method:'account/rateLimits/updated',params:{rateLimits:{credits:{hasCredits:true}}}}),202);
    if(kind==='stop')setTimeout(()=>controller.abort(),202);
    if(kind==='failure')setTimeout(()=>send({method:'error',params:{}}),202);
  };
  const turn=run({...selected,signal:controller.signal});
  if(kind==='accepted'){
    assert.equal((await turn).text,'Done');
    assert.ok(performance.now()-before>=275);
  }else{
    await assert.rejects(turn,kind==='declined'?/declined this request/:kind==='foreign'?/confirm which request/:
     kind==='switched'?/model changed/:kind==='stop'?/Stopped/:kind==='budget'?/credit/i:/could not finish/);
  }
  assert.deepEqual(deltas,kind==='accepted'?['Done']:[]);
  assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
 });
}
test('A completion with its own turn and a different thread cannot consume the reply',async()=>{
 events=[['turn/completed',{threadId:'another',turn:{status:'completed',id:'different',items:[item('a','final_answer','Foreign')]}}],
   ['turn/started',{turn:{id:turnId}}],['item/completed',{turnId,item:item('b','final_answer','Right')}],end()];
 assert.equal((await run(selected)).text,'Right');
 assert.deepEqual(deltas,['Right']);
});

// Only synthetic response frames for the current request. These cases do
// not start Codex, use a subscription or change any real account settings.
for(const kind of ['refusal','wrong turn','invalid reply','wrong thread','changed status','missing result','changed body']){
 for(const lag of [0,55]){
  test('Conflicting confirmation stops before handoff · '+kind+' · '+lag+' ms',async()=>{
   afterCompletion=(send,id)=>{
    const msg={id,result:structuredClone(ack)};
    if(kind==='refusal'){delete msg.result;msg.error={code:409,message:'private test payload'}}
    if(kind==='wrong turn')msg.result.turn.id='different';
    if(kind==='invalid reply')msg.result=null;
    if(kind==='wrong thread')msg.result.threadId='another';
    if(kind==='changed status')msg.result.turn.status='failed';
    if(kind==='missing result')delete msg.result;
    if(kind==='changed body')msg.result.turn.items=[item('a','final_answer','different')];
    if(lag)setTimeout(()=>send(msg),lag);else send(msg);
   };
   await assert.rejects(run(selected),e=>/conflicting confirmations/i.test(e.message)&&
     !/turn\/start|request id|private test payload|409/i.test(e.message));
   assert.deepEqual(deltas,[]);
   assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
   assert.deepEqual(kills,['SIGTERM']);
  });
 }
}
for(const kind of ['identical','different field order','another request','server request']){
 test('Keep a valid confirmation · '+kind,async()=>{
  afterCompletion=(send,id)=>{
   if(kind==='identical')send({id,result:structuredClone(ack)});
   if(kind==='different field order')send({id,result:{turn:{error:null,items:[],id:turnId,status:'inProgress'}}});
   if(kind==='another request')send({id:id+8,error:{code:409}});
   if(kind==='server request')send({id,method:'test/unsupported',params:{}});
  };
  const result=await run(selected);
  assert.equal(result.text,'Done');assert.deepEqual(deltas,['Done']);
  assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
 });
}
test('Plain message if Codex declines a turn after the reply arrived',async()=>{
 ackDelay=30;ackError=true;
 await assert.rejects(run(selected),e=>/declined this request/.test(e.message)&&/Review the team/.test(e.message)&&
   !/409|turn\/start|fixture/.test(e.message));
 assert.deepEqual(deltas,[]);assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
});
test('Plain message when the request is never confirmed',async()=>{
 const schedule=globalThis.setTimeout;
 // Shorten this one simulated wait. The real bounds are tested separately.
 const fastClock=mock.method(globalThis,'setTimeout',(fn,ms,...args)=>schedule(fn,ms===14000?30:ms,...args));
 try{
  ackDelay=90;
  await assert.rejects(run(selected),e=>/did not confirm this request in time/.test(e.message)&&/Review the team/.test(e.message)&&
    !/turn\/start/.test(e.message));
  assert.deepEqual(deltas,[]);assert.equal(calls.filter(c=>c.method==='turn/start').length,1);
 }finally{fastClock.mock.restore()}
});

for(const value of [null,false,0,'']){
 test('A repeat containing both a result and an error field fails closed · '+JSON.stringify(value),async()=>{
  afterCompletion=(send,id)=>send({id,result:structuredClone(ack),error:value});
  await assert.rejects(run(selected),/conflicting confirmations/);
  assert.deepEqual(deltas,[]);
 });
}
test('Completion before confirmation cannot leak on a delayed contradiction',async()=>{
 ackDelay=45;
 afterCompletion=(send,id)=>setTimeout(()=>send({id,error:{code:409}}),100);
 await assert.rejects(run(selected),/conflicting confirmations/);
 assert.deepEqual(deltas,[]);
});
test('A valid, unfinished answer still streams before a later conflict',async()=>{
 events=[start(item('live','final_answer','')),delta('live','Visible until interrupted')];
 let before;
 afterCompletion=(send,id)=>setTimeout(()=>{
  before=deltas.slice();
  send({id,error:{code:409}});
 },35);
 await assert.rejects(run(selected),/conflicting confirmations/);
 assert.deepEqual(before,['Visible until interrupted']);
});

test('A null error on the outer confirmation is ambiguous even when its result looks valid',async()=>{
  ackDelay=35;ackError='null';
  await assert.rejects(run(selected),/declined this request/);
  assert.deepEqual(deltas,[]);
  assert.equal(calls.filter(x=>x.method==='turn/start').length,1);
});

for(const decline of [true,false]){
 test('Withhold streamed text until a delayed confirmation · '+(decline?'declined':'accepted'),async()=>{
  ackDelay=90;ackError=decline;
  events=[start(item('a','final_answer','')),delta('a','Done'),end(item('a','final_answer','Done'))];
  let early;
  afterCompletion=()=>{early=[...deltas]};
  if(decline)await assert.rejects(run(selected),/declined this request/);
  else assert.equal((await run(selected)).text,'Done');
  assert.deepEqual(early,[]);
  assert.deepEqual(deltas,decline?[]:['Done']);
 });
}
