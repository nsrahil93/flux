// No real requests or server. Even an unexpected call can only reach this fake.
import {test, mock, beforeEach} from 'node:test';
import assert from 'node:assert/strict';

const base='http://127.0.0.1:11434/api/';
const model='sample/tiny:1.2b';
const tags={name:model,model,size:123456,digest:'sample',details:{format:'gguf'}};
const show={details:{format:'gguf'},model_info:{'general.architecture':'example'},capabilities:['completion','tools']};
const reply=(content,done=false,extra={})=>({model,message:{role:'assistant',content},done,...extra});
const meta = o => new Response(JSON.stringify(o));
const encode = rows => rows.map(r=>typeof r==='string'?r:JSON.stringify(r)).join('\r\n');
const input={model,system:'Sample system',prompt:'Sample brief'};
let log,listing,details,chat,fake;
mock.method(globalThis,'fetch',async(url,options)=>{
  log.push({url,options});
  assert.ok([base+'tags',base+'show',base+'chat'].includes(url));
  assert.equal(options.redirect,'error');
  assert.equal(options.credentials,'omit');
  assert.equal(options.method,url.endsWith('/tags')?'GET':'POST');
  assert.ok(options.signal instanceof AbortSignal);
  if(fake) return fake(url,options);
  if(url===base+'tags') return meta({models:listing});
  if(url===base+'show') return meta(typeof details==='function'?details(JSON.parse(options.body).model):details);
  return typeof chat==='function'?chat(options):new Response(encode(chat));
});
const {listLocalInventory,listLocalModels,localStatus,localTurn,validLocalModelName}=await import('../server/ollamaRoom.js');
beforeEach(()=>{
  log=[]; listing=[tags]; details=show; fake=null;
  chat=[reply('Draft'),reply('',true,{done_reason:'stop'})];
});
test('Only verified local chat models are listed. Tags and show send no brief.', async()=>{
  listing=[tags,...['cloud:latest','abc:foo-cloud','abc:remote','plain','embed','text','alias','blank'].map(name=>({...tags,name,model:name})),
    {...tags,name:'marked',model:'marked',remote_host:'upstream'}, {...tags,name:'tiny',model:'tiny',size:0}];
  details=name=>({
    plain:{...show,remote_model:'larger'},
    embed:{...show,capabilities:['embedding']},
    text:{...show,thinking:{values:[true]}},
    alias:{...show,remote_host:'upstream'},
    blank:{...show,model_info:{}}
  })[name]||show;
  assert.deepEqual(await listLocalModels(),[model]);
  assert.equal((await localStatus(model)).ready,true);
  assert.equal(log.filter(r=>r.url===base+'chat').length,0);
  for(const {options} of log)if(options.body) assert.deepEqual(Object.keys(JSON.parse(options.body)),['model']);
});
test('Reject unsafe names before fetching anything', async()=>{
  for(const name of ['cloud','model:Cloud','abc-remote','http://host','a b','../model','owner//tiny','a\nb','server:88/tiny:1','a'.repeat(200),null,5]) {
    assert.equal(validLocalModelName(name),false);
    assert.equal((await localStatus(name)).ready,false);
    await assert.rejects(localTurn({...input,model:name}),/Select an installed/);
  }
  assert.equal(log.length,0);
});
test('Missing, ambiguous, remote or replaced models cannot receive the chat',async()=>{
  assert.equal((await localStatus(model)).ready,true);
  for(const rejected of [[],[tags,tags],[{...tags,model:'alias'}],[{...tags,details:{parent_model:'original-cloud'}}],[{...tags,remoteModel:'alias'}]]) {
    listing=rejected;
    await assert.rejects(localTurn(input),/installed/);
  }
  listing=[tags];
  for(const info of [{...show,remoteHost:'upstream'},{...show,details:{format:'cloud'}},{...show,digest:'changed'},{}]){
    details=info;
    await assert.rejects(localTurn(input),/installed/);
  }
  assert.ok(!log.some(x=>x.url===base+'chat'));
});
test('UTF-8 stream fragments, including a final line without newline. No reasoning, no tools.',async()=>{
  const deltas=[],models=[];
  chat=()=>{
    const thought=reply('');
    thought.message.thinking='never share';
    const bytes=new TextEncoder().encode(encode([thought,reply('Hi '),reply('✓',true,{done_reason:'stop'})]));
    return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close();}}));
  };
  const out=await localTurn({...input,onModel:m=>models.push(m),onDelta:t=>deltas.push(t)});
  assert.deepEqual(models,[model]);
  assert.deepEqual(deltas,['Hi ','✓']);
  assert.deepEqual(out,{model,text:'Hi ✓'});
  assert.deepEqual(log.map(x=>x.url),['tags','show','chat'].map(x=>base+x));
  assert.deepEqual(JSON.parse(log.at(-1).options.body),{model,stream:true,think:false,messages:[
    {role:'system',content:input.system},{role:'user',content:input.prompt}
  ]});
});
test('Fail closed on upstream, tool, reasoning, truncation and bad stream data', async()=>{
  for(const rows of [
    [reply('never share',true,{remote_host:'upstream'})],
    [reply('never share',true,{model:'proxy:cloud'})],
    [reply('never share',true,{message:{role:'assistant',tool_calls:[{name:'tool'}],content:'never share'}})],
    [reply('<thi'),reply('nk>never share</think>',true)],
    [reply('never share',true,{done_reason:'length'})],
    [reply('never share',true,{message:{role:'user',content:'never share'}})],
    [reply('part')],[reply('',true)],[reply('ok',true),reply('never share',true)],
    [reply('a'.repeat(40001),true)],['not json'],[{error:'never share'}]
  ]) {
    chat=rows;
    const deltas=[];
    await assert.rejects(localTurn({...input,onDelta:t=>deltas.push(t)}),e=>!e.message.includes('never share'));
    assert.doesNotMatch(deltas.join(''),/never share|<thi/);
  }
});
test('Service, redirect, HTTP and timeout errors never expose diagnostics', async()=>{
  for(const bad of [()=>{throw new Error('private error')},()=>new Response('private error',{status:500}),()=>({redirected:true}),()=>meta({error:'private error'})]){
    fake=bad;
    const result=await localStatus(model);
    assert.equal(result.ready,false);
    assert.doesNotMatch(result.detail,/private error/);
  }
  const expired=new AbortController();
  expired.abort(new DOMException('test','TimeoutError'));
  await assert.rejects(listLocalModels(expired.signal),/timed out/);
});
test('Stop applies both before initial requests and between streamed events',async()=>{
  const stopped=new AbortController();stopped.abort();
  await assert.rejects(localTurn({...input,signal:stopped.signal}),/stopped/);
  assert.equal(log.length,0);
  const current=new AbortController(),seen=[];
  chat=[reply('first'),reply('second',true)];
  await assert.rejects(localTurn({...input,signal:current.signal,onDelta:t=>{seen.push(t);current.abort();}}),/stopped/);
  assert.deepEqual(seen,['first']);
  assert.equal(log.at(-1).options.signal.aborted,true);
});

