// Display only. Never infer a recovery from someone's words, a model name
// or the position of a reply. Do not change the saved conversation.
export function isRecoveredReply(m){
 return m?.meta?.recovered===true&&m.state==='done'&&
   ['claude','codex','local'].includes(m.provider)&&typeof m.body==='string'&&m.body.trim().length>0;
}
export function recoverySummary(lines){
 if(!lines.some(isRecoveredReply))return null;
 const [notice,reply]=lines;
 // The separate import records a notice and the reply with the same run ID.
 // Other combinations can flag the reply, but cannot verify the full run.
 const separate=lines.length===2&&notice.provider==='system'&&notice.state==='done'&&
    notice.meta?.recovered===true&&isRecoveredReply(reply)&&
    typeof notice.run==='string'&&notice.run.length>0&&notice.run===reply.run;
 return separate
   ?{title:'Recovered reply',detail:'This reply was saved separately. Flux can’t confirm the team finished automatically.'}
   :{title:'Handoff unconfirmed',detail:'This record includes a separately saved reply. Check the earlier turns before relying on the result.'};
}

// A separate reply can follow every planned turn in a conversation which
// already has a saved file. Recognize that one shape for the file shortcut
// only. A handoff stays unconfirmed and the server still decides on Undo.
export function hasExtraRecovery(lines,room){
 const nonempty=value=>typeof value==='string'&&value.trim().length>0;
 if(!Array.isArray(lines)||!nonempty(room))return false;
 const start=lines[0],turns=start?.meta?.turns;
 if(start?.provider!=='you'||!nonempty(start.run)||!nonempty(start.meta?.assignment?.key)||
    start.meta.recovered!==undefined||!Array.isArray(turns)||!turns.length)return false;
 const extra=lines.length-1-turns.length;
 if(extra!==1&&extra!==2)return false;
 for(let i=0;i<lines.length;i++){
   const m=lines[i];
   if(m?.room!==room||m.run!==start.run||m.state!=='done'||!Number.isSafeInteger(m.id)||
      m.id<1||(i>0&&m.id<=lines[i-1].id))return false;
 }
 for(let i=0;i<turns.length;i++){
   const t=turns[i],m=lines[i+1];
   if(!['claude','codex','local'].includes(t?.provider)||!nonempty(t.role)||
      !Number.isSafeInteger(t.stage)||t.stage<1||m.provider!==t.provider||
      m.role!==t.role||m.meta?.stage!==t.stage||m.meta.recovered!==undefined||!nonempty(m.body))return false;
 }
 if(extra===2){
   const notice=lines.at(-2);
   if(notice.provider!=='system'||notice.meta?.recovered!==true||!nonempty(notice.body))return false;
 }
 return isRecoveredReply(lines.at(-1));
}

// The visible shortcut always needs the same exact file and a current
// receipt. Workbench independently checks the file and rejects stale Undo.
export function canShowUndo(receipt,row,allRecorded,lines,room){
 return Boolean(receipt?.undoState==='available'&&receipt.change&&
   receipt.after===row.after&&receipt.before===row.base&&
   (allRecorded===true||hasExtraRecovery(lines,room)));
}


// The Stop response only acknowledges a request. Use the terminal record
// for this conversation and this exact round, never text in a reply.
export function stoppedProgress(ticket,thread){
 const filled=x=>typeof x==='string'&&x.trim().length>0;
 if(!filled(ticket?.id)||!filled(ticket?.run)||thread?.id!==ticket.id||
    thread.active!==null||!Array.isArray(thread.messages))return null;
 const lines=thread.messages.filter(m=>m?.run===ticket.run);
 const first=lines[0],last=lines.at(-1),turns=first?.meta?.turns;
 if(first?.provider!=='you'||first.state!=='done'||!Array.isArray(turns)||!turns.length||
    last!==thread.messages.at(-1)||last?.provider!=='system'||last.state!=='stopped'||
    lines.length>turns.length+2)return null;
 const offset=thread.messages.length-lines.length;
 for(let i=0;i<lines.length;i++){
   const line=lines[i];
   if(thread.messages[offset+i]!==line||line.room!==ticket.id||line.meta?.recovered!==undefined||
      !Number.isSafeInteger(line.id)||line.id<1||(i&&line.id<=lines[i-1].id))return null;
 }
 const previous=first.meta.resume;
 const kept=previous?.completed??0,total=kept+turns.length;
 if(previous!==undefined&&(!Number.isSafeInteger(previous?.completed)||kept<0||
    previous?.total!==total||!Number.isSafeInteger(total)))return null;
 let done=kept;
 for(let i=1;i<lines.length-1;i++){
   const m=lines[i],turn=turns[i-1];
   if(!['codex','claude','local'].includes(m.provider)||m.provider!==turn?.provider||
      !filled(turn.role)||turn.role!==m.role||!Number.isSafeInteger(turn.stage)||
      turn.stage<1||m.meta?.stage!==turn.stage||!['done','stopped'].includes(m.state))return null;
   if(m.state==='done'){
     if(!filled(m.body))return null;
     done++;
   }
 }
 return {done,total};
}
