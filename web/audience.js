// Work from the approved order only. A peer at the same step never gets
// its sibling's work, even when one of the two replies was saved earlier.
export function audience({turns,history,carried=[],resume}){
 const senders=[
  ...carried.map((m,i)=>({role:m.role,provider:m.author,stage:resume.stages[i],slot:i,saved:true})),
  ...turns.map((t,i)=>({role:t.role,provider:t.provider,stage:t.stage,slot:i,saved:false}))
 ].sort((a,b)=>a.stage-b.stage);
 const rows=turns.map(t=>senders.filter(s=>s.stage<t.stage));
 const online=turns.filter(t=>t.provider!=='local');
 const onlineNames=[...new Set(online.map(t=>t.provider))];
 const routes=senders.filter(s=>s.provider==='local').map(s=>({
   source:s,recipients:[...new Set(online.filter(t=>t.stage>s.stage).map(t=>t.provider))]
 })).filter(r=>r.recipients.length);
 return {
  rows,online:onlineNames,routes,
  repeated:new Set(senders.filter((s,i)=>senders.some((v,j)=>i!==j&&v.role===s.role)).map(s=>s.role)),
  historyOnline:history.some(m=>m.author==='local'),
  hasLocal:senders.some(s=>s.provider==='local'),
  parallel:senders.some((s,i)=>i>0&&s.stage===senders[i-1].stage)
 };
}