test('Verified inventory exposes bytes internally and stops a changed size at the last check',async()=>{
  assert.deepEqual(await listLocalInventory(),[{name:model,size:tags.size}]);
  assert.equal((await localStatus(model)).size,tags.size);
  await assert.rejects(localTurn({...input,expectedSize:tags.size+1}),/size changed/);
  assert.equal(log.filter(r=>r.url===base+'chat').length,0);
});
test('Project and guide do not overlap local inferences, even outside a shared room',async()=>{
  const first=localTurn(input);
  await assert.rejects(localTurn(input),/Wait for the local model/);
  await first;
  assert.equal(log.filter(r=>r.url===base+'chat').length,1);
  assert.equal((await localTurn(input)).text,'Draft');
});

test('Bad neighbors cannot hide a verified private model with a different name',async()=>{
  const item=name=>({...tags,name,model:name});
  listing=[item('bad name'),item('../other'),item('unsafe:cloud'),{...item('disguised:ok'),remote:true},
    item('twice'),item('twice'),item('private:ok')];
  assert.deepEqual(await listLocalInventory(),[{name:'private:ok',size:tags.size}]);
  assert.equal(log.filter(r=>r.url===base+'show').length,1);
  assert.equal(log.filter(r=>r.url===base+'chat').length,0);
});

