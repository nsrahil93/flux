// Synthetic devices, settings and Ollama responses only. No listener, hardware
// check, installer, hosted service, browser storage or model is required.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {assessGuide, eligibleModels, mountGuide} from '../server/guide.js';
import {installGuide} from '../web/guide.js';

const model = 'qwen3:8b';
const machine = (availableGB = 9, freeGB = 84, platform = 'darwin') => ({
  specs:{kind:platform === 'darwin' ? 'unified' : 'gpu', budgetGB:10,
    ramGB:16, os:{platform}, disk:{freeGB}, cpu:{name:'Private CPU label'}}, availableGB
});
const local = {localEnabled:true, dynamic:true, dynamicScope:'local'};
const scan = {consent:'check-this-computer'};
const sample = ticket => ({consent:'run-one-sample', ticket, model});
function fixture() {
  const calls = [], routes = {}, locals={};
  const state = {time:100, prefs:{...local}, machine:machine(), models:[model], reply:{model,text:'READY'}};
  mountGuide({locals,post:(path,fn)=>{routes[path]=fn;}}, fn=>fn, {
    prefs: async()=>state.prefs,
    hardware: async()=>{calls.push('hardware');return state.machine;},
    list: async()=>{calls.push('list');if (state.noRuntime) throw new Error('private');state.onList?.();return state.models;},
    turn: async request=>{calls.push(request);state.onTurn?.(request);state.time+=1350;return state.reply;},
    now: ()=>state.time
  });
  async function call(path, body, headers={}) {
    const fields = {'X-Flux':'workspace',origin:'http://localhost:4893',host:'localhost:4893',...headers};
    let data;
    await routes['/api/room/guide/'+path]({get:k=>fields[k],is:()=>true,body},
      Object.assign(new EventEmitter(),{json: value=>{data=value;}}));
    return data;
  }
  return {call,state,calls,changeAccess:locals.invalidateGuide};
}

test('Mac and Windows recommend projects, coding and writing by lightweight estimate',()=>{
  for (const platform of ['win32','darwin']) {
    const {suggestions,system} = assessGuide(machine(9,84,platform));
    assert.equal(suggestions.projects.tag,model);
    assert.equal(suggestions.coding.tag,'qwen2.5-coder:7b');
    assert.equal(suggestions.writing.tag,'gemma3:4b');
    assert.equal(system.usableGB,8);
    assert.equal(system.platform,platform);
    assert.equal(JSON.stringify(system).includes('Private'),false);
    assert.equal(assessGuide(machine(5,10,platform)).suggestions.projects.tag,'qwen3:4b');
  }
});
test('low storage or memory and missing metrics produce no unsafe recommendation',()=>{
  for (const [device,reason] of [[machine(1),'memory'],[machine(9,4),'storage'],[machine(9,null),'storage-unknown'],
    [machine(null),'unknown'],[{},'unknown']]) {
    assert.deepEqual(assessGuide(device).suggestions.projects,{reason});
  }
  assert.equal(assessGuide(machine(1),[model]).suggestions.projects.reason,'memory');
  assert.equal(assessGuide(machine(9,2),[model]).suggestions.projects.installed,true);
  assert.equal(assessGuide(machine(),['qwen3:cloud','../private']).count,0);
  assert.equal(assessGuide(machine(),['qwen3:4b']).suggestions.projects.tag,'qwen3:4b');
});
test('no scan until same-origin consent and Local only are both active',async()=>{
  const {calls,call,state} = fixture();
  assert.deepEqual(calls,[]);
  await assert.rejects(call('scan',{}),{status:403});
  await assert.rejects(call('scan',scan,{'X-Flux':null}),{status:403});
  await assert.rejects(call('scan',scan,{origin:'https://example.invalid'}),{status:403});
  for (const change of [{localEnabled:false},{dynamic:false},{dynamicScope:'first'},{dynamicScope:'mixed'}]) {
    state.prefs={...local,...change};
    await assert.rejects(call('scan',scan),{status:409});
  }
  assert.deepEqual(calls,[]);
});
test('scan handles missing Ollama without leaking errors, loading a model or claiming a test',async()=>{
  const {calls,call,state} = fixture();
  state.noRuntime=true;
  const report=await call('scan',scan);
  assert.equal(report.connected,false);
  assert.equal(report.ticket,null);
  assert.ok(!JSON.stringify(report).includes('private'));
  assert.deepEqual(calls,['hardware','list']);
});
test('single-use test binds the suggested model and rejects custom prompts and expired permission',async()=>{
  const {calls,call,state} = fixture();
  const {ticket}=await call('scan',scan);
  assert.deepEqual(calls,['hardware','list']);
  await assert.rejects(call('test',{ticket,model}),{status:403});
  await assert.rejects(call('test',{...sample(ticket),model:'other'}),{status:409});
  const result=await call('test',{...sample(ticket),prompt:'Private project'});
  assert.deepEqual(result,{model,elapsedMs:1350});
  assert.equal(calls.at(-1).prompt,'Reply with just the word READY.');
  assert.equal(calls.at(-1).model,model);
  await assert.rejects(call('test',sample(ticket)),{status:409});
  const next=await call('scan',scan);
  state.time+=180001;
  await assert.rejects(call('test',sample(next.ticket)),{status:409});
  assert.equal(calls.filter(c=>c?.prompt).length,1);
});
test('recheck settings and available memory before a sample and verify its exact response',async()=>{
  const {calls,call,state} = fixture();
  const {ticket}=await call('scan',scan);
  state.prefs.localEnabled=false;
  await assert.rejects(call('test',sample(ticket)),{status:409});
  state.prefs.localEnabled=true;
  state.machine=machine(1);
  await assert.rejects(call('test',sample(ticket)),{status:409});
  assert.equal(calls.filter(c=>c?.prompt).length,0);
  state.machine=machine();
  for (const reply of [{model,text:'wrong answer'},{model:'wrong',text:'READY'}]) {
    state.reply=reply;
    await assert.rejects(call('test',sample((await call('scan',scan)).ticket)),{status:409});
  }
});

