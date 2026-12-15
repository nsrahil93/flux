// Public app-server messages only. Never emit auth payloads, reasoning or tools.
import {spawn} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {providerCommand} from './providerPaths.js';
import readline from 'node:readline';
import {isDeepStrictEqual} from 'node:util';
const home=homedir();
const fluxVersion=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
const restricted=['apps','plugins','hooks','memories','multi_agent','shell_tool','image_generation','shell_snapshot'];
const conflictMessage='Codex sent conflicting confirmations. Flux discarded this reply. Nothing was passed to the next agent.';
const personalPlans=new Set(['go','plus','pro','prolite','promax']);
const noGo=msg=>{throw new Error(msg)};
const modelError=(message,modelIssue='changed')=>Object.assign(new Error(message),{modelIssue});
const validIdentity=id=>typeof id==='string'&&id.length<=160&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(id);
const config=()=>{
  let opts=['service_tier="default"','project_doc_max_bytes=0','web_search="disabled"','notify=[]','history.persistence="none"','analytics.enabled=false','model_provider="openai"','model_auto_compact_token_limit=120000'];
  // Disable configured tool servers for this process without loading credentials into the environment.
  const filename=path.join(home,'.codex/config.toml');
  if(existsSync(filename)){
    const text=readFileSync(filename,'utf8');
    for(const [,id] of text.matchAll(/^\s*\[mcp_servers\.[\"']?([a-zA-Z0-9_-]+)[\"']?\s*\]/gm))opts.push('mcp_servers.'+id+'.enabled=false');
  }
  return ['app-server','--listen','stdio://',...opts.flatMap(x=>['-c',x]),...restricted.flatMap(x=>['--disable',x])];
};
// Account updates have no thread ID. A rolling update can omit unchanged
// windows. Stop on an explicit warning at any point, even before turn/start.
// Absence of a warning is never a guarantee about final usage or billing.
const paidSignal=v=>v?.isUsingOverage===true||v?.usingCredits===true||v?.isUsingExtraUsage===true;
// Only the initial read must have a complete usage window. Later updates may
// be sparse. Expose a rounded percentage, never balance, account ID or resets.
function allowanceOf(limits){
  const l=limits?.rateLimits,windows=[l?.primary,l?.secondary].filter(w=>w!=null);
  if(!windows.length||windows.some(w=>!Number.isFinite(w.usedPercent)||w.usedPercent<0||w.usedPercent>100))return null;
  const available=l.credits?.hasCredits;
  return {highestUsed:Math.ceil(Math.max(...windows.map(w=>w.usedPercent))),
    creditsAvailable:typeof available==='boolean'?available:null};
}
// These reserves are Flux policy, not a promise from the provider. The
// tightest observed window wins. Unknown credit status never unlocks Fast.
const reserve=credits=>credits===false?95:80;
const budgetMessage='Flux paused Codex to protect included usage. Wait for a reset, try the offline sample or choose Local only.';
function usageStop(report={},creditStatus=null){
  const {rateLimits:l,ordinaryUsageAllowed}=report;
  return ordinaryUsageAllowed===false || paidSignal(report) || paidSignal(l) || !!l?.rateLimitReachedType || !!l?.spendControlReached ||
    [l?.primary,l?.secondary].some(w=>w?.usedPercent!=null&&
      (!Number.isFinite(w.usedPercent)||w.usedPercent<0||Math.ceil(w.usedPercent)>=reserve(creditStatus)));
}
// Use a provider's explicit yes/no report only. No balances leave this
// adapter. Omitted updates are not evidence that an account changed.
const creditChange='Codex credit availability changed. Check your included usage and review the team again.';
const usageUnknown='Codex could not verify enough included usage. Try the offline sample or Local only.';
export function codexUsagePause(message){
  return typeof message==='string'&&(message===usageUnknown||message===creditChange||message.endsWith(budgetMessage));
}
function open(cwd,signal,reviewedCredits) {
  const {binary,env}=providerCommand('codex');
  if(!binary) noGo('Install the native Codex CLI for this account and reopen Flux.');
  const child=spawn(binary,config(),{cwd,stdio:['pipe','pipe','ignore'],env,shell:false,windowsHide:true});
  const waiting=new Map();
  let confirmation;
  let seq=0, closed=false, terminalError;
  const client={event:()=>{},err:()=>{},credits:reviewedCredits};
  const send=msg=>{if(!closed&&child.stdin.writable)child.stdin.write(JSON.stringify(msg)+'\n')};
  const finish=reason=>{
    if(closed)return; closed=true;terminalError=reason;clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
    for(const task of waiting.values())task.reject(reason);
    waiting.clear();
    child.stdin.end();
    if(child.exitCode===null)child.kill('SIGTERM');
    const kill=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},1800);
    kill.unref();
    if(reason)client.err(reason);
  };
  // The server may announce a switch together with the thread/start result,
  // before the turn event handler exists. Keep early thread IDs until we know
  // our own. A missing ID cannot establish that this was a different thread.
  let boundThread,issue;
  const early=new Set();
  function rerouted(id){
    const known=validIdentity(id);
    if(known&&boundThread&&id!==boundThread)return;
    if(known&&!boundThread&&early.size<16){early.add(id);return}
    issue=known&&boundThread?
      modelError('The Codex model changed during this reply. Handoff stopped. Review the team again.'):
      modelError('Codex reported a model switch without a confirmed conversation. Handoff stopped. Review the team again.','unverified');
    finish(issue);
  }
  client.verify=()=>{if(issue)throw issue};
  client.bindThread=id=>{
    boundThread=id;
    if(early.has(id))rerouted(id);
    early.clear();client.verify();
  };
  const cancel=()=>finish(new Error('Stopped before the next handoff.'));
  const timer=setTimeout(()=>finish(new Error('Codex timed out. No automatic retry.')),120000);
  client.close=()=>finish(null);
  client.notify=(method,params)=>send({method,params});
  client.call=(method,params,confirm)=>new Promise((resolve,reject)=>{
    if(closed)return reject(terminalError||new Error('Codex stopped.'));
    const id=++seq;
    const timeout=setTimeout(()=>finish(new Error(method==='turn/start'?
      'Codex did not confirm this request in time. No reply was passed on. Review the team before trying again.':
      'Codex did not finish setup in time. No task was sent. Review the connection and try again.')),14000);
    // Observe the confirmation in wire order, before the next notification
    // in the same read. Waiting for a Promise callback would run it later.
    waiting.set(id,{resolve:r=>{
      clearTimeout(timeout);
      try{confirm?.(r);resolve(r)}catch(e){reject(e)}
    },reject:e=>{clearTimeout(timeout);reject(e||new Error('Closed'))},method});
    send({id,method,params});
  });
  const failed=()=>finish(new Error('Codex closed without completing the request.'));
  child.on('error',failed);child.on('close',failed);child.stdin.on('error',failed);
  const stream=readline.createInterface({input:child.stdout});
  stream.on('line',line=>{
    if(closed)return; let m;
    try {m=JSON.parse(line)}catch{return}
    if(m.method && m.id!=null){
      send({id:m.id,error:{code:-32601,message:'This conversation cannot invoke tools.'}});return;
    }
    if(m.method==='model/rerouted'){rerouted(m.params?.threadId);return}
    if(m.method==='account/rateLimits/updated'&&client.credits!==undefined){
      const current=m.params?.rateLimits?.credits?.hasCredits;
      if(typeof current==='boolean'&&current!==client.credits){
        finish(new Error(creditChange));return;
      }
    }
    if(m.method==='account/rateLimits/updated'&&usageStop(m.params||{},client.credits)){
      finish(new Error(budgetMessage));
      return;
    }
    if(m.method){client.event(m.method,m.params||{});return;}
    // This client starts at most one turn. Its RPC confirmation is a
    // single response, unlike the events that continue to arrive later.
    // Repeated delivery is harmless only if the confirmed result agrees.
    if(confirmation&&m.id===confirmation.id){
      let same=false;
      try{same=!Object.hasOwn(m,'error')&&isDeepStrictEqual(m.result,confirmation.result)}catch{}
      if(!same)finish(Object.assign(new Error(conflictMessage),{confirmationConflict:true}));
      return;
    }
    const task=waiting.get(m.id);if(!task)return;
    waiting.delete(m.id);
    // A failed or malformed response cannot also confirm the request.
    if(Object.hasOwn(m,'error')){
      const message=task.method==='turn/start'?
        'Codex declined this request. No reply was passed on. Review the team before trying again.':
        'Codex refused setup. No task was sent. Check your connection before trying again.';
      task.reject(Object.assign(new Error(message),{code:m.error?.code}));
    }else{
      if(task.method==='turn/start')confirmation={id:m.id,result:m.result};
      task.resolve(m.result);
    }
  });
  if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
  return client;
}
async function init(client) {
  await client.call('initialize',{clientInfo:{name:'flux_workspace',title:'Flux',version:fluxVersion},capabilities:{experimentalApi:true}});
  client.notify('initialized',{});
  const {config}=await client.call('config/read',{includeLayers:false});
  if(config.service_tier!=='default')noGo('Codex could not confirm the default service tier.');
  const {account}=await client.call('account/read',{refreshToken:false});
  if(account?.type!=='chatgpt'||!personalPlans.has(account.planType))noGo('Codex requires a personal ChatGPT subscription.');
  const limits=await client.call('account/rateLimits/read',{excludeResetCreditDetails:true});
  const allowance=allowanceOf(limits);
  if(limits?.ordinaryUsageAllowed!==true||!allowance)
    noGo(usageUnknown);
  if(usageStop(limits,allowance.creditsAvailable))
    noGo(allowance.highestUsed>=reserve(allowance.creditsAvailable)?
      'Codex reported '+allowance.highestUsed+'% used. '+budgetMessage:budgetMessage);
  client.credits=allowance.creditsAvailable;
  return allowance;
}
// The process baseline stays Standard. Only this disposable thread and its
// single approved turn can request another tier. No persistent settings edit.
async function start(c,cwd,system,serviceTier='default'){
  const t=await c.call('thread/start',{cwd,modelProvider:'openai',allowProviderModelFallback:false,serviceTier,approvalPolicy:'never',sandbox:'read-only',ephemeral:true,
    developerInstructions:system,config:{instructions:'Use only the shared conversation. No tools, no external actions.',project_doc_max_bytes:0,web_search:'disabled',service_tier:serviceTier,features:Object.fromEntries(restricted.map(f=>[f,false]))}});
  if(!validIdentity(t?.thread?.id)||!validIdentity(t?.model))
    throw modelError('Codex could not confirm the model and conversation. No prompt was sent. Preview the team again.','unverified');
  c.bindThread(t.thread.id);
  if(serviceTier==='priority'&&t.serviceTier!==serviceTier)
    noGo('Codex could not confirm Fast speed. No prompt was sent. Preview the team again.');
  if(t.modelProvider!=='openai'||(t.serviceTier!=null&&t.serviceTier!==serviceTier)||t.sandbox?.type!=='readOnly'||t.sandbox.networkAccess||t.approvalPolicy!=='never'||t.instructionSources?.some(x=>typeof x!=='string'||path.relative(path.join(home,'.codex/AGENTS.md'),x)!==''))
    noGo('Could not verify isolated Codex settings. No request sent. '+[t.modelProvider,t.serviceTier||'unset',t.sandbox?.type,t.approvalPolicy,t.instructionSources?.length].join(' / '));
  return t;
}
// A model name is not a capability. Bind each override to the current
// thread's exact model and read its supported levels again before sending.
const levels=['none','minimal','low','medium','high','xhigh','max'];
// Current Codex uses serviceTiers[].id. The older model/list response
// used additionalSpeedTiers. Never infer Fast from a name, plan, or default.
function capabilities(row){
  const efforts=Array.isArray(row?.supportedReasoningEfforts)?
    levels.filter(level=>row.supportedReasoningEfforts.some(opt=>opt?.reasoningEffort===level)):[];
  const fast=row&&Object.hasOwn(row,'serviceTiers')?
    Array.isArray(row.serviceTiers)&&row.serviceTiers.some(tier=>tier?.id==='priority'):
    Array.isArray(row?.additionalSpeedTiers)&&row.additionalSpeedTiers.includes('fast');
  return {efforts,speeds:fast?['standard','fast']:['standard']};
}
async function supportedControls(client,model){
  if(typeof model!=='string'||!model.trim())return capabilities();
  const seen=new Set();
  let cursor=null,match;
  for(let i=0;i<4;i++){
    let page;
    try{
      page=await client.call('model/list',{modelProvider:'openai',cursor,limit:100,includeHidden:false});
    }catch(e){
      // Older clients without model/list can still use their default.
      if(e.code===-32601)return capabilities();
      throw e;
    }
    if(!Array.isArray(page?.data))return capabilities();
    for(const row of page.data){
      if(row?.model!==model)continue;
      if(match||row.hidden)return capabilities();
      match=row;
    }
    cursor=page.nextCursor;
    if(cursor==null)return capabilities(match);
    if(typeof cursor!=='string'||!cursor||seen.has(cursor))return capabilities();
    seen.add(cursor);
  }
  return capabilities();
}
export async function codexStatus(cwd,signal){
  let c;
  try{
    c=open(cwd,signal);const allowance=await init(c);
    const t=await start(c,cwd,'Check availability only. Do not perform work.');
    const controls=await supportedControls(c,t.model);
    c.verify();
    if(allowance.creditsAvailable!==false)controls.speeds=['standard'];
    return {ready:true,allowance,detail:'ChatGPT · included usage',model:t.model,tier:'default',...controls};
  }catch(e){return {ready:false,detail:e.message,...(e.modelIssue?{modelUnavailable:true}:{}),...(e.message?.endsWith(budgetMessage)?{usagePaused:true}:{})}}
  finally{c?.close()}
}
export async function codexTurn({prompt,system,cwd,signal,effort,expectedModel,reviewedCredits,speed='standard',fast=false,onDelta=()=>{},onModel=()=>{}}){
  if(fast!==false||!['standard','fast'].includes(speed))
    noGo('Choose a valid Codex speed in the preview.');
  const serviceTier=speed==='fast'?'priority':'default';
  if(speed==='fast'&&(typeof expectedModel!=='string'||!expectedModel.trim()))
    noGo('Review the Codex model before using Fast speed.');
  if(effort!==undefined&&(!levels.includes(effort)||!expectedModel))
    noGo('Review the Codex model and intelligence level again.');
  const c=open(cwd,signal,reviewedCredits);
  let settle,flushFinal;
  try{
    const current=await init(c);
    if(reviewedCredits!==undefined&&current.creditsAvailable!==reviewedCredits)noGo(creditChange);
    if(speed==='fast'&&current.creditsAvailable!==false)
      noGo('Codex Fast requires a confirmed no-credit report. Review the team at Standard speed.');
    // Validate Fast eligibility before opening a priority thread. The thread
    // must then confirm this exact model and tier before it receives input.
    const approved=speed==='fast'?await supportedControls(c,expectedModel):null;
    if(approved&&!approved.speeds.includes(speed))
      noGo('Fast speed is unavailable for this Codex model. Preview the team again.');
    const t=await start(c,cwd,system,serviceTier);
    if(expectedModel!==undefined&&t.model!==expectedModel)
      throw modelError('The Codex model changed. Review the team again.');
    if(effort!==undefined&&!(approved??await supportedControls(c,t.model)).efforts.includes(effort))
      noGo('That Codex intelligence level is unavailable. Review the team again.');
    c.verify();
    onModel(t.model);
    const id=t.thread.id;
    const result=await new Promise((resolve,reject)=>{
      // Stream only explicitly public answer items. Legacy items have no
      // phase until completion. Deltas never become a handoff on their own.
      const done=new Set();
      let live=null,answer='',shown='',terminal=false,stopped=false;
      const stop=message=>{stopped=true;reject(new Error(message));c.close()};
      // The stream and the reply to turn/start can arrive on different
      // reads. Neither alone is permission to hand off or use an answer.
      let turnId=null,accepted=false,completed=false;
      const uncertain='Codex could not confirm which request this reply belongs to. Nothing was handed off. Review the team before trying again.';
      const sameTurn=value=>{
        if(!validIdentity(value)||(turnId!==null&&value!==turnId)){
          stop(uncertain);return false;
        }
        turnId=value;
        return true;
      };
      const finishIfReady=()=>{
        if(stopped||!accepted||!completed||settle)return;
        // This short window only catches extra notices on the next read.
        // It never substitutes for a positive, matching acknowledgement.
        settle=setTimeout(()=>resolve({text:answer,model:t.model,tier:t.serviceTier}),150);
      };
      // Completed text is held if streaming has not started. Public deltas
      // can already be visible during the 150 ms confirmation window.
      // The room clears them on failure and preserves an intentional Stop.
      let emitted=0;
      const flush=()=>{
        if(!stopped&&accepted&&shown.length>emitted){
          const pending=shown.slice(emitted);
          emitted=shown.length;
          onDelta(pending);
        }
      };
      flushFinal=flush;
      const show=(text,streaming=false)=>{
        if(text.length>32000)return stop('Codex response exceeded the limit.');
        if(text.length>shown.length&&text.startsWith(shown)){
          shown=text;
          if(streaming)flush();
        }
      };
      const complete=item=>{
        if(item?.type!=='agentMessage'||!item.id||done.has(item.id))return;
        done.add(item.id);
        if(live===item.id)live=null;
        if(item.phase!=null&&!['final_answer','partial_answer'].includes(item.phase))return;
        const value=typeof item.text==='string'?item.text.trim():'';
        if(!value)return;
        // A final item may either continue the partial sections or repeat
        // them in full. Ignore duplicate item IDs from turn/completed.
        if(value.startsWith(answer))answer=value;
        else if(!answer.endsWith('\n\n'+value))answer+='\n\n'+value;
        terminal=item.phase!=='partial_answer';
        show(answer,emitted>0);
      };
      c.err=reject;
      c.event=(type,p)=>{
        if(stopped)return;
        if(type==='error'&&(!validIdentity(p.threadId)||p.threadId===id))
          return stop('Codex could not finish the turn. No follow-up started.');
        if(p.threadId!==id)return;
        if(type==='turn/started'||type==='turn/completed'){
          if(!sameTurn(p.turn?.id))return;
          if(completed)return stop(uncertain);
          if(type==='turn/started')return;
        }
        if(type==='item/started'||type==='item/completed'||type==='item/agentMessage/delta'){
          // An item belongs to this one freshly opened thread. If it also
          // carries a turn identifier it must agree with both end points.
          if(Object.hasOwn(p,'turnId')&&!sameTurn(p.turnId))return;
        }
        if(completed)return;
        if(type==='item/started'&&p.item?.type==='agentMessage'&&p.item.id){
          if(p.item.phase==='commentary')done.add(p.item.id);
          // Wait for completion on subsequent sections to detect replays.
          if(!answer&&!done.has(p.item.id)&&['partial_answer','final_answer'].includes(p.item.phase))live=p.item.id;
        } else if(type==='item/agentMessage/delta'&&live&&p.itemId===live&&typeof p.delta==='string'){
          show(shown+p.delta,true);
        } else if(type==='item/completed'){
          complete(p.item);
        } else if(type==='turn/completed'){
          if(p.turn?.status!=='completed'||p.turn.error)return stop('Codex did not complete this turn.');
          if(Array.isArray(p.turn.items))p.turn.items.forEach(complete);
          if(!terminal||!answer)return stop('Codex did not complete this turn.');
          completed=true;finishIfReady();
        }
      };
      c.call('turn/start',{threadId:id,cwd,approvalPolicy:'never',serviceTier,
        ...(effort===undefined?{}:{effort}),input:[{type:'text',text:prompt,text_elements:[]}]},reply=>{
          if(stopped)return;
          const turn=reply?.turn;
          if(!turn||turn.error||!['inProgress','completed'].includes(turn.status)||
              (Object.hasOwn(reply,'threadId')&&reply.threadId!==id))return stop(uncertain);
          if(!sameTurn(turn.id))return;
          accepted=true;
          if(!completed&&!terminal)flush();
          finishIfReady();
        }).catch(reject);
    });
    c.verify();
    flushFinal();
    return result;
  }finally{clearTimeout(settle);c.close()}
}
