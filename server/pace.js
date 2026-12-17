// Speed and reasoning are separate axes. A speed choice can never supply an
// effort, and an effort choice can never authorize priority processing.
const levels=['none','minimal','low','medium','high','xhigh','max','off','on'];
const refuse=()=>{throw Object.assign(new Error('These reasoning or speed settings are unavailable. Review a new team before starting.'),{status:409})};
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

// A local model name can be reused for a different file. Keep only the
// size and a validated version fingerprint. Never pass either to a teammate.
export function localVersion(row){
  if(!Number.isSafeInteger(row?.size)||row.size<=0)return undefined;
  const digest=typeof row.digest==='string'&&/^[0-9a-f]{64}$/.test(row.digest)?row.digest:null;
  const descriptor=typeof row.descriptor==='string'&&/^[0-9a-f]{64}$/.test(row.descriptor)?row.descriptor:null;
  return {size:row.size,...(digest?{digest}:{}),...(descriptor?{descriptor}:{})};
}
export function sameLocalVersion(previous,row){
  if(!previous)return true; // An older checkpoint may only contain the name.
  const current=localVersion(row);
  return !!current&&previous.size===current.size&&(!previous.descriptor||previous.descriptor===current.descriptor)&&(!previous.digest||previous.digest===current.digest);
}

export function optionsFor(turn,status){
  const local=turn.provider==='local',codex=turn.provider==='codex';
  const model=codex&&typeof status?.model==='string'&&status.model.trim()?status.model:'';
  const available=Array.isArray(status?.efforts)?status.efforts:[];
  const efforts=levels.filter(level=>available.includes(level)&&
    (local?['off','on','low','medium','high'].includes(level):!['on','off'].includes(level))&&(!codex||model));
  const speeds=['standard'];
  if(model&&Array.isArray(status?.speeds)&&status.speeds.includes('fast'))speeds.push('fast');
  return {efforts,speeds,...(model?{model}:{})};
}

function resolve(options,choice){
  if(!options||!record(choice)||!Object.hasOwn(choice,'level')||!Object.hasOwn(choice,'speed')||
     Object.keys(choice).length!==2)refuse();
  const {level,speed}=choice;
  if(!options.speeds.includes(speed)||(level!=='default'&&!options.efforts.includes(level)))refuse();
  if(level==='default'&&speed==='standard')return null;
  return {level,speed,...(options.model?{model:options.model}:{})};
}
// Only explicit levels have a known ordering. Do not guess how a model
// default, a legacy shortcut or a different thinking mode compares.
export function sameOrLower(turn,offered=levels){
  if(!turn?.pace||!Object.hasOwn(turn.pace,'speed'))return [];
  const value=turn.pace.level;
  const order=['on','off'].includes(value)?['off','on']:levels.slice(0,-2);
  const index=order.indexOf(value);
  return index<0?[]:order.slice(0,index+1).reverse().filter(v=>v===value||offered.includes(v));
}
export function approvePace(plan,body){
  if(['effort','level','fast','speed','priority','serviceTier','service_tier','serviceTierForTurn','service_tier_for_turn','pace'].some(k=>Object.hasOwn(body,k)))refuse();
  // The server owns each role and model. Confirming an interrupted preview
  // can lower reasoning, or reselect eligible Fast positions independently.
  if(Object.hasOwn(body,'resumeFast')||Object.hasOwn(body,'resumeLevels')){
    const {resumeFast:requested=[],resumeLevels:edits=[]}=body;
    const eligible=plan.resume?.fastEligible;
    if(!Array.isArray(eligible)||body.choices!==undefined||!Array.isArray(requested)||
       new Set(requested).size!==requested.length||requested.some(i=>!eligible.includes(i)))refuse();
    const point=plan.nextCheckpoint;
    if(!Array.isArray(edits)||edits.length>plan.turns.length)refuse();
    const changed=new Set();
    for(const edit of edits){
      if(!record(edit)||Object.keys(edit).length!==2||!Object.hasOwn(edit,'position')||!Object.hasOwn(edit,'level'))refuse();
      const {position:i,level}=edit;
      if(!Number.isInteger(i)||i<0||i>=plan.turns.length||changed.has(i)||
         !plan.resume.levelOptions?.[i]?.slice(1).includes(level))refuse();
      const turn=plan.turns[i];
      if(!sameOrLower(turn).slice(1).includes(level))refuse();
      changed.add(i);
      turn.pace={...turn.pace,level};
      point.reduced[point.slots[i]]=level;
    }
    for(const i of requested){
      const turn=plan.turns[i],slot=point.slots[i];
      if(turn?.provider!=='codex'||turn.pace?.speed!=='standard'||!point.standardSlots.includes(slot))refuse();
      turn.pace={...turn.pace,speed:'fast'};
      point.standardSlots=point.standardSlots.filter(value=>value!==slot);
    }
    return;
  }
  if(body.choices===undefined)return;
  const {choices}=body;
  if(plan.resume||!Array.isArray(choices)||choices.length!==plan.turns.length)refuse();
  plan.turns=plan.turns.map((turn,i)=>{
    const pace=resolve(plan.controls[i],choices[i]);
    return pace?{...turn,pace}:turn;
  });
}

// Build 13 stored fast:true as a reasoning shortcut. Its recorded level is
// preserved at Standard. Do not change the checkpoint or infer paid consent.
function approved(turn){
  const p=turn.pace;
  if(!p)return;
  if(!record(p))refuse();
  const legacy=typeof p.fast==='boolean'&&!Object.hasOwn(p,'speed');
  const speed=legacy?'standard':p.speed;
  const level=legacy&&p.level==='skip'&&turn.provider==='local'?'off':p.level;
  if((!legacy&&Object.hasOwn(p,'fast'))||!['standard','fast'].includes(speed)||
     (level!=='default'&&!levels.includes(level))||
     (turn.provider==='codex'&&(!p.model||typeof p.model!=='string'))||
     (speed==='fast'&&turn.provider!=='codex'))refuse();
  return {level,speed,model:p.model};
}
export function verifyPace(turn,status){
  const p=approved(turn);
  if(!p)return;
  const options=optionsFor(turn,status);
  const match=resolve(options,{level:p.level,speed:p.speed});
  // After dropping Fast, default reasoning still binds the original model.
  if(!match){
    if(turn.provider!=='codex'||!p.model||p.model!==options.model)refuse();
  }else if(match.model!==p.model)refuse();
}
export function providerPace(turn){
  const p=approved(turn);
  if(!p)return {speed:'standard'};
  return {speed:p.speed,...(p.level==='default'?{}:{effort:p.level}),
    ...(turn.provider==='codex'?{expectedModel:p.model}:{})};
}