const thinking=(family,values)=>({...show,details:{...show.details,family},
  model_info:{'general.architecture':family},capabilities:['completion','thinking'],thinking:{values}});
const chatBody=()=>JSON.parse(log.at(-1).options.body);
test('Ollama named levels come from verified metadata, including in dynamic selection',async()=>{
  details=thinking('gptoss',['high','low','medium']);
  const efforts=['low','medium','high'];
  assert.deepEqual(await listLocalInventory(),[{name:model,size:tags.size,efforts}]);
  const status=await localStatus(model);
  assert.deepEqual(status.efforts,efforts);
  assert.ok(!('quick' in status));
  for (const effort of [undefined,...efforts]) {
    await localTurn({...input,effort});
    assert.equal(chatBody().think,effort??'low');
  }
  await assert.rejects(localTurn({...input,fast:true}),/setting/);
  assert.equal(log.filter(x=>x.url===base+'chat').length,4);
});
test('Standard local speed leaves reasoning levels intact and never adds an Ollama speed parameter',async()=>{
  details=thinking('gptoss',['low','high']);
  assert.deepEqual((await localStatus(model)).speeds,['standard']);
  for(const effort of ['low','high']){
    await localTurn({...input,effort,speed:'standard'});
    assert.equal(chatBody().think,effort);
    assert.deepEqual(Object.keys(chatBody()).sort(),['messages','model','stream','think']);
  }
});
test('Unsupported local speed fails before metadata lookup even when thinking can be turned off',async()=>{
  details=thinking('qwen3',[false,true]);
  for(const speed of ['fast','priority','low','high','STANDARD','',true,null,0,{},['standard']])
    await assert.rejects(localTurn({...input,speed,effort:'on'}),/standard/i);
  for(const fast of [true,null,'true',1])
    await assert.rejects(localTurn({...input,speed:'standard',fast}),/standard/i);
  assert.deepEqual(log,[]);
});
test('Boolean controls explicitly enable or skip thinking without exposing internal output',async()=>{
  details=thinking('gemma4',[true,false]);
  const status=await localStatus(model);
  assert.deepEqual(status.efforts,['off','on']);
  assert.ok(!('quick' in status));
  assert.deepEqual(await listLocalInventory(),[{name:model,size:tags.size,efforts:['off','on']}]);
  const thought=reply('');
  thought.message.thinking='private';
  chat=[thought,reply('Public',true)];
  for (const choice of [{effort:'on',speed:'standard'},{effort:'off',speed:'standard'},{effort:'on'},{effort:'off'},{}]) {
    const deltas=[];
    const result=await localTurn({...input,...choice,onDelta:s=>deltas.push(s)});
    assert.equal(chatBody().think,choice.effort==='on');
    assert.deepEqual(deltas,['Public']);
    assert.deepEqual(result,{model,text:'Public'});
  }
  chat=[reply('<|cha'),reply('nnel|>analysis private',true)];
  const leaked=[];
  await assert.rejects(localTurn({...input,effort:'on',onDelta:s=>leaked.push(s)}),/hidden reasoning/);
  assert.deepEqual(leaked,[]);
});
test('Legacy, ambiguous and changed thinking controls cannot silently change a requested setting',async()=>{
  const saved=thinking('qwen3',[false,true]);
  details=saved;
  assert.deepEqual((await localStatus(model)).efforts,['off','on']);
  for (const choice of [{effort:'on',fast:true},{effort:'low'},{effort:true},{effort:'HIGH'},{fast:'true'},{fast:null}])
    await assert.rejects(localTurn({...input,...choice}),/setting/);
  for (const info of [show,{...saved,thinking:undefined},{...saved,capabilities:['completion']},
                     thinking('qwen3',[false]),thinking('qwen3',[false,'true']),thinking('gptoss',[false,true])]) {
    details=info;
    const status=await localStatus(model);
    assert.equal(status.ready,true);
    assert.deepEqual(status.efforts,[]);
    assert.ok(!('quick' in status));
    for (const choice of [{effort:'on'},{effort:'off'},{fast:true}]) await assert.rejects(localTurn({...input,...choice}),/setting/);
  }
  details=thinking('gptoss',['low','high']);
  assert.deepEqual((await localStatus(model)).efforts,['low','high']);
  await assert.rejects(localTurn({...input,effort:'medium'}),/setting/);
  assert.ok(!log.some(x=>x.url===base+'chat'));
});

