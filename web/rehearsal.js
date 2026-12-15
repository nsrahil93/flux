// Pure browser practice. No account, storage, file, provider or network APIs.
import {chooseTeam} from '../server/roster.js';
import {registrationChecks} from '../server/registration.js';

export const presets = [450,600,900];
const names = {local:'Local model',codex:'Codex',claude:'Claude'};
export function lineup({scope,dynamic,goal}) {
  if (!['local','mixed','hosted'].includes(scope) || !presets.includes(goal)) throw Error('Invalid practice choice.');
  const fixed = scope==='local' ? ['local','local','local'] :
    scope==='mixed'? ['claude','local','claude'] : ['codex','claude','codex'];
  const [orchestrator,builder,auditor] = fixed;
  const {turns} = chooseTeam({
    text:'Fix duplicate sign-ups. Change doubleClickMs in registration.json to '+goal+' milliseconds and test it.',
    target:{title:'Fix duplicate sign-ups',path:'registration.json'}, mode:'round',
    dynamic,dynamicScope:scope,available:scope==='local'?['local']:scope==='mixed'?['codex','claude','local']:['codex','claude'],
    // Both example versions are fictional, just like the practice replies.
    localModels:['qwen2.5-coder:7b','qwen3:1.7b'],
    localVersions:new Map([['qwen2.5-coder:7b','a'.repeat(64)],['qwen3:1.7b','b'.repeat(64)]]),
    assignments:{orchestrator,builder,auditor}
  });
  return turns.map(({role,provider,model})=>({role,provider,name:model || names[provider]}));
}
export function checks(delay,goal) {
  const list=registrationChecks(JSON.stringify({doubleClickMs:delay}));
  return [...list,{ok:presets.includes(goal) && delay===goal,label:'Exact wait of '+goal+' ms'}];
}
export function initial() {
  return {phase:'setup',scope:'hosted',dynamic:true,goal:600,value:0,revision:1,step:0,stops:0};
}
export function move(state,event,value) {
  const {phase,goal,step,revision}=state;
  if(event==='reset')return initial();
  if(event==='configure'){
    const config={scope:value.scope??state.scope,goal:value.goal??goal,dynamic:value.dynamic??state.dynamic};
    lineup(config);
    if(phase==='saved')return state;
    const edited=config.scope!==state.scope || config.goal!==goal || config.dynamic!==state.dynamic;
    return {...initial(),...config,revision,value:state.value,changed:edited && phase!=='setup'||!!state.changed};
  }
  if(event==='preview' && phase==='setup')
    return {...state,team:lineup(state),phase:'preview',source:revision,original:state.value,changed:false};
  if(event==='start' && phase==='preview')return {...state,phase:'running',step:1};
  // Enter the exercise with the same two completed sample turns as a normal
  // run. Only the final state reaches the browser's timer.
  if(event==='interrupt' && phase==='preview')
    return {...move(move(state,'start'),'next'),phase:'interrupted'};
  if(event==='reviewRemaining' && phase==='interrupted')return {...state,phase:'remaining'};
  if(event==='cancelRemaining' && phase==='remaining')return {...state,phase:'interrupted'};
  if(event==='startRemaining' && phase==='remaining' && step===2 &&
     revision===state.source && state.value===state.original && state.draft===goal+135 &&
     JSON.stringify(state.team)===JSON.stringify(lineup(state)))
    return move({...state,phase:'running'},'next');
  if(event==='stop' && phase==='running')return {...state,phase:'paused',stops:state.stops+1};
  if(event==='resume' && phase==='paused')return {...state,phase:'running'};
  if(event==='next' && phase==='running'){
    if(step===1)return {...state,step:2,draft:goal+135};
    if(step===2)return {...state,step:3,first:checks(state.draft,goal)};
    if(step===3)return {...state,step:4,draft:goal};
    if(step===4){
      const result=checks(state.draft,goal);
      return {...state,step:5,result,phase:result.every(x=>x.ok)?'ready':'blocked'};
    }
  }
  if(event==='change' && (phase==='ready'||phase==='saved'))
    return {...state,phase:'stale',revision:revision+1,value:250};
  if(event==='retry' && ['undone','stale','blocked'].includes(phase))
    return {...initial(),goal,scope:state.scope,dynamic:state.dynamic,revision,value:state.value};
  if(event==='apply' && phase==='ready' && revision===state.source && state.value===state.original && step===5 &&
     state.result?.length===3 && state.result.every(x=>x.ok) &&
     checks(state.draft,goal).every(x=>x.ok))
    return {...state,phase:'saved',before:state.value,value:state.draft,revision:revision+1};
  if(event==='undo' && phase==='saved' && revision===state.source+1 && state.value===state.draft)
    return {...state,phase:'undone',value:state.before,revision:revision+1};
  return state;
}
