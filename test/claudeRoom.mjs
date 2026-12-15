// Test the installed-CLI boundary with streams only. No command, prompt, auth
// request, credentials or provider traffic ever leaves the test process.
import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough, Writable} from 'node:stream';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const cwd=mkdtempSync(join(tmpdir(),'claude-fixture-'));
const account={loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',subscriptionType:'max',email:'never-output-user-info'};
const mac=process.platform==='darwin';
const generic=JSON.parse(fs.readFileSync(new URL('fixtures/chart.json',import.meta.url),'utf8'))['fresh-during'];
const genericInventory=JSON.stringify(generic.inventory);
const hello={type:'system',subtype:'init',apiKeySource:'none',model:'claude-fixture',tools:[],mcp_servers:[],plugins:mac?generic.init.plugins:[]};
const result={type:'result',model:hello.model,subtype:'success',num_turns:1,is_error:false,result:'Done ✓',permission_denials:[],total_cost_usd:0.01};
const event=(type,rest={})=>({type:'stream_event',event:{type,...rest}});
const encode=records=>records.map(r=>JSON.stringify(r)).join('\n');
const fixtureHelp='Options:\n  --effort <level>    Effort level for the current session\n                      (low, medium, high, xhigh, max)\n  --model <model>    Pick a model';
let auth,stream,problem,help,calls=[],inventory,onListed,onTask,guardFailure,guardEvent;
const guardProgram='/usr/bin/sandbox-exec';
const guardProfile='(version 1)(allow default)(deny network-bind (local unix-socket))(deny network-inbound)';
mock.method(childProcess,'spawn',(filename,args,options)=>{
  const proc=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
  const raw={program:filename,args:[...args]};
  if(filename===guardProgram){
    assert.equal(args[0],'-p');assert.equal(args[1],guardProfile);
    filename=args[2];args=args.slice(3);
  }
  const call={filename,args,options,raw,stdin:'',killed:[]};
  calls.push(call);
  if(raw.program===guardProgram&&guardFailure===(args[0]==='-p'?'request':'list'))
    throw Error('never-output');
  let closed=false;
  function close(code) {
    if(closed)return;closed=true;
    proc.stdout.end();proc.stderr.end();
    queueMicrotask(()=>proc.emit('close',code));
  }
  proc.kill=sig=>{ call.killed.push(sig);close(null); };
  proc.stdin=new Writable({
    write(chunk,encoding,next){call.stdin+=chunk.toString();next();},
    final(next){
      next();
      queueMicrotask(()=>{
        if(raw.program===guardProgram&&guardEvent?.stage===(args[0]==='-p'?'request':'list')){
          if(guardEvent.mode==='missing')proc.emit('error',Object.assign(Error('never-output'),{code:'ENOENT'}));
          if(guardEvent.mode==='interrupted')guardEvent.controller.abort();
          if(guardEvent.mode==='exit'){proc.stderr.write('never-output');close(71)}
          return;
        }
        if(args[0]==='auth') {
          proc.stdout.write(JSON.stringify(auth,null,2));close(0);return;
        }
        if(args[0]==='--help') {
          if(help===null){ close(1);return; }
          proc.stdout.write(help);close(0);return;
        }
        if(args.includes('plugin')&&args.includes('list')){
          onListed?.();proc.stdout.write(inventory??genericInventory);close(0);return;
        }
        onTask?.();
        if(problem==='hang')return;
        if(problem==='billing')proc.stderr.write('NOTICE: Extra usage is now active.');
        if(problem==='error')proc.emit('error',Error('never-output-user-info'));
        if(closed)return;
        const bytes=Buffer.from(stream);
        for(let i=0;i<bytes.length&&!closed;i+=2)proc.stdout.write(bytes.subarray(i,i+2));
        close(0);
      });
    }
  });
  return proc;
});
const genericRealpath=fs.realpathSync;
const sampleBin=join((await import('node:os')).homedir(),'.local/bin/claude');
mock.method(fs,'realpathSync',(file,...args)=>file===sampleBin?file:genericRealpath(file,...args));
mock.method(fs,'statSync',file=>({isFile:()=>/[\\/]claude(?:\.exe)?$/.test(file),
  dev:1n,ino:6n,size:1024n,mtimeNs:2n,ctimeNs:3n,mode:0o100755n}));
syncBuiltinESMExports();
const {claudeStatus,claudeTurn}=await import('../server/claudeRoom.js');
const turn=overrides=>claudeTurn({prompt:'fixture prompt',system:'Static system',cwd,...overrides});
test.beforeEach(()=>{auth={...account};calls=[];stream=encode([hello,result]);problem=null;help=fixtureHelp;});
test.after(()=>{mock.restoreAll();syncBuiltinESMExports();rmSync(cwd,{recursive:true,force:true});});

test('Conflicting model reports stop Claude before handing off the replacement',async()=>{
 for(const item of [event('message_start',{message:{model:'claude-other'}}),
  {type:'assistant',message:{model:'claude-other',content:[{type:'text',text:'other'}]}},
  {...result,model:'claude-other'}]){
   stream=encode([hello,item,result]);
   await assert.rejects(turn(),/model changed during this reply/i);
 }
 stream=encode([hello,event('message_start',{message:{model:hello.model}}),{...result,model:hello.model}]);
 assert.equal((await turn()).model,hello.model);
});

test('Only signed-in first-party Max and Pro are accepted, without account details',async()=>{
  for(const subscriptionType of ['max','pro']) {
    auth.subscriptionType=subscriptionType;
    const status=await claudeStatus();
    assert.equal(status.ready,true);
    assert.deepEqual(status.efforts,['low','medium','high','xhigh','max']);
    assert.doesNotMatch(JSON.stringify(status),/never-output/);
  }
  assert.deepEqual(calls.map(c=>c.args[0]),['auth','--help','auth','--help']);
  assert.ok(calls.every(c=>!c.stdin));
  calls=[];
  for(const change of [{loggedIn:false},{authMethod:'apiKey'},{subscriptionType:'team'},{subscriptionType:null},{apiProvider:'external'},{apiKeySource:'environment'},{extraUsageEnabled:true}]) {
    auth={...account,...change};
    const status=await claudeStatus();
    assert.equal(status.ready,false);
    await assert.rejects(turn(),/subscription|usage/);
  }
  assert.ok(calls.every(c=>c.args[0]==='auth' && !c.stdin));
});
test('Clean environment and isolated flags, one turn, prompt only on stdin',async()=>{
  const r=await turn();
  assert.deepEqual(r,{text:'Done ✓',model:'claude-fixture'});
  assert.equal(calls.length,mac?3:2);
  const check=calls[0],command=calls.at(-1);
  if(mac){
    assert.deepEqual(calls[1].args,['--safe-mode','--setting-sources','project','--strict-mcp-config','plugin','list','--json']);
    assert.equal(calls[1].stdin,'');assert.equal(calls[1].options.cwd,cwd);
  }
  assert.deepEqual(check.args,['auth','status','--json']);
  for(const c of calls){
    if(process.platform==='win32'){
      assert.ok(c.options.env.SystemRoot && c.options.env.USERPROFILE);
      assert.doesNotMatch(Object.keys(c.options.env).join(','),/API_KEY|_TOKEN|_SECRET/);
    }else assert.deepEqual(Object.keys(c.options.env).sort(),['CLAUDE_CODE_DISABLE_FAST_MODE','HOME','LANG','PATH','TMPDIR','USER']);
    assert.equal(c.options.env.CLAUDE_CODE_DISABLE_FAST_MODE,'1');
    assert.equal(c.options.shell,false);
    assert.ok(c.filename.endsWith(join('.local','bin',process.platform==='win32'?'claude.exe':'claude')));
  }
  assert.equal(command.options.cwd,cwd);
  assert.equal(command.stdin,'fixture prompt');
  const args=command.args;
  for(const a of ['-p','--safe-mode','--verbose','--include-partial-messages','--strict-mcp-config','--disable-slash-commands','--no-session-persistence']) assert.ok(args.includes(a));
  for(const a of ['--bare','--model','--resume','--fallback-model','--effort','--fast','fixture prompt']) assert.ok(!args.includes(a));
  for(const [arg,value] of Object.entries({'--tools':'','--setting-sources':'project','--max-turns':'1','--permission-prompts':'none','--output-format':'stream-json','--system-prompt-snapshot':'off','--prompt-suggestions':'false'})) assert.equal(args[args.indexOf(arg)+1],value);
});
test('Claude effort is requested for just this turn, after an isolated help check',async()=>{
  help='  --effort <level>  Effort (max, low, high,\r\n       ultracode, high)\r\n  --another <v> (medium, xhigh)';
  assert.deepEqual((await claudeStatus()).efforts,['low','high','max']);
  calls=[];
  assert.equal((await turn({effort:'high',fast:false})).text,result.result);
  assert.deepEqual(calls.map(c=>c.args[0]),mac?['auth','--help','--safe-mode','-p']:['auth','--help','-p']);
  assert.deepEqual(calls[1].args,['--help']);
  assert.equal(calls[1].stdin,'');
  assert.deepEqual(calls.at(-1).args.slice(-2),['--effort','high']);
  assert.equal(calls.at(-1).stdin,'fixture prompt');
  for(const arg of ['--fast','--model','--settings'])assert.ok(!calls.at(-1).args.includes(arg));
  await turn();
  assert.ok(!calls.at(-1).args.includes('--effort'));
});
test('Claude rechecks requested effort before sending. Old or unrecognized help permits only the default',async()=>{
  assert.ok((await claudeStatus()).efforts.includes('xhigh'));
  for(help of [null,'','--effort <level>\n  --other (low, high, xhigh)','--model <effort> (high, xhigh)','--effort <level> (ultracode)']){
    const status=await claudeStatus();
    assert.equal(status.ready,true);
    assert.deepEqual(status.efforts,[]);
    await assert.rejects(turn({effort:'xhigh'}),/could not confirm this effort/);
  }
  help='--effort <level>  Effort level (low, medium)';
  await assert.rejects(turn({effort:'xhigh'}),/could not confirm this effort/);
  assert.ok(calls.every(c=>!c.stdin && c.args[0]!=='-p'));
  assert.equal((await turn()).text,result.result);
});
test('Claude Standard is explicit for the child only and does not alter effort',async()=>{
  const before=process.env.CLAUDE_CODE_DISABLE_FAST_MODE;
  const status=await claudeStatus();
  assert.deepEqual(status.speeds,['standard']);
  for (const effort of ['low','high','max']){
    await turn({speed:'standard',effort});
    const call=calls.at(-1);
    assert.equal(call.options.env.CLAUDE_CODE_DISABLE_FAST_MODE,'1');
    assert.deepEqual(call.args.slice(-2),['--effort',effort]);
    assert.ok(!call.args.includes('--fast')&&!call.args.includes('--settings'));
  }
  assert.equal(process.env.CLAUDE_CODE_DISABLE_FAST_MODE,before);
});
test('Unsupported Claude speed never invokes the CLI, including its account check',async()=>{
  for (const speed of ['fast','priority','low','high','STANDARD','',true,null,0,{},['standard']])
    await assert.rejects(turn({speed,effort:'high'}),/standard/i);
  await assert.rejects(turn({speed:'standard',fast:true}),/standard/i);
  assert.deepEqual(calls,[]);
});
test('No Claude Fast, extra tool modes or malformed efforts reach the CLI',async()=>{
  for(const fast of [true,'false',1,null])await assert.rejects(turn({fast}),/usage credits/);
  for(const effort of ['ultracode','High','high --fast','--model','',null,[],true,1])
    await assert.rejects(turn({effort}),/valid Claude effort/);
  assert.equal(calls.length,0);
});
test('Startup notices cannot become public text or authorize tools',async()=>{
 const status={type:'auth_status',isAuthenticating:false,output:['internal notice']};
 stream=encode([status,hello,result]);
 assert.equal((await turn()).text,result.result);
 stream=encode([status,{...hello,tools:['Bash']},result]);
 await assert.rejects(turn(),/Tools must be disabled/);
 stream=encode([status,result]);
 await assert.rejects(turn(),/Missing startup record/);
});
test('Known Claude Code safe-mode built-ins are metadata. Other plugins, extra folders and external tools are stopped',async()=>{
  const plugins=['agents-md','telemetry','privacy','plugin-authoring','verbs'].map(k=>({name:'cc-plugin-'+k,path:'builtin',source:'cc-plugin-'+k+'@builtin'}));
  stream=encode([{...hello,plugins,skills:[],served_by_anthropic:true,additional_directories:[]},result]);
  assert.equal((await turn()).text,result.result);
  for(const bad of [{plugins:[{...plugins[0],path:'external'}]},{plugins:[{...plugins[0],source:'elsewhere'}]},{plugins:[{name:'other',path:'builtin',source:'other@builtin'}]},{additional_directories:['other']},{skills:['external']},{served_by_anthropic:false}]) {
    stream=encode([{...hello,...bad},result]);
    await assert.rejects(turn(),/unexpected response/);
  }
});
test('Partial chunks expose only assistant text and model names, once, across UTF-8 boundaries',async()=>{
  const models=[],deltas=[];
  stream=encode([hello,event('message_start',{message:{model:hello.model}}),
    event('content_block_start',{index:0,content_block:{type:'thinking'}}),
    event('content_block_delta',{index:0,delta:{type:'thinking_delta',thinking:'never-output-reasoning'}}),
    event('content_block_stop',{index:0}),
    event('content_block_start',{index:1,content_block:{type:'text'}}),
    ...['Done ','✓'].map(text=>event('content_block_delta',{index:1,delta:{type:'text_delta',text}})),
    {type:'assistant',message:{model:hello.model,content:[{type:'thinking',thinking:'never-output-reasoning'},{type:'text',text:'Done ✓'}]}},
    {type:'rate_limit_event',rate_limit_info:{status:'allowed',isUsingOverage:false}},result]);
  const value=await turn({onModel:x=>models.push(x),onDelta:x=>deltas.push(x)});
  assert.deepEqual(models,[hello.model]);
  assert.deepEqual(deltas,['Done ','✓']);
  assert.equal(value.text,deltas.join(''));
});
test('Deny extra usage, retries, tool calls, invalid data, non-subscription API keys and repeated turns',async()=>{
  for (const item of [
    {type:'rate_limit_event',rate_limit_info:{status:'allowed',isUsingOverage:true}},
    {type:'rate_limit_event',rate_limit_info:{status:'allowed_warning'}},
    {type:'system',subtype:'api_retry'},
    event('content_block_start',{index:0,content_block:{type:'tool_use'}}),
    {type:'assistant',message:{content:[{type:'tool_use',name:'never-output'}]}},
    {...result,num_turns:2},{...result,is_error:true,result:'never-output'},
    {...hello,apiKeySource:'env'},{...hello,tools:['Bash']},{...hello,mcp_servers:[{}]}
  ]) {
    stream=encode(item.subtype==='init'?[item,result]:[hello,item,result]);
    await assert.rejects(turn(),e=>!e.message.includes('never-output'));
    assert.deepEqual(calls.at(-1).killed,['SIGTERM']);
  }
  stream='not-json-never-output\n';
  await assert.rejects(turn(),/unexpected response/);
  problem='billing';await assert.rejects(turn(),/extra usage/);
  problem='error';await assert.rejects(turn(),e=>!e.message.includes('never-output'));
});
test('Truncated or interrupted replies never become handoffs, even with a success envelope',async()=>{
  for (const stop_reason of ['max_tokens','tool_use','refusal','pause_turn']) {
    for (const events of [
      [event('message_delta',{delta:{stop_reason}}),result],
      [{type:'assistant',message:{stop_reason,content:[]}},result],
      [{...result,stop_reason}]
    ]) {
      stream=encode([hello,...events]);
      await assert.rejects(turn(),/unexpected response/);
    }
  }
  stream=encode([hello,event('message_delta',{delta:{stop_reason:'end_turn'}}),{...result,stop_reason:'end_turn'}]);
  assert.equal((await turn()).text,result.result);
});
test('Abort interrupts only the test child, no retry',async()=>{
  const controller=new AbortController();
  problem='hang';
  const pending=turn({signal:controller.signal});
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(calls.length,mac?3:2);
  assert.deepEqual(calls.at(-1).killed,['SIGTERM']);
  await assert.rejects(turn({signal:controller.signal}),{name:'AbortError'});
  assert.equal(calls.length,mac?3:2);
});
test('No request from a directory that could contain user instructions',async()=>{
  const folder=mkdtempSync(join(cwd,'project-'));
  writeFileSync(join(folder,'CLAUDE.md'),'not instructions');
  try { await assert.rejects(turn({cwd:folder}),/empty working folder/); }
  finally { rmSync(folder,{recursive:true,force:true}); }
  assert.equal(calls.length,0);
});
test('Startup counts distinguish new built-ins, invalid sources, duplicates and external entries without disclosure',async()=>{
 const item=(name='cc-plugin-privacy')=>({name,source:name+'@builtin',path:'builtin'});
 const novel=item('never-output');
 for(const [plugins,reason] of [
   [[novel,item()],/recognized 1 of 2 reported components/],
   [[item(),novel,item('never-output2')],/recognized 1 of 3 reported components/],
   [[novel,{...item(),path:'external'}],/External extension/],
   [[{...novel,source:'bad'}],/source mismatch/],
   [[item(),item()],/Repeated built-in/],
   [[{name:42,path:'builtin',source:'42@builtin'}],/Invalid extension/]
 ]){
   stream=encode([{...hello,plugins},result]);
   const visible=[];
   await assert.rejects(turn({onDelta:d=>visible.push(d),onModel:d=>visible.push(d)}),
     err=>reason.test(err.message)&&!err.message.includes('never-output')&&err.message.includes('stopped before sharing'));
   assert.deepEqual(visible,[]);
 }
});

test('Rejected startup metadata names the class of problem, never an extension, path or credential',async()=>{
  for(const [plugins,kind] of [
    [[{name:'never-output',path:'builtin',source:'never-output@builtin'}],/unrecognized built-in/i],
    [[{name:'cc-plugin-privacy',path:'builtin',source:'never-output'}],/source mismatch/i],
    [[{name:'never-output',path:'never-output',source:'never-output'}],/external extension/i],
    [{never:'never-output'},/invalid extension list/i],
    [[null],/invalid extension list/i]
  ]){
    stream=encode([{...hello,plugins},result]);
    await assert.rejects(turn(),e=>kind.test(e.message)&&!e.message.includes('never-output'));
  }
});

test('Missing or incomplete Claude startup inventories stop before any reply is shared',async()=>{
  for(const [field,reason] of [['plugins',/extension list/i],['tools',/tools/i],['mcp_servers',/servers/i]]){
    for(const item of [undefined,null,'',{},false]){
      const publicText=[],reported=[];
      stream=encode([{...hello,[field]:item},event('content_block_start',{index:0,content_block:{type:'text'}}),
        event('content_block_delta',{index:0,delta:{type:'text_delta',text:'unexpected'}}),result]);
      await assert.rejects(turn({onModel:x=>reported.push(x),onDelta:x=>publicText.push(x)}),reason);
      assert.deepEqual(publicText,[]);assert.deepEqual(reported,[]);
    }
  }
});
test('A stopped startup can be followed by a clean inventory. Mac requires the same five',async()=>{
  const missing={...hello};delete missing.plugins;
  stream=encode([missing,result]);
  await assert.rejects(turn(),/extension list/i);
  stream=encode([{...hello,plugins:[]},result]);
  if(mac)await assert.rejects(turn(),/startup differed/);
  else assert.equal((await turn()).text,result.result);
  stream=encode([hello,result]);
  assert.equal((await turn()).text,result.result);
});
test('Claude refuses explicitly enabled usage credits at sign-in and while answering',async()=>{
  for(const k of ['usageCreditsEnabled','usage_credits_enabled','extra_usage_enabled','is_using_extra_usage']){
    auth={...account,[k]:true};
    assert.equal((await claudeStatus()).ready,false);
    await assert.rejects(turn(),/usage warning/i);
    auth={...account};
    stream=encode([hello,{type:'rate_limit_event',rate_limit_info:{status:'allowed',[k]:true}},result]);
    await assert.rejects(turn(),/usage warning/i);
  }
});

test('Only a well-formed unknown internal startup can offer a different draft, never an external extension or tool',async()=>{
 const name='cc-plugin-never-output';
 const plugin={name,source:name+'@builtin',path:'builtin'};
 const changes=[{}, {plugins:[{...plugin,path:'never-output'}]}, {plugins:[{...plugin,source:'other'}]},
   {plugins:[plugin,plugin]},{plugins:[{path:'builtin',name:'anything',source:'anything@builtin'}]},
   {tools:['x']},{mcp_servers:['x']},{skills:['x']},{additional_directories:['x']},
   {served_by_anthropic:false},{apiKeySource:'other'},{usageCreditsEnabled:true}];
 for(const [i,change] of changes.entries()){
   const output=[];
   stream=encode([{...hello,plugins:[plugin],...change},{...result,result:'never-output'}]);
   await assert.rejects(turn({onModel:m=>output.push(m),onDelta:m=>output.push(m)}),error=>{
     assert.equal(error.startupIssue,i===0?'unknown-builtin':undefined);
     assert.doesNotMatch(error.message,/never-output/);return true;
   });
   assert.deepEqual(output,[]);
 }
});

test('Startup comparison is local, order independent, one use and discloses counts only',async()=>{
 const {compareStartup}=await import('../server/claudeRoom.js');
 const stop=async(names,room)=>{
   const plugins=names.map(x=>({name:x,source:x+'@builtin',path:'builtin'}));
   stream=encode([{...hello,plugins},result]);
   let error;
   await assert.rejects(turn(),e=>{error=e;return e.startupIssue==='unknown-builtin'});
   const info=compareStartup(error,room);
   assert.equal(compareStartup(error,room),undefined);
   assert.doesNotMatch([error.message,JSON.stringify(error),JSON.stringify(info)].join(' '),/secret-component|digest|fingerprint|hash|name|path/i);
   return info;
 };
 const first=['cc-plugin-privacy','cc-plugin-secret-component'];
 assert.deepEqual(await stop(first,'a'),{extra:1,missing:4,expected:5,prior:'unknown'});
 assert.deepEqual(await stop(first.slice().reverse(),'a'),{extra:1,missing:4,expected:5,prior:'same'});
 assert.deepEqual(await stop(first,'b'),{extra:1,missing:4,expected:5,prior:'unknown'});
 assert.deepEqual(await stop([...first,'cc-plugin-mock'],'a'),{extra:2,missing:4,expected:5,prior:'different'});
 assert.equal(compareStartup({startupIssue:'unknown-builtin',inventory:'forged'},'a'),undefined);
});

test('Local component comparison expires and never labels malformed or external entries',async()=>{
 const {compareStartup}=await import('../server/claudeRoom.js');
 const field={name:'cc-plugin-demo',source:'cc-plugin-demo@builtin',path:'builtin'};
 const stop=async p=>{
   stream=encode([{...hello,plugins:[p]},result]);
   let e;await assert.rejects(turn(),x=>{e=x;return true});
   return compareStartup(e,'time');
 };
 assert.equal(await stop({...field,path:'other'}),undefined);
 assert.equal(await stop({...field,source:'invalid'}),undefined);
 assert.equal((await stop(field)).prior,'unknown');
 const now=Date.now();
 const fake=mock.method(Date,'now',()=>now+3600001);
 try {assert.equal((await stop(field)).prior,'unknown')}finally{fake.mock.restore()}
});

test('Claude must identify an actual assistant reply, even if the startup record named the model',async()=>{
 for(const model of [undefined,null,'','  ']){
  for(const extra of [event('message_start',{message:{model}}),
     {type:'assistant',message:{model,content:[{type:'text',text:'unfinished'}]}}]){
   stream=encode([hello,extra,result]);
   await assert.rejects(turn(),e=>e.modelIssue==='unverified');
  }
 }
});
test('A startup label without any model on the actual reply is insufficient',async()=>{
 for(const model of [null,undefined,'  ']){
  stream=encode([hello,{...result,model}]);
  await assert.rejects(turn(),e=>e.modelIssue==='unverified');
 }
 for(const model of ['abc',{},false,0,'claude model']){
  stream=encode([{...hello,model:undefined},event('message_start',{message:{model}}),result]);
  await assert.rejects(turn(),e=>e.modelIssue==='unverified');
 }
});
test('A final result can confirm a model when no partial messages were sent',async()=>{
 stream=encode([{...hello,model:undefined},result]);
 assert.equal((await turn()).model,hello.model);
});
test('A summary need not repeat an already confirmed assistant identity',async()=>{
 const own={...result};
 delete own.model;
 stream=encode([hello,event('message_start',{message:{model:hello.model}}),
   {type:'assistant',message:{model:hello.model,content:[{type:'text',text:result.result}]}},own]);
 const out=await turn();
 assert.equal(out.model,hello.model);assert.equal(out.text,result.result);
});

// Full request path with the real adapter and the synthetic command stream
// above. No account probe, real command, real model or external connection.
test('Claude startup rejection prevents the next agent, then requires a new review to retry from zero',async()=>{
  process.env.HARNESS_DATA_DIR=join(cwd,'private-test');
  process.env.HARNESS_ENABLE_MODELS='0';
  const {default:express}=await import('express');
  const {once}=await import('node:events');
  const {setTimeout:delay}=await import('node:timers/promises');
  const {mountRoom,stopWorkspaceRuns}=await import('../server/room.js');
  const {db}=await import('../server/db.js');
  const app=express(),received=[];
  app.use(express.json());
  const wrap=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){res.status(e.status||500).json({error:e.message})}};
  const unavailable=()=>assert.fail('The hosted team cannot use a local connection.');
  mountRoom(app,wrap,{
    claude:{ready:(_,signal)=>claudeStatus(signal),run:claudeTurn},
    codex:{ready:async()=>({ready:true,model:'fixture-codex'}),run:async spec=>{
      received.push(JSON.parse(spec.prompt));spec.onModel('fixture-codex');spec.onDelta('Checked');
      return {text:'Checked',model:'fixture-codex'};
    }},
    local:{ready:unavailable,list:unavailable,run:unavailable}
  });
  const server=app.listen(0,'127.0.0.1');
  if(!server.listening)await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/api/room/';
  const api=async(path,payload,status=200)=>{
    const r=await fetch(base+path,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{});
    const value=await r.json();assert.equal(r.status,status,value.error);return value;
  };
  const finish=async id=>{
    for(let i=0;i<160;i++){const row=await api('thread/'+id);if(!row.active)return row;await delay(12)}
    throw Error('Test run did not settle.');
  };
  const start=(plan,expected=200)=>api('start',{token:plan.token,confirm:true,includedUsageOnly:true},expected);
  try{
    if(mac){
      const check=await api('preview',{text:'Check a harmless sample',mode:'pair',dynamic:false,
        assignments:{orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'claude'}});
      inventory=JSON.stringify([...generic.inventory,{id:'never-output@builtin',enabled:true}]);
      const skipped=await start(check),failed=await finish(skipped.id);
      inventory=undefined;
      const end=failed.messages.at(-1);
      assert.equal(end.body,'Claude · Claude startup stopped. Flux could not verify Claude’s built-in features. No task was sent to Claude.');
      assert.equal(end.state,'failed');
      assert.doesNotMatch(JSON.stringify(failed.messages),/never-output|draftAvailable/);
      assert.ok(calls.every(c=>!c.stdin&&c.args[0]!=='-p'));
      assert.equal(received.length,0);
      // One missing built-in at actual startup. Keep a local reason on the
      // system row, never on a reply or in a future handoff.
      const preview=await api('preview',{text:'Check a private fixture',mode:'pair',dynamic:false,
        assignments:{orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'claude'}});
      stream=encode([{...hello,plugins:generic.init.plugins.slice(1)},{...result,result:'UNTRUSTED_REPLY'}]);
      const opened=await start(preview),stopped=await finish(opened.id);
      const saved=stopped.messages.at(-1);
      assert.equal(saved.provider,'system');assert.equal(saved.state,'failed');
      assert.deepEqual(saved.meta.startupChecks,[{check:'features',reason:'missing',count:4}]);
      assert.match(saved.body,/4 of the 5 required features/);
      assert.doesNotMatch(JSON.stringify(stopped.messages),/UNTRUSTED_REPLY|draftAvailable|cc-plugin-|never-output/);
      assert.equal(stopped.messages.filter(m=>m.provider==='claude').every(m=>m.body===''&&m.chunks===0),true);
      const reloaded=await api('thread/'+opened.id);
      assert.deepEqual(reloaded.messages.at(-1).meta,saved.meta);
      assert.equal(received.length,0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM room_verified_results WHERE run=?').get(opened.run).n,0);
    }
    const plan=await api('preview',{text:'Plan a test project',mode:'pair',dynamic:false,
      assignments:{orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'claude'}});
    assert.deepEqual(plan.turns.map(t=>t.provider),['claude','codex']);
    stream=encode([{...hello,plugins:undefined},{...result,result:'UNTRUSTED_REPLY'}]);
    const first=await start(plan);
    const stopped=await finish(first.id);
    assert.match(JSON.stringify(stopped.messages),/Missing extension list/);
    assert.doesNotMatch(JSON.stringify(stopped.messages),/UNTRUSTED_REPLY/);
    assert.equal(received.length,0);
    const retry=await api('retry-preview',{room:first.id,run:first.run});
    assert.doesNotMatch(JSON.stringify(retry),/UNTRUSTED_REPLY/);
    assert.equal(received.length,0);
    await start(plan,409);
    await api('start',{token:retry.token,confirm:true},403);
    await start(retry,409);
    assert.equal(received.length,0);
    stream=encode([hello,result]);
    const approved=await api('retry-preview',{room:first.id,run:first.run});
    const next=await start(approved);
    const done=await finish(next.id);
    assert.equal(done.messages.at(-1).body,'Checked');
    assert.equal(received.length,1);
    assert.deepEqual(received[0].sharedReplies.map(x=>x.text),[result.result]);
    assert.doesNotMatch(JSON.stringify(received),/UNTRUSTED_REPLY/);
  }finally{
    stopWorkspaceRuns();server.closeAllConnections();await new Promise(done=>server.close(done));db.close();
  }
});

