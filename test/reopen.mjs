// Two real app processes. Only temporary sample files and a throwaway database.
// The child aborts on any provider process, outgoing fetch or network connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const fixture=`
import {syncBuiltinESMExports} from 'node:module';
import child from 'node:child_process';
import net from 'node:net';
import {once} from 'node:events';
const deny=()=>{console.error('Unexpected external action');process.exit(92)};
globalThis.fetch=deny;
net.Socket.prototype.connect=deny;
for(const cmd of ['exec','spawn','fork','execSync','spawnSync','execFile','execFileSync'])child[cmd]=deny;
syncBuiltinESMExports();
const {server}=await import('./server/workspace.js');
if(!server.listening)await once(server,'listening');
process.send(server.address().port);
process.on('message',()=>{server.closeAllConnections();server.close(()=>{process.exit(0)})});
`;
async function session(base,run) {
 const child=spawn(process.execPath,['--input-type=module','-e',fixture],{
  cwd:fileURLToPath(new URL('../',import.meta.url)),
  stdio:['ignore','ignore','inherit','ipc'],
  env:{HOME:base,HARNESS_DATA_DIR:base,HARNESS_PORT:'0',HARNESS_ENABLE_MODELS:'0',
       ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:base,USERPROFILE:base}:{})}
 });
 const finished=once(child,'exit');
 try{
  const [port]=await Promise.race([once(child,'message'),finished.then(([code])=>{throw Error('Fixture exited '+code)})]);
  const origin='http://127.0.0.1:'+port;
  async function request(path='',body,status=200){
    const res=await fetch(origin+'/api/room'+path,{method:body?'POST':'GET',redirect:'error',
      headers:{'Content-Type':'application/json',origin,'X-Flux':'workspace'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});
    const data=await res.json();
    assert.equal(res.status,status,path+' returned '+res.status+' '+(data.error||''));
    return data;
  }
  await run(request);
 }finally{
  if(child.connected)child.send('end');
  assert.equal((await finished)[0],0);
 }
}
test('An app process restart retains the sample receipt, Manual Local only, Offline and Supervised without contacting providers',async()=>{
 const base=mkdtempSync(join(tmpdir(),'flux-reopen-'));
 let target,receipt;
 try {
  await session(base,async api=>{
   const prefs={dynamic:true,dynamicScope:'local',localEnabled:true,localModel:'',dark:true,internet:'offline',autonomy:'supervised'};
   await api('/settings',prefs);
   await api('/settings',{...prefs,dynamic:false,previousScope:'local',localEnabled:false});
   const result=await api('/work/sample',{});
   target={...result,version:1};
   const {attempt}= (await api('/work/view',{project:result.project})).tasks[0];
   const proposal=await api('/work/preview',{...target,expectedAttempt:attempt,content:JSON.stringify({doubleClickMs:600})});
   receipt=await api('/work/apply',{...target,id:proposal.id,confirm:true});
  });
  await session(base,async api=>{
   const {settings:s}=await api();
   assert.equal(s.dark,true);
   assert.equal(s.dynamic,false);
   assert.equal(s.dynamicScope,'local');
   assert.equal(s.localEnabled,false);
   assert.equal(s.internet,'offline');
   assert.equal(s.autonomy,'supervised');
   const result=await api('/work/view',target);
   assert.equal(result.tasks[0].status,'checked');
   assert.equal(result.tasks[0].receipt,receipt.id);
   assert.equal(result.receipts.length,2);
   await api('/work/apply',{...target,id:receipt.proposalId,confirm:true},409);
   await api('/settings',{...s,internet:'approved',previousScope:'local'});
   await api('/preview',{dynamic:false,mode:'pair',text:'Check this example',assignments:{builder:'codex',auditor:'claude'}},409);
   await api('/work/undo',{...target,id:receipt.id,confirm:true});
   assert.equal((await api('/work/view',target)).tasks[0].baseline[0].ok,false);
  });
 }finally{rmSync(base,{recursive:true,force:true})}
});
