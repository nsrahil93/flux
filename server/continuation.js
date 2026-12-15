// A continuation is a new preview. Only persisted, finished public replies
// enter it. IDs, not copies of earlier files or partial replies, link attempts.
import {manualDefaults as defaults} from './roster.js';
import {sameOrLower} from './pace.js';
import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const deny=(message='This round changed. Open the latest conversation and review it again.')=>{
  throw Object.assign(new Error(message),{status:409});
};
const providers=['codex','claude','local'];
const policy=p=>hash([p.internet,p.autonomy,p.dynamicScope,p.localEnabled,p.localModel,
  !!p.dynamic,...['orchestrator','builder','auditor','specialist'].map(role=>p.assignments?.[role]??defaults[role])]);
const inputs=(project,text,meta,history)=>hash([project,text,meta.turns,meta.mode,meta.dynamic,
  meta.dynamicScope,meta.assignment,meta.review,meta.autonomy,meta.internet,history]);
const lineHash=line=>hash([line.id,line.run,line.provider,line.role,line.model,line.body,line.state,line.meta.stage]);
const allSlots=turns=>turns.map((_,i)=>i);
const isFast=turn=>turn?.provider==='codex'&&turn.pace?.speed==='fast';
const atStandard=turn=>isFast(turn)?{...turn,pace:{...turn.pace,speed:'standard'}}:turn;

export function checkpoint(plan,run,prefs) {
  if(plan.nextCheckpoint)return plan.nextCheckpoint;
  return {version:1,root:run,...(plan.historyAnchor?{historyAnchor:plan.historyAnchor}:{}),policy:policy(prefs),context:inputs(plan.project,plan.text,plan,plan.history),
    slots:allSlots(plan.turns),refs:[]};
}

// A task always starts in its own thread with no borrowed history.
// Reuse the original checkpoint format when replaying a completed check.
export function sameAssignment(project,text,meta){
  return meta?.history===0&&!!meta.assignment&&meta.checkpoint?.version===1&&
    inputs(project,text,meta,[])===meta.checkpoint.context;
}