test('A one-use private comparison cannot accept a new built-in or reveal a label',async()=>{
 const {privateStartupCheck}=await import('../server/claudeRoom.js');
 const label='cc-plugin-simulated',empty=mkdtempSync(join(cwd,'clean-'));
 const known=['agents-md','telemetry','privacy','plugin-authoring','verbs'].map(s=>'cc-plugin-'+s);
 const list=[...known,label].map(name=>({name,path:'builtin',source:name+'@builtin'}));
 for(const invalid of [known[0],null,42,'cc-plugin-','cc-plugin-aa--b','cc-plugin-../fixture','cc-plugin-ü','cc-plugin-'+'a'.repeat(65)]){
   assert.throws(()=>privateStartupCheck(invalid),/Invalid candidate/);
 }
 const reject=async (startupCheck,fields={})=>{
   stream=encode([{...hello,plugins:list,served_by_anthropic:true,...fields},result]);
   const out=[];
   await assert.rejects(turn({startupCheck,cwd:empty,onDelta:x=>out.push(x),onModel:x=>out.push(x)}),e=>{
     assert.doesNotMatch(e.message+JSON.stringify(e),/simulated|invalid-label|private-path/);return true;
   });
   assert.deepEqual(out,[]);
 };
 for(const [changes,expected] of [
   [{},true],[{plugins:list.slice().reverse()},true],[{plugins:list.concat(list[0])},undefined],
   [{plugins:list.slice(1)},undefined],[{plugins:list.map(p=>({...p,other:'private-path'}))},undefined],
   [{plugins:list.map(p=>({...p,path:'private-path'}))},undefined],[{plugins:list.map(p=>({...p,source:'invalid-label'}))},undefined],
   [{plugins:list.map(p=>({...p,name:'cc-plugin-../invalid-label',source:'cc-plugin-../invalid-label@builtin'}))},undefined],
   [{tools:['x']},undefined],[{mcp_servers:['x']},undefined],[{skills:['x']},undefined],
   [{additional_directories:['x']},undefined],[{apiKeySource:'other'},undefined],[{served_by_anthropic:false},undefined],
   [{served_by_anthropic:undefined},undefined],[{usageCreditsEnabled:true},undefined]]){
   const request=privateStartupCheck(label);
   await reject(request,changes);
   assert.equal(JSON.stringify(request),'{}');
   assert.equal(request.read(),expected);
   await reject(request);assert.equal(request.read(),undefined);
 }
 // The first attempted turn consumes the check even if nobody read it.
 const firstOnly=privateStartupCheck(label);
 await reject(firstOnly,{tools:['blocked']});
 await reject(firstOnly);
 assert.equal(firstOnly.read(),undefined);
 const saved=privateStartupCheck(label);
 await reject(saved);
 const changed='cc-plugin-another-fixture';
 await reject(saved,{plugins:[...list.slice(0,-1),{name:changed,path:'builtin',source:changed+'@builtin'}]});
 assert.equal(saved.read(),true);
 const mismatch=privateStartupCheck('cc-plugin-other');
 await reject(mismatch);assert.equal(mismatch.read(),false);
 const expired=privateStartupCheck(label);await reject(expired);
 const later=Date.now()+61000;
 const fake=mock.method(Date,'now',()=>later);
 try{assert.equal(expired.read(),undefined)}finally{fake.mock.restore()}
 let called=false;await reject({read(){called=true}});assert.equal(called,false);
});