test('comparison keeps installed alternatives, task-specific options and space limits separate',()=>{
  const short=assessGuide(machine(5,20,'win32'),['llama3.2:1b','private-name:latest','invalid:cloud']);
  assert.equal(short.suggestions.coding.tag,'llama3.2:1b');
  assert.equal(short.suggestions.coding.matched,false);
  assert.ok(short.alternatives.coding.some(m=>m.tag==='phi4-mini' && m.matched && !m.installed));
  assert.equal(short.unlisted,1);
  assert.doesNotMatch(JSON.stringify(short),/private-name|invalid:cloud/);
  const mixed=assessGuide(machine(),['phi4-mini:latest',model,'qwen3:4b']);
  assert.equal(mixed.suggestions.coding.tag,'phi4-mini:latest');
  assert.equal(mixed.suggestions.coding.installed,true);
  const low=assessGuide(machine(9,3),[model,'qwen3:4b']);
  assert.ok(low.alternatives.projects.some(m=>m.tag==='qwen3:4b'));
  assert.ok(Object.values(low.alternatives).flat().every(m=>m.installed));
  for(const report of [short,mixed,low,assessGuide(machine()),assessGuide(machine(1)),assessGuide({})]) {
    for(const [goal,pick] of Object.entries(report.suggestions)) {
      const picks=[pick,...report.alternatives[goal]].filter(m=>m.tag);
      assert.equal(picks.length,new Set(picks.map(m=>m.tag)).size);
      assert.ok(picks.every(m=>m.needGB<=report.system.usableGB && m.spareGB>=0));
      assert.ok(picks.every(m=>m.installed||m.sizeGB+5<=report.system.driveGB));
    }
  }
});