export function reconstruct({thread,run,lookup,prefs,savedContext,privateContent,retry=false}){
  if(!thread || thread.active || !run || thread.messages.at(-1)?.run!==run)deny();
  const rows=thread.messages.filter(l=>l.run===run),first=rows[0];
  // A single alternate draft ends this recovery path, even on failure.
  if(first?.meta?.draftOnly)deny('The one-time draft ended. Start a new request.');
  const point=first?.meta?.checkpoint;
  if(first?.provider!=='you'||point?.version!==1||!Array.isArray(point.slots)||!Array.isArray(point.refs))
    deny('This round has no saved handoff. Start a new request.');
  const record=lookup(run);
  if(!record || !['stopped','failed','interrupted'].includes(record.status) ||
      record.room!==thread.id || record.roster!==JSON.stringify(first.meta.turns))
    deny('Only an interrupted round can be continued.');
  if(point.policy!==policy(prefs))
    deny('Your team or privacy settings changed. Start a new request with your current settings.');
  const index=thread.messages.findIndex(l=>l.run===point.root);
  if(index<0)deny();
  const root=thread.messages[index],meta=root.meta,turns=meta.turns;
  if(root.provider!=='you'||root.state!=='done'||meta.checkpoint?.root!==point.root||
    meta.checkpoint.context!==point.context||meta.checkpoint.policy!==point.policy||
    !Array.isArray(turns)||turns.length>4||turns.length<(retry?1:2)||first.body!==root.body)deny();
  // Rebuild the exact approved history preceding the original request. Never
  // use recent messages, retry attempts or an unfinished turn in its place.
  // A new attempt has its own controls and checkpoint. Reuse only history
  // from before the original request, even after more than one interruption.
  const anchor=point.historyAnchor??point.root;
  const stop=thread.messages.findIndex(l=>l.run===anchor);
  if(stop<0||stop>index||thread.messages[stop].provider!=='you'||thread.messages[stop].body!==root.body)deny();
  const history=savedContext({messages:thread.messages.slice(0,stop)},meta.history>0);
  if(history.length!==meta.history||point.context!==inputs(thread.project,root.body,meta,history)||
     history.some(m=>privateContent(m.text))||privateContent(root.body))deny();
  const slots=point.slots;
  // Older checkpoints always kept the original roster. A newer continuation
  // can lower a level and reset Fast, without changing providers or roles.
  const lowered=point.standardSlots??[];
  if(!Array.isArray(lowered)||new Set(lowered).size!==lowered.length||
      lowered.some(i=>!slots.includes(i)||!isFast(turns[i]))||
      (point.root===run&&lowered.length))deny();
  const reduced=point.reduced??{};
  if(typeof reduced!=='object'||Array.isArray(reduced)||Object.entries(reduced).some(([key,value])=>{
    const i=Number(key);
    return point.root===run||String(i)!==key||!slots.includes(i)||!sameOrLower(turns[i]).slice(1).includes(value);
  }))deny();
  const original=i=>{
    const turn=lowered.includes(i)?atStandard(turns[i]):turns[i];
    return Object.hasOwn(reduced,i)?{...turn,pace:{...turn.pace,level:reduced[i]}}:turn;
  };
  if(JSON.stringify(slots.map(original))!==record.roster ||
     JSON.stringify([...slots,...point.refs.map(r=>r.slot)].sort())!==JSON.stringify(allSlots(turns)))deny();
  const filled=[];
  function use(line,slot,digest){
    const turn=turns[slot];
    if(!line||!turn||!providers.includes(line.provider)||line.state!=='done'||!line.body?.trim()||
       line.provider!==turn.provider||line.role!==turn.role||line.meta.stage!==turn.stage||
       (line.provider==='local'&&line.model!==turn.model)||privateContent(line.body)||
       (digest && lineHash(line)!==digest))deny();
    filled.push({line,slot});
  }
  for(const ref of point.refs){
    const old=thread.messages.find(l=>l.id===ref.id);
    if(!old||old.id>=first.id||!ref.digest)deny();
    use(old,ref.slot,ref.digest);
  }
  const agents=rows.filter(l=>providers.includes(l.provider));
  if(agents.length>slots.length)deny();
  agents.forEach((line,i)=>{
    if(line.state==='done')use(line,slots[i]);
    else if(!['stopped','failed','interrupted'].includes(line.state))deny();
  });
  if(retry){
    // Failed and partial text is never forwarded. A retry can only replay
    // the exact uncompleted roster, with fresh controls and explicit consent.
    if(filled.length||point.refs.length||slots.length!==turns.length||!agents.length)
      deny('A teammate already replied or the run changed. Review the latest conversation.');
    return {meta,text:root.body,history,historyAnchor:anchor,
      turns:turns.map(({pace,...rest})=>rest),retry:{from:run}};
  }
  if(!filled.length||filled.length>=turns.length)
    deny('No unfinished handoff with a completed reply was found. Start a new request.');
  filled.sort((a,b)=>a.slot-b.slot);
  const missing=allSlots(turns).filter(i=>!filled.some(f=>f.slot===i));
  if(filled.some(f=>turns[f.slot].stage>turns[missing[0]].stage))deny();
  const refs=filled.map(({line,slot})=>({slot,id:line.id,digest:lineHash(line)}));
  const carried=filled.map(({line})=>({role:line.role,author:line.provider,text:line.body}));
  const resume={from:run,completed:refs.length,total:turns.length,
    stages:refs.map(r=>turns[r.slot].stage),slots:missing};
  // A partial run is a new approval. Speed never carries over. Keep the
  // exact model and reasoning. Only a newly selected Fast slot may retain it.
  const remaining=missing.map(original);
  const priorFast=allSlots(remaining).filter(i=>isFast(remaining[i]));
  return {meta,text:root.body,history,turns:remaining.map(atStandard),carried,resume,priorFast,
    nextCheckpoint:{...point,slots:missing,refs,standardSlots:missing.filter(i=>isFast(turns[i])),
      reduced:Object.fromEntries(missing.filter(i=>Object.hasOwn(reduced,i)).map(i=>[i,reduced[i]]))}};
}

// At a parallel step each peer gets exactly the same earlier public work.
// Keep a completed peer for the next stage without disclosing it to a sibling.
export function priorReplies(plan,finished,stage){
  if(!plan.resume)return finished;
  const carried=plan.carried.map((value,i)=>({value,slot:plan.nextCheckpoint.refs[i].slot,
    stage:plan.resume.stages[i]}));
  const newlyFinished=finished.map((value,i)=>({value,slot:plan.resume.slots[i],stage:plan.turns[i].stage}));
  return [...carried,...newlyFinished].filter(item=>item.stage<stage)
    .sort((a,b)=>a.slot-b.slot).map(item=>item.value);
}