// The only executable evidence in this test is a stream of invented bytes.
// No process or real account check. The inventories come from the signed,
// offline startup comparison, with identities and directories excluded.
test('Scoped chart suppression on the reviewed Mac build',{skip:process.platform!=='darwin'},async t=>{
 const crypto=(await import('node:crypto')).default;
 const {homedir}=await import('node:os');
 const file=join(homedir(),'.local/share/claude/versions/2.1.346'),bin=join(homedir(),'.local/bin/claude');
 const real=fs.realpathSync,stat=fs.statSync,hash=crypto.createHash,reader=fs.createReadStream;
 const stamp={dev:1n,ino:7n,size:319535184n,mtimeNs:2n,ctimeNs:3n,mode:0o100755n,isFile:()=>true};
 let stampChange,readCount=0,valid=true,short=false;
 const records=JSON.parse(fs.readFileSync(new URL('fixtures/chart.json',import.meta.url),'utf8'));
 const patch={enabledPlugins:{'cc-plugin-easel@builtin':false},crossSessionInbound:'refuse',permissions:{deny:['SendMessage','ListAgents']}};
 const changes=[];
 const empty=mkdtempSync(join(cwd,'isolated-'));
 const scopedTurn=(opts={})=>turn({cwd:empty,...opts});
 try {
  let selected=file;
  const later=join(homedir(),'.local/share/claude/versions/2.1.347');
  changes.push(mock.method(fs,'realpathSync',(path,...args)=>{
   if(path!==bin)return real(path,...args);
   if(!selected)throw Error('never-output');
   return selected;
  }));
  changes.push(mock.method(fs,'statSync',(path,...opts)=>path===file||path===later?{...stamp}:stat(path,...opts)));
  changes.push(mock.method(fs,'createReadStream',(path,...opts)=>{
   if(path!==file)return reader(path,...opts);
   return (async function*(){readCount++;yield {fake:true,length:Number(stamp.size)-(short?1:0)};if(stampChange)stamp.ctimeNs++})();
  }));
  changes.push(mock.method(crypto,'createHash',(...args)=>{
   const normal=hash(...args);let fake=false;
   return {update(b){if(b?.fake)fake=true;else normal.update(b);return this},
    digest(format){if(!fake)return normal.digest(format);
     assert.equal(args[0],'sha256');assert.equal(format,'hex');
     return valid?'65f4f3b6c732e4207d2aec33a56242f7d56174de531c76ac7ac5af402dc62136':'0'.repeat(64)}};
  }));
  syncBuiltinESMExports();
  const start=(scenario='full-during')=>{
    const rec=structuredClone(records[scenario]);
    calls=[];inventory=JSON.stringify(rec.inventory);stream=encode([rec.init,result]);onListed=null;onTask=null;
    return rec;
  };
  for(const scenario of ['fresh-during','one-during','full-during'])await t.test('Accept five exact entries · '+scenario,async()=>{
   const rec=start(scenario);
   rec.init.plugins.reverse();rec.init.agents.reverse();rec.init.capabilities.reverse();
   stream=encode([rec.init,result]);
   const r=await scopedTurn();
   assert.deepEqual(r,{model:hello.model,text:result.result});
   assert.equal(calls.length,3);
   assert.deepEqual(calls.map(c=>c.stdin),['','','fixture prompt']);
   const [a,l,p]=calls;
   assert.equal(a.raw.program,bin);
   for(const call of [l,p]){
     assert.equal(call.raw.program,guardProgram);
     assert.deepEqual(call.raw.args,['-p',guardProfile,file,...call.args]);
     assert.equal(call.options.shell,false);assert.equal(call.options.detached,true);
   }
   assert.deepEqual(a.args,['auth','status','--json']);
   assert.deepEqual(l.args,['--safe-mode','--setting-sources','project','--strict-mcp-config','--settings',JSON.stringify(patch),'plugin','list','--json']);
   assert.deepEqual(l.options.env,p.options.env);
   assert.equal(l.filename,file);assert.equal(p.filename,file);assert.equal(l.options.cwd,p.options.cwd);
   assert.equal(p.args[0],'-p');assert.equal(p.args.filter(a=>a==='--settings').length,1);
   assert.deepEqual(JSON.parse(p.args[p.args.indexOf('--settings')+1]),patch);
   for(const a of ['--strict-mcp-config','--disable-slash-commands','--safe-mode','--no-session-persistence'])assert.ok(p.args.includes(a));
   for(const a of ['--fast','--model','--resume','--bare','--fallback-model'])assert.ok(!p.args.includes(a));
   assert.equal(p.args[p.args.indexOf('--tools')+1],'');
   assert.equal(p.options.env.CLAUDE_CODE_DISABLE_FAST_MODE,'1');
   assert.equal(readCount,1);
  });
  for(const capability of ['fresh-during','full-during'])await t.test('Two independently varying inventories · '+capability,async()=>{
   const r=start(capability==='full-during'?'fresh-during':'full-during');
   r.init.capabilities=records[capability].init.capabilities;
   stream=encode([r.init,result]);
   assert.equal((await scopedTurn()).text,result.result);
  });
  await t.test('An installed package is never an accepted active component',async()=>{
   const r=start();
   r.inventory.push({id:'other@vendor',installPath:'/never-output',enabled:true});
   r.inventory.push({id:'other@vendor',installPath:'/never-output-2',enabled:false});
   inventory=JSON.stringify(r.inventory);
   assert.equal((await scopedTurn()).text,result.result);
   r.init.plugins.push({name:'other',source:'other@vendor',path:'/never-output'});
   stream=encode([r.init,result]);
   await assert.rejects(scopedTurn(),e=>/External extension/.test(e.message)&&!/never-output|changed after/.test(e.message));
  });
  const stoppedBefore=async()=>{
    const output=[];
    await assert.rejects(scopedTurn({onModel:m=>output.push(m),onDelta:x=>output.push(x)}),
     e=>/No task was sent|No prompt was sent/.test(e.message)&&!/cc-plugin-|never-output|\//.test(e.message));
    assert.ok(calls.every(c=>!c.stdin&&c.args[0]!=='-p'));
    assert.deepEqual(output,[]);
  };
  const notices={id:'cc-plugin-you-should-know@builtin',version:'1',scope:'user',enabled:false,
    displayName:'Notices',summary:'An optional built-in',category:'notices',defaultEnabled:false};
  const withNotices=(override={},scenario='full-during')=>{
    const r=start(scenario);r.inventory.push({...notices,...override});
    inventory=JSON.stringify(r.inventory);
    return r;
  };
  await t.test('The verified Mac catalog may include dormant notices alongside five active features',async()=>{
    withNotices();
    assert.equal((await scopedTurn()).text,result.result);
    assert.deepEqual(calls.map(c=>c.stdin),['','','fixture prompt']);
    assert.deepEqual(JSON.parse(calls[2].args[calls[2].args.indexOf('--settings')+1]),patch);
  });
  for(const [title,change] of [
    ['on',{enabled:true}],['non-boolean',{enabled:'false'}],['unknown default',{defaultEnabled:undefined}],
    ['default enabled',{defaultEnabled:true}],['wrong category',{category:'interface'}],['different scope',{scope:'project'}],
    ['external path',{installPath:'/never-output'}],['folder',{readFromFolder:false}],['unfamiliar field',{hook:'never-output'}],
    ['another dormant feature',{id:'cc-plugin-never-output@builtin'}],['empty version',{version:''}]
  ])await t.test('Reject catalog notices before any prompt · '+title,async()=>{
    withNotices(change);await stoppedBefore();
  });
  await t.test('Reject duplicate catalog notices before prompt',async()=>{
    const r=withNotices();r.inventory.push(notices);inventory=JSON.stringify(r.inventory);await stoppedBefore();
  });
  await t.test('Do not apply the optional notices exception to another executable',async()=>{
    selected=later;
    try{withNotices({},'fresh-during');await stoppedBefore()}finally{selected=file}
  });
  await t.test('Do not let a dormant catalog entry become an active notices feature',async()=>{
    const r=withNotices();
    r.init.plugins.push({name:'cc-plugin-you-should-know',source:notices.id,path:'builtin'});
    stream=encode([r.init,result]);const output=[];
    await assert.rejects(scopedTurn({onModel:m=>output.push(m),onDelta:x=>output.push(x)}),
      e=>e.startupIssue==='unknown-builtin'&&/5 of 6/.test(e.message)&&!/cc-plugin-|never-output/.test(e.message));
    assert.deepEqual(output,[]);assert.deepEqual(calls.at(-1).killed,['SIGTERM']);
  });
  await t.test('After a Mac update, check first but do not apply reviewed settings to new software',async()=>{
   selected=later;
   try{
    for(const scenario of ['full-before','full-during']){
     start(scenario);await stoppedBefore();
     assert.equal(calls.length,2);assert.equal(calls[1].filename,later);
     assert.deepEqual(calls[1].args,['--safe-mode','--setting-sources','project','--strict-mcp-config','plugin','list','--json']);
    }
    const fresh=start('fresh-during');fresh.init.claude_code_version='2.1.347';stream=encode([fresh.init,result]);
    assert.equal((await scopedTurn()).text,result.result);
    assert.deepEqual(calls.map(c=>c.stdin),['','','fixture prompt']);
    assert.ok(calls.every(c=>!c.args.includes('--settings')));
    assert.equal(calls.at(-1).filename,later);
    assert.ok(calls.every(q=>q.raw.program!==guardProgram));
    assert.equal(readCount,1);
    start('fresh-during');onListed=()=>{selected=file};await stoppedBefore();
   }finally{selected=file}
  });
  const {takeStartupDifferences}=await import('../server/claudeRoom.js');
  const reportFailure=async change=>{
    const r=start(),sentinel='never-output',output=[];
    change(r.init,sentinel);stream=encode([r.init,{...result,result:'UNTRUSTED_REPLY'}]);
    let fault;
    await assert.rejects(scopedTurn({onModel:v=>output.push(v),onDelta:v=>output.push(v)}),e=>{
      fault=e;return /startup differed/.test(e.message);
    });
    assert.equal(calls.length,3);assert.deepEqual(calls.at(-1).killed,['SIGTERM']);assert.deepEqual(output,[]);
    const findings=takeStartupDifferences(fault);
    assert.ok(Object.isFrozen(findings)&&findings.length&&findings.every(v=>Object.isFrozen(v)));
    assert.equal(takeStartupDifferences(fault),undefined);
    assert.equal(takeStartupDifferences({startupChecks:findings}),undefined);
    assert.equal(fault.startupIssue,undefined);
    assert.ok(('Claude · '+fault.message).length<=260);
    assert.doesNotMatch([fault.message,JSON.stringify(fault),JSON.stringify(findings)].join(' '),/UNTRUSTED|never-output|fixture prompt|cc-plugin-|\/Users\/|unexpectedPrivateKey/);
    return findings;
  };
  for(const [key,why,change,n] of [
    ['program','changed',()=>{onTask=()=>stamp.ctimeNs++}],
    ['features','missing',x=>x.plugins.pop(),4],
    ['feature-details','changed',(x,v)=>{x.plugins[0].extra=v}],
    ['version','changed',(x,v)=>{x.claude_code_version=v}],
    ['version','missing',x=>delete x.claude_code_version],
    ['startup-fields','unrecognized',x=>{x.unexpectedPrivateKey=null},1],
    ['inbox','unexpected',x=>{x.messaging_socket_path='/Users/never-output/cc-socks/321.sock'}],
    ['startup-fields','unrecognized',(x,v)=>{x[v]={foo:v};x.unexpectedPrivateKey=[v]},2],
    ['reply-style','changed',(x,v)=>{x.output_style=v}],
    ['provider','missing',x=>delete x.served_by_anthropic],
    ['sign-in','missing',x=>delete x.apiKeySource],
    ['permissions','changed',(x,v)=>{x.permissionMode=v}],
    ['speed','missing',x=>delete x.fast_mode_state],
    ['speed','invalid',x=>{x.fast_mode_state=null}],
    ['speed','changed',x=>{x.fast_mode_state='on'}],
    ['speed','changed',x=>{x.fast_mode_state='cooldown'}],
    ['skills','missing',x=>delete x.skills],
    ['folders','missing',x=>delete x.additional_directories],
    ['commands','missing',x=>delete x.slash_commands],
    ['commands','invalid',x=>{x.slash_commands={}}],
    ['commands','nonempty',(x,v)=>{x.slash_commands=[v]},1],
    ...[['agents','roles'],['capabilities','capabilities']].flatMap(([field,key])=>[
      [key,'missing',x=>delete x[field]],
      [key,'invalid',x=>{x[field]=null}],
      [key,'longer',(x,v)=>x[field].push(v),records['full-during'].init[field].length+1],
      [key,'shorter',x=>{x[field]=[]},0],
      [key,'changed',(x,v)=>{x[field][0]=v},records['full-during'].init[field].length],
      [key,'duplicate',x=>x[field].push(x[field][0]),records['full-during'].init[field].length+1],
      [key,'invalid-entry',(x,v)=>{x[field]=[{hidden:v}]},1],
      [key,'too-many',(x,v)=>{x[field]=Array(513).fill(v)}]
    ])
  ])await t.test('Private refusal category · '+key+' · '+why+(n===undefined?'':' · '+n),async()=>{
    const actual=await reportFailure(change);
    assert.deepEqual(actual,[{check:key,reason:why,...(n===undefined?{}:{count:n})}]);
  });
  await t.test('Separate simultaneous differences without copying untrusted keys or labels',async()=>{
    const all=await reportFailure((x,v)=>{
      x[v]=true;x.fast_mode_state=v;x.agents=[];x.capabilities[0]=v;
    });
    assert.deepEqual(all.map(x=>x.check),['startup-fields','speed','roles','capabilities']);
  });
  for(const stage of ['list','request'])await t.test('Mac isolation cannot start · '+stage,async()=>{
    const output=[];
    start();guardFailure=stage;
    try{
      await assert.rejects(scopedTurn({onDelta:x=>output.push(x),onModel:x=>output.push(x)}),err=>
        /local inbox blocked/.test(err.message)&&!err.message.includes('never-output'));
      assert.deepEqual(output,[]);
      assert.equal(calls.length,stage==='list'?2:3);
      assert.ok(calls.slice(1).every(c=>c.raw.program===guardProgram&&c.stdin===''));
    }finally{guardFailure=undefined}
  });
  for(const mode of ['missing','exit','interrupted'])for(const stage of ['list','request']){
    await t.test('Guarded Mac process · '+stage+' · '+mode,async()=>{
      const output=[],controller=new AbortController();
      start();guardEvent={mode,stage,controller};
      try{
        await assert.rejects(scopedTurn({signal:controller.signal,onDelta:x=>output.push(x),onModel:x=>output.push(x)}),e=>{
          assert.doesNotMatch(e.message,/never-output|UNTRUSTED|fixture prompt/);
          if(mode==='missing')assert.match(e.message,/local inbox blocked/);
          if(mode==='interrupted')assert.equal(e.name,'AbortError');
          return true;
        });
        assert.deepEqual(output,[]);
        assert.equal(calls.length,stage==='list'?2:3);
        assert.deepEqual(calls.map(c=>c.stdin),stage==='list'?['','']:['','','fixture prompt']);
        for(const c of calls.slice(1)){
          assert.equal(c.raw.program,guardProgram);
          assert.deepEqual(c.raw.args.slice(0,3),['-p',guardProfile,file]);
        }
        if(mode!=='exit')assert.deepEqual(calls.at(-1).killed,['SIGTERM']);
      }finally{guardEvent=undefined}
    });
  }
  await t.test('Policy text and program stay separate from the sample and system text',async()=>{
    start();
    const prompt="Fictional input\n-p (allow default) --bare ' $()";
    const system='Fixture --settings "never-output"';
    assert.equal((await scopedTurn({prompt,system})).text,result.result);
    const [auth,list,send]=calls;
    assert.equal(list.stdin,'');assert.equal(auth.stdin,'');assert.equal(send.stdin,prompt);
    assert.deepEqual(send.raw.args.slice(0,4),['-p',guardProfile,file,'-p']);
    assert.equal(send.raw.args.at(-1),system);
    assert.ok(!send.raw.args.includes(prompt));
    assert.equal(send.raw.args.filter(s=>s==='--settings').length,1);
    assert.equal(send.raw.args.filter(s=>s===guardProfile).length,1);
  });
  for(const [i,value] of [
   '/Users/never-output/cc-socks/4141.sock','never-output','','../private','./cc-socks/11.sock',
   'a'.repeat(4096),null,true,false,0,1,[],{},['never-output'],{path:'never-output'}
  ].entries())await t.test('A blocked inbox can never be a trusted field · '+i,async()=>{
    assert.deepEqual(await reportFailure(x=>x.messaging_socket_path=value),[{check:'inbox',reason:'unexpected'}]);
  });
  for(const name of ['Messaging_socket_path','messaging_socket_paths','messaging_socket_path ','messaging_socket_path\u0000',
    'permission_override','api_base_url','system_prompt_mode','__proto__','constructor','messaging_sοcket_path']){
    await t.test('Unknown field refused · '+name.replaceAll('\u0000','NUL'),async()=>{
      const got=await reportFailure(x=>Object.defineProperty(x,name,{value:'never-output',enumerable:true}));
      assert.deepEqual(got,[{check:'startup-fields',reason:'unrecognized',count:1}]);
    });
  }
  await t.test('Reported inbox, another field and altered speed are refused together',async()=>{
    assert.deepEqual(await reportFailure(x=>{
      x.messaging_socket_path='/Users/never-output';x.unexpectedPrivateKey='never-output';x.fast_mode_state='on';
    }),[{check:'inbox',reason:'unexpected'},{check:'startup-fields',reason:'unrecognized',count:1},{check:'speed',reason:'changed'}]);
  });
  await t.test('Duplicate inbox property with an empty last value is still refused',async()=>{
    const x=start();
    stream=JSON.stringify(x.init).slice(0,-1)+',"messaging_socket_path":"never-output","messaging_socket_path":null}\n'+JSON.stringify(result);
    const got=[];let issue;
    await assert.rejects(scopedTurn({onDelta:x=>got.push(x),onModel:x=>got.push(x)}),e=>{issue=e;return !e.message.includes('never-output')});
    assert.deepEqual(takeStartupDifferences(issue),[{check:'inbox',reason:'unexpected'}]);
    assert.deepEqual(got,[]);assert.equal(calls.length,3);
  });
  await t.test('Another Mac version cannot report a peer inbox without a stop',async()=>{
    selected=later;
    try{
      const x=start('fresh-during');x.init.claude_code_version='2.1.347';
      x.init.messaging_socket_path='never-output';stream=encode([x.init,result]);
      await assert.rejects(scopedTurn(),e=>/inbox/.test(e.message)&&!e.message.includes('never-output'));
      assert.ok(calls.every(q=>q.raw.program!==guardProgram&&!q.args.includes('--settings')));
    }finally{selected=file}
  });

  await t.test('A refused start never exposes the next valid reply or changes future choices',async()=>{
    await reportFailure(x=>delete x.apiKeySource);
    start();assert.equal((await scopedTurn()).text,result.result);
  });
  await t.test('Unresolved file and link changes never silently switch versions',async()=>{
   try {
    start();selected=undefined;await stoppedBefore();assert.equal(calls.length,1);
    selected=file;start();onListed=()=>{selected=later};await stoppedBefore();assert.equal(calls.length,2);
    selected=file;start();onTask=()=>{selected=later};await assert.rejects(scopedTurn(),/startup differed/);
   }finally{selected=file}
  });
  const entry=(r)=>r.find(i=>i.id==='cc-plugin-easel@builtin');
  for(const [name,change] of [
   ['malformed JSON',()=>'{'],['empty list',()=>[]],['not a list',()=>({})],
   ['unknown built-in',a=>[...a,{id:'never-output@builtin',enabled:true}]],
   ['missing known entry',a=>a.filter(x=>x.id!==a[0].id)],['duplicate',a=>[...a,a[0]]],
   ['enabled chart',a=>{entry(a).enabled=true}],['missing enabled',a=>{delete entry(a).enabled}],
   ['different category',a=>{entry(a).category='skills-and-agents'}],['missing category',a=>{delete entry(a).category}],
   ['chart path',a=>{entry(a).installPath='/never-output'}],['redirected',a=>{a[0].readFromFolder=true}],
   ['disabled builtin',a=>{a[0].enabled=false}],['malformed external',a=>[...a,{id:'never-output@vendor'}]],
   ['bad external id',a=>[...a,{id:'@other',enabled:false,installPath:'/never-output'}]],
   ['unclear enabled state',a=>[...a,{id:'other@vendor',enabled:'yes',installPath:'/never-output'}]],
   ['invalid row',a=>[...a,null]]
  ])await t.test('Before prompt · '+name,async()=>{
    const r=start();const b=change(r.inventory)??r.inventory;
    inventory=typeof b==='string'?b:JSON.stringify(b);
    await stoppedBefore();
  });
  for(const [name,change] of [
    ['chart still active',i=>{i.plugins=records['full-before'].init.plugins}],
    ['new builtin',i=>{i.plugins.push({name:'cc-plugin-never-output',source:'cc-plugin-never-output@builtin',path:'builtin'})}],
    ['missing builtin',i=>{i.plugins.pop()}],['duplicate',i=>{i.plugins[1]=i.plugins[0]}],
    ['extra descriptor key',i=>{i.plugins[0].other='never-output'}],['forged source',i=>{i.plugins[0].source='never-output'}],
    ['wrong version',i=>{i.claude_code_version='2.1.347'}],['fast mode',i=>{i.fast_mode_state='on'}],
    ['unknown field',i=>{i.extra_field='never-output'}],
    ['hooks',i=>{i.hooks=['never-output']}],['plugin errors',i=>{i.plugin_errors=['never-output']}],
    ['memory paths',i=>{i.memory_paths=['never-output']}],['output style',i=>{i.output_style='never-output'}],
    ['no output style',i=>{delete i.output_style}],
    ['wrong permission',i=>{i.permissionMode='other'}],['provider missing',i=>{delete i.served_by_anthropic}],
    ['wrong provider',i=>{i.served_by_anthropic=false}],['no key field',i=>{delete i.apiKeySource}],
    ['unexpected source',i=>{i.apiKeySource='never-output'}],['paid flag',i=>{i.usageCreditsEnabled=true}],
    ...['tools','mcp_servers','skills','additional_directories','slash_commands','agents','capabilities'].flatMap(k=>[
     ['missing '+k,i=>{delete i[k]}],['unexpected '+k,i=>{i[k].push('never-output')}],['wrong type '+k,i=>{i[k]={}}]])
  ])await t.test('Actual startup · '+name,async()=>{
    const r=start();change(r.init);stream=encode([r.init,result]);const output=[];
    await assert.rejects(scopedTurn({onModel:m=>output.push(m),onDelta:x=>output.push(x)}),
      e=>!/never-output|cc-plugin-|fixture prompt/.test(e.message)&&
        (name!=='chart still active'||/startup list changed after the first check/i.test(e.message)));
    assert.deepEqual(output,[]);assert.equal(calls.length,3);
    assert.deepEqual(calls.at(-1).killed,['SIGTERM']);
  });
  await t.test('A late switch after a successful precheck stops before handing over an answer',async()=>{
    start();stream=encode([records['full-before'].init,result]);
    await assert.rejects(scopedTurn(),e=>e.startupIssue==='unknown-builtin'&&/5 of 6/.test(e.message));
    assert.equal(calls.length,3);
  });
  await t.test('No execution after the checked file changes before spawning',async()=>{
   start();onListed=()=>stamp.ctimeNs++;await stoppedBefore();
  });
  await t.test('A replaced executable during the stream blocks handoff',async()=>{
   start();onTask=()=>stamp.ctimeNs++;await assert.rejects(scopedTurn(),/startup differed/);
  });
  await t.test('Unexpected file size or unsafe write permissions at the reviewed location stop early',async()=>{
   start();stamp.size++;try{await stoppedBefore()}finally{stamp.size--}
   start();stamp.mode=0o100777n;try{await stoppedBefore()}finally{stamp.mode=0o100755n}
  });
  await t.test('Invalid digest, truncated executable and changed file stop before sending',async()=>{
   for(const k of ['hash','short','changed']){
    valid=k!=='hash';short=k==='short';stampChange=k==='changed';
    start();stamp.ctimeNs++;await stoppedBefore();assert.equal(calls.length,1);
   }
  });
 }finally{
  for(const m of changes.reverse())m.mock.restore();syncBuiltinESMExports();
  inventory=undefined;onListed=null;onTask=null;
 }
});