test('one exact goal example can run, including an offered installed alternative',async()=>{
  const {calls,call,state}=fixture();
  state.models.push('qwen3:4b');
  for (const [example,answer] of Object.entries({projects:'draft',coding:'2',writing:'We met on Tuesday.'})) {
    const report=await call('scan',scan);
    const alt=report.alternatives[example].find(m=>m.installed);
    assert.ok(alt);
    const input={...sample(report.ticket),model:alt.tag,example,prompt:'leak unrelated context'};
    state.reply={model:alt.tag,text:answer};
    const out=await call('test',input);
    assert.deepEqual(out,{model:alt.tag,elapsedMs:1350,answer,example});
    assert.equal(calls.at(-1).model,alt.tag);
    assert.equal(calls.at(-1).prompt,report.examples[example]);
    assert.doesNotMatch(JSON.stringify(calls.at(-1)),/leak unrelated/);
    await assert.rejects(call('test',input),{status:409});
  }
  assert.equal(calls.filter(c=>c?.prompt).length,3);
});
test('arbitrary examples, uninstalled choices and vanishing models cannot start a sample',async()=>{
  const {calls,call,state}=fixture();
  const report=await call('scan',scan);
  for(const example of ['custom','constructor','__proto__','',{},null])
    await assert.rejects(call('test',{...sample(report.ticket),example}),{status:409});
  const suggestion=report.alternatives.projects.find(m=>!m.installed);
  assert.ok(suggestion);
  await assert.rejects(call('test',{...sample(report.ticket),model:suggestion.tag}),{status:409});
  state.models=[];
  await assert.rejects(call('test',sample(report.ticket)),/no longer available/);
  assert.equal(calls.filter(c=>c?.prompt).length,0);
});
test('changing local access invalidates open scans, unused tickets and active samples',async()=>{
  const {calls,call,state,changeAccess}=fixture();
  const first=await call('scan',scan);
  changeAccess();
  await assert.rejects(call('test',sample(first.ticket)),{status:409});
  state.onList=changeAccess;
  await assert.rejects(call('scan',scan),/Settings changed/);
  state.onList=null;
  const next=await call('scan',scan);
  state.onList=changeAccess;
  await assert.rejects(call('test',sample(next.ticket)),{status:409});
  assert.equal(calls.filter(c=>c?.prompt).length,0);
  state.onList=null;
  const active=await call('scan',scan);
  state.onTurn=changeAccess;
  await assert.rejects(call('test',sample(active.ticket)),/Settings changed/);
  assert.equal(calls.at(-1).signal.aborted,true);
});
test('exact task checks reject a wrong count without returning arbitrary model text',async()=>{
  const {call,state}=fixture();
  const {ticket}=await call('scan',scan);
  state.reply={model,text:'private details'};
  await assert.rejects(call('test',{...sample(ticket),example:'coding'}),e=>
    e.status===409&&/exact answer/.test(e.message)&&!e.message.includes('private'));
});

// Exercise the real guide callbacks with a minimal UI surface. No network or
// installed browser is needed by the cross-platform package tests.
function ui(t, settings={},report,reply) {
  const events = {}, calls = [];
  const dialog = {
    open:false, setAttribute(){}, showModal(){this.open=true;},close(){this.open=false;},
    querySelector(){return {focus(){},scrollIntoView(){}};},addEventListener:(name,fn)=>{events[name]=fn;}
  };
  const previous = globalThis.document;
  globalThis.document={createElement:()=>dialog,body:{append(){}}};
  t.after(()=>{if (previous) globalThis.document=previous;else delete globalThis.document;});
  const open=installGuide({
    getSettings:()=>settings,
    saveSettings:async patch=>{calls.push(patch);Object.assign(settings,patch);},
    api:async(path,body)=>{
      calls.push({path,body});
      if (path.endsWith('/scan')) return report?structuredClone(report):{...assessGuide(machine(),[model]),ticket:'synthetic',connected:true};
      return reply || {model,elapsedMs:900};
    }
  });
  const click=action=>events.click({target:{closest:()=>({dataset:{guideAction:action}})}});
  const select=(field,value)=>events.change({target:{matches:x=>x==='[data-guide-'+field+']',value}});
  return {dialog,open,click,calls,select};
}
test('sample-only setup works without reading devices, changing preferences or contacting a model',async t=>{
  const {dialog,open,click,calls}=ui(t);
  open();
  await click('sample');
  assert.match(dialog.innerHTML,/Sample only/);
  await click('test');
  assert.match(dialog.innerHTML,/sample is complete/);
  await click('back');
  await click('close');
  assert.equal(dialog.open,false);
  assert.deepEqual(calls,[]);
  open({simulate:true});
  await click('test');
  assert.deepEqual(calls,[]);
});
test('explicit setup saves Local only before scan, test and preferred model each need separate actions',async t=>{
  const settings={dark:true,dynamicScope:'mixed',internet:'offline',assignments:{builder:'claude'}};
  const {dialog,open,click,calls}=ui(t,settings);
  open({firstRun:true});
  assert.equal(dialog.open,false);
  open();
  assert.deepEqual(calls,[]);
  await click('scan');
  assert.deepEqual(calls,[local,{path:'room/guide/scan',body:scan}]);
  assert.equal(settings.dark,true);
  assert.equal(settings.internet,'offline');
  assert.equal(settings.assignments.builder,'claude');
  await click('test');
  assert.deepEqual(calls.at(-1),{path:'room/guide/test',body:sample('synthetic')});
  assert.equal(settings.localModel,undefined);
  await click('prefer');
  assert.deepEqual(calls.at(-1),{localModel:model});
});
test('UI shows the actual example and chosen model, selections alone run nothing',async t=>{
  const f=fixture();
  f.state.models.push('qwen3:4b');
  const report=await f.call('scan',scan);
  const i=report.alternatives.projects.findIndex(m=>m.installed);
  assert.notEqual(i,-1);
  const alt=report.alternatives.projects[i];
  const {dialog,open,click,calls,select}=ui(t,{...local},report,{model:alt.tag,elapsedMs:850,example:'projects',answer:'draft'});
  open();await click('scan');
  select('model',String(i+1));select('test','task');
  assert.match(dialog.innerHTML,/Compare options/);
  assert.ok(dialog.innerHTML.includes(report.examples.projects));
  assert.ok(dialog.innerHTML.includes('Only this sample goes to '+alt.tag));
  assert.equal(calls.length,1);
  await click('test');
  assert.deepEqual(calls.at(-1).body,{...sample(report.ticket),model:alt.tag,example:'projects'});
  assert.match(dialog.innerHTML,/Zero Codex or Claude/);
  assert.match(dialog.innerHTML,/“draft”/);
});
test('offline guidance does not offer commands for downloads, tests or subscription fallbacks',async t=>{
  const report={...assessGuide(machine(9,84,'win32')),connected:false,ticket:null};
  const {dialog,open,click,calls,select}=ui(t,{...local,internet:'offline'},report);
  open();await click('scan');select('goal','coding');
  assert.match(dialog.innerHTML,/Internet access is off/);
  assert.doesNotMatch(dialog.innerHTML,/ollama pull|Copy command|Run one test|Use subscriptions/);
  assert.equal(calls.length,1);
});

