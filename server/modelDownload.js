// The work guide owns a separate, optional download. No account, prompt,
// project data, path, command or URL may be supplied to this operation.
// Only these eight official library names can appear in a download offer.
const catalog=new Map([
  ['qwen3:8b',5.2],['qwen3:4b',2.5],['qwen3:1.7b',1.4],
  ['qwen2.5-coder:7b',4.7],['phi4-mini',2.5],['gemma3:4b',3.4],
  ['llama3.2:3b',2],['llama3.2:1b',1.3]
]);
export function downloadable(tag,sizeGB){
  return catalog.has(tag)&&catalog.get(tag)===sizeGB;
}
const normalize=name=>name.trim().toLowerCase().replace(/^registry\.ollama\.ai\//,'').replace(/^library\//,'').replace(/:latest$/,'');
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const stop=()=>{throw new Error('Ollama could not confirm the download. Check the installed models before trying again.')};
const nameUnavailable=()=>{throw Object.assign(new Error('This name may already be in use. Check installed models first.'),{alreadyPresent:true})};
export function requireUnused(tag,rows){
  if(!catalog.has(tag)||!Array.isArray(rows))stop();
  // Use the full inventory, including incompatible models and aliases that
  // cannot be offered for chat. Never replace a known local installation.
  for(const row of rows){
    if(!object(row))stop();
    const names=[row.name,row.model].filter(n=>n!==undefined);
    if(!names.length||names.some(n=>typeof n!=='string'||!n.trim()))stop();
    if(names.some(n=>normalize(n)===normalize(tag)))nameUnavailable();
  }
}
// Ollama streams progress per layer. Display a part as a part, never the
// whole download. Filter every message before handing it to a user interface.
export async function readTransfer(chunks,signal,update){
  let line='',success=false;
  const item=raw=>{
    if(!raw.trim())return;
    if(success||signal.aborted||raw.length>32768)stop();
    let row;
    try{row=JSON.parse(raw)}catch{stop()}
    if(!object(row)||Object.hasOwn(row,'error')||typeof row.status!=='string'||!row.status.trim())stop();
    if(row.status==='success'){success=true;return}
    if(row.total!==undefined||row.completed!==undefined){
      const total=row.total,bytes=row.completed??0;
      if(!Number.isSafeInteger(total)||total<1||!Number.isSafeInteger(bytes)||bytes<0||bytes>total)stop();
      update({phase:'part',bytes,total});
    }else if(row.status.startsWith('verifying')||row.status.startsWith('writing')){
      update({phase:'verifying'});
    }else update({phase:'contacting'});
  };
  for await(const chunk of chunks){
    if(signal.aborted||typeof chunk!=='string')stop();
    const lines=(line+chunk).split('\n');line=lines.pop();
    if(line.length>32768)stop();
    for(const raw of lines)item(raw);
  }
  item(line);
  if(signal.aborted||!success)stop();
}

// Keep one request alive on slow connections while bounding stalled work.
// Only local progress events reset the idle timeout. The outer request
// deadline, closed window, and revoked access always win.
export function watchTransfer(parent) {
  const stalled=new AbortController();
  const signal=AbortSignal.any([parent,stalled.signal]);
  let timer=null,done=false;
  const close=()=>{
    if(done)return;
    done=true;
    clearTimeout(timer);
    signal.removeEventListener('abort',close);
  };
  const progress=()=>{
    if(done||signal.aborted)return;
    clearTimeout(timer);
    timer=setTimeout(()=>stalled.abort(),10*60*1000);
    timer.unref?.();
  };
  if(!signal.aborted){
    signal.addEventListener('abort',close,{once:true});
    progress();
  }
  return {signal,progress,close,stalled:()=>stalled.signal.aborted};
}

// Monitor the main drive only. Ollama may store files elsewhere and may
// retain partial downloads. Never remove or alter the user's existing files.
// A slow or failed measurement must not allow an unchecked transfer to run.
export function watchSpace(parent,read){
  const stop=new AbortController();
  const signal=AbortSignal.any([parent,stop.signal]);
  let timer,deadline,done=false,reason=null;
  const close=()=>{
    done=true;
    clearTimeout(timer);
    clearTimeout(deadline);
    signal.removeEventListener('abort',close);
  };
  const halt=why=>{
    if(done||signal.aborted)return;
    reason=why;
    stop.abort();
  };
  function measure(){
    if(done||signal.aborted)return;
    deadline=setTimeout(()=>halt('storage-unknown'),5000);
    deadline.unref?.();
    Promise.resolve().then(()=>done?null:read()).then(free=>{
      clearTimeout(deadline);
      if(done||signal.aborted)return;
      if(!Number.isFinite(free)||free<0)halt('storage-unknown');
      else if(free<5)halt('storage');
      else schedule();
    },()=>halt('storage-unknown'));
  }
  function schedule(){
    timer=setTimeout(measure,5000);
    timer.unref?.();
  }
  if(signal.aborted)close();
  else{
    signal.addEventListener('abort',close,{once:true});
    schedule();
  }
  return {signal,close,reason:()=>reason};
}