test('Installed fingerprints normalize SHA-256 and never forward the approval metadata to chat',async()=>{
  const digest='ab'.repeat(32);
  listing=[{...tags,digest:'sha256:'+digest.toUpperCase()}];
  details={...show,digest};
  assert.deepEqual(await listLocalInventory(),[{name:model,size:tags.size,digest}]);
  assert.equal((await localStatus(model)).digest,digest);
  assert.equal((await localTurn({...input,expectedSize:tags.size,expectedDigest:digest})).model,model);
  assert.deepEqual(log.slice(-3).map(c=>c.url),['chat','tags','show'].map(path=>base+path));
  const sent=log.at(-3).options.body;
  assert.equal(sent.includes(digest),false);
  assert.equal(sent.includes('expectedSize'),false);
  assert.ok(log.slice(-2).every(c=>!String(c.options.body).includes(input.prompt)));
});
test('Same-size replacements, missing fingerprints and malformed metadata stop before chat',async()=>{
  const digest='ab'.repeat(32);
  for(const changed of ['ba'.repeat(32),undefined,'private model path',{},'invalid']){
    listing=[{...tags,digest:changed}];
    await assert.rejects(localTurn({...input,expectedSize:tags.size,expectedDigest:digest}),/file changed/);
    assert.equal(log.some(c=>c.url.endsWith('/chat')),false);
    assert.equal(JSON.stringify(log).includes(input.prompt),false);
    assert.equal(JSON.stringify(await listLocalInventory()).includes('private model path'),false);
  }
});

test('A local replacement at completion cannot become a finished reply or cause a second request',async()=>{
 const digest='aa'.repeat(32),original={...tags,digest};
 for(const [replacement,modelIssue] of [[{...original,digest:'bb'.repeat(32)},'changed'],
   [{...original,size:tags.size+1},'changed'],[{...tags},'unverified'],[null,'unverified'],[{...original,remote_host:'other'},'unverified']]){
   log=[];listing=[original];
   chat=()=>{listing=replacement?[replacement]:[];return new Response(encode([reply('Provisional',true)]))};
   const text=[];
   await assert.rejects(localTurn({...input,expectedDigest:digest,expectedSize:tags.size,onDelta:t=>text.push(t)}),{modelIssue});
   assert.deepEqual(text,['Provisional']);
   assert.equal(log.filter(c=>c.url===base+'chat').length,1);
   assert.equal(log.filter(c=>c.url===base+'tags').length,2);
   assert.equal(log.filter(c=>String(c.options.body).includes(input.prompt)).length,1);
 }
});
test('A different name or unconfirmed local model in the final chunk invalidates streamed text',async()=>{
 for(const [name,modelIssue] of [['unrelated:1b','changed'],[null,'unverified']]){
   chat=[reply('First'),reply('',true,{model:name})];
   const text=[];
   await assert.rejects(localTurn({...input,onDelta:t=>text.push(t)}),{modelIssue});
   assert.deepEqual(text,['First']);
 }
});