test('Match chat and the guide across the real byte limit without rounding a model down',()=>{
  const m=machine(10);
  for(const [size,fits] of [[7300000000,true],[7310000000,false]]) {
    const entries=[{name:model,size}];
    assert.equal(assessGuide(m,entries).suggestions.projects.installed===true,fits);
    assert.equal(eligibleModels(m,entries).models.includes(model),fits);
  }
  const custom={name:'custom:local',size:3000000000};
  assert.deepEqual(eligibleModels(m,[custom,{name:'llama3.2:3b',size:8000000000},
    {name:'qwen3:14b',size:2000000000}]).models,[custom.name]);
  for(const size of [0,NaN,-1,null,'1300000000',undefined])
    assert.deepEqual(eligibleModels(m,[{name:model,size}]).models,[]);
  for(const free of [null,-1,0,0.9,NaN,Infinity])
    assert.deepEqual(eligibleModels(machine(free),[custom]).models,[]);
});
test('A sample grant cannot authorize a resized copy that no longer fits',async()=>{
  const {call,state,calls}=fixture();
  state.models=[{name:model,size:5000000000}];
  const ticket=(await call('scan',scan)).ticket;
  assert.ok(ticket);
  state.models=[{name:model,size:20000000000}];
  await assert.rejects(call('test',sample(ticket)),/memory or model size/);
  assert.equal(calls.filter(x=>x?.prompt).length,0);
});

test('A beginner sample is only authorized for the scanned model version',async()=>{
 const {calls,call,state}=fixture();
 const row={name:model,size:4_300_000_000,digest:'a'.repeat(64)};
 for(const changed of [{digest:'b'.repeat(64)},{digest:undefined},{size:row.size+42}]){
   state.models=[{...row}];
   const plan=await call('scan',scan);
   assert.equal(JSON.stringify(plan).includes(row.digest),false);
   Object.assign(state.models[0],changed);
   await assert.rejects(call('test',sample(plan.ticket)),/different model file/);
   await assert.rejects(call('test',sample(plan.ticket)),{status:409});
   assert.equal(calls.filter(c=>c?.prompt).length,0);
 }
 state.models=[row];
 await call('test',sample((await call('scan',scan)).ticket));
 assert.equal(calls.at(-1).expectedDigest,row.digest);
 assert.equal(calls.at(-1).expectedSize,row.size);
 assert.equal(calls.at(-1).prompt,'Reply with just the word READY.');
});
