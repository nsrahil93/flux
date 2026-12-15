// One user-confirmed request. No background work, retry, third-party URLs,
// authorization settings, or project context are needed in this client.
const stopped={
  'installed-low':'Ollama installed the model. The main drive has less than 5 GB free.',
  'installed-unknown':'Ollama installed the model. Flux could not confirm free space on the main drive.',
  storage:'The main drive has less than 5 GB free. Flux stopped the request.',
  'storage-unknown':'Flux could not confirm free space on the main drive. The request stopped.',
  exists:'A model may already use this name. No replacement was requested. Check installed models.',
  stalled:'Ollama stopped reporting progress for 10 minutes.',
  interrupted:'The request stopped. Ollama may have kept some files. Check again before continuing.',
  incomplete:'Flux could not verify the download. Ollama may have kept some files. Check again before continuing.'
};
const fail=()=>{throw new Error(stopped.incomplete)};
export async function requestDownload(choice,signal,progress){
  if(!choice?.ticket||!choice.tag||!signal||signal.aborted)fail();
  const {tag,ticket,sizeGB}=choice;
  const response=await fetch('/api/room/guide/download',{
    method:'POST',signal,cache:'no-store',redirect:'error',credentials:'omit',
    headers:{'X-Flux':'workspace','Content-Type':'application/json'},
    body:JSON.stringify({ticket,tag,sizeGB,confirm:true,consent:'download-one-model'})
  });
  if(!response.ok){
    if(response.status===409||response.status===403)
      throw new Error('The download could not start. Check your settings, storage and installed models again.');
    fail();
  }
  if(!response.body||!response.headers.get('content-type')?.startsWith('application/x-ndjson'))fail();
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let line='',end=false,installed=null;
  function accept(text){
    if(!text.trim())return;
    if(signal.aborted||installed||text.length>2000)fail();
    let e;
    try{e=JSON.parse(text)}catch{fail()}
    if(e?.phase==='stopped'){
      const reason=typeof e.reason==='string'&&Object.hasOwn(stopped,e.reason)?e.reason:'incomplete';
      throw Object.assign(new Error(stopped[reason]),{downloadReason:reason});
    }
    if(e?.phase==='installed'){
      if(e.tag!==tag||!(e.model===tag||(!tag.includes(':')&&e.model===tag+':latest'))||
         !Number.isSafeInteger(e.bytes)||e.bytes<=0||typeof e.fits!=='boolean')fail();
      installed={model:e.model,bytes:e.bytes,fits:e.fits};
    }else if(e?.phase==='part'){
      if(!Number.isSafeInteger(e.total)||e.total<1||!Number.isSafeInteger(e.bytes)||e.bytes<0||e.bytes>e.total)fail();
      progress({phase:'part',bytes:e.bytes,total:e.total});
    }else if(['starting','contacting','checking','verifying'].includes(e?.phase)){
      progress({phase:e.phase});
    }else fail();
  }
  try{
    while(!end){
      const {done,value}=await reader.read();end=done;
      const rows=(line+decoder.decode(value,{stream:!end})).split('\n');
      line=rows.pop();
      if(line.length>2000)fail();
      for(const row of rows)accept(row);
    }
    accept(line);
    if(signal.aborted||!installed)fail();
    return installed;
  }finally{
    if(!end)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
export function fileSize(n){
  if(n>=1e9)return (n/1e9).toFixed(1)+' GB';
  if(n>=1e6)return (n/1e6).toFixed(1)+' MB';
  if(n>=1000)return Math.round(n/1000)+' KB';
  return n+' bytes';
}
export function progressLabel(e){
  if(e.phase==='part')return 'Current part · '+fileSize(e.bytes)+' of '+fileSize(e.total);
  return ({starting:'Checking that the name is free…',contacting:'Connecting to the Ollama library…',
    checking:'Checking the installed model…',verifying:'Ollama is verifying the files…'})[e.phase]||'Preparing the download…';
}
