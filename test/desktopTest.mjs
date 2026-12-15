import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,cpSync,renameSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {address,controlFolder} from '../desktop.mjs';

test('Only the local, numeric port returned by this launch may be opened',()=>{
  assert.equal(address('http://127.0.0.1:4980/'),'4980');
  for(const url of ['http://example.test:4980/','http://127.0.0.1:70000/','http://127.0.0.1:4980/other','file:///test'])assert.throws(()=>address(url));
  assert.throws(()=>controlFolder('other/path'));
});
test('Desktop update preserves work and privacy across moves and refuses incompatible workspaces before serving',async()=>{
 const home=mkdtempSync(join(tmpdir(),'Flux-app-test-'));
 const source=fileURLToPath(new URL('../',import.meta.url));
 let workspace=join(home,'first app location');
 mkdirSync(workspace);
 for(const file of ['start.mjs','desktop.mjs','package.json','node_modules','web','dist','server']){
   cpSync(join(source,file),join(workspace,file),{recursive:true});
 }
 const folder=join(home,'Temp');mkdirSync(folder);
 async function open(callback,{profile=home,refusal}={}){
  const control=mkdtempSync(join(folder,'Flux-ui-'));
  const child=spawn(process.execPath,[join(workspace,'desktop.mjs'),'--no-open',control],{
   cwd:workspace,stdio:['ignore','ignore','inherit'],
   env:{HOME:profile,PATH:'',TMPDIR:folder,TEMP:folder,TMP:folder,LOCALAPPDATA:profile,USERPROFILE:profile,
     ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}
  });
  const exited=once(child,'exit');
  if(refusal){
    const stop=setTimeout(()=>child.kill(),8000);
    try{
      assert.equal((await exited)[0],1);
      assert.equal(readFileSync(join(control,'error'),'ascii'),refusal);
      assert.equal(existsSync(join(control,'ready')),false);
    }finally{clearTimeout(stop)}
    return;
  }
  try {
   let port='';
   for(let i=0;i<100&&!port&&child.exitCode===null;i++){
    try{port=readFileSync(join(control,'ready'),'ascii')}catch{await delay(80)}
   }
   assert.match(port,/^[1-9]\d{0,4}$/);
   const origin='http://127.0.0.1:'+port;
   async function request(route,body){
    const res=await fetch(origin+route,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(3000),
      headers:{origin,'X-Flux':'workspace','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    assert.equal(res.status,200,route);
    return res;
   }
   const health=await (await request('/api/health')).json();
   assert.equal(health.pid,child.pid);
   assert.equal(health.modelsEnabled,false);
   for(const asset of ['/','/workbench.js','/workbench.css','/guide.js','/room.js','/studio.js'])await request(asset);
   await callback(request);
  }finally{
   writeFileSync(join(control,'quit'),'quit');
   const stop=setTimeout(()=>child.kill(),4000);
   const [code]=await exited;
   clearTimeout(stop);
   assert.equal(code,0);
   assert.equal(readFileSync(join(control,'closed'),'ascii'),'done');
  }
 }
 const storage=process.platform==='win32'?home:join(home,'Library','Application Support');
 const dir=join(storage,'FluxM1','workspace');
 const file=join(dir,'harness.db');
 const other=join(home,'Second profile');
 const database=(path,fn)=>{
   const db=new DatabaseSync(path);
   try{return fn(db)}finally{db.close()}
 };
 const format=()=>database(file,db=>[db.prepare('PRAGMA application_id').get().application_id,
                                      db.prepare('PRAGMA user_version').get().user_version]);
 const current=[0x464c5558,1];
 let target,receipt;
 async function inspect(api){
   const data=await (await api('/api/room')).json();
   assert.equal(data.projects.length,1);
   assert.match(data.projects[0].name,/Event sign-up/);
   assert.equal(data.settings.localEnabled,false);
   assert.equal(data.settings.internet,'offline');
   assert.equal(data.settings.autonomy,'supervised');
   assert.equal(data.settings.dynamic,true);
   assert.equal(data.settings.dark,true);
   const view=await (await api('/api/room/work/view',target)).json();
   assert.equal(view.tasks[0].status,'checked');
   assert.equal(view.tasks[0].receipt,receipt.id);
   assert.equal(view.receipts.length,2);
   assert.ok(view.tasks[0].baseline.every(check=>check.ok));
 }
 try{
  await open(async api=>{
    const {projects}=await (await api('/api/room')).json();
    assert.equal(projects.length,0);
    await api('/api/room/settings',{dynamic:true,dark:true,internet:'offline',autonomy:'supervised'});
    target={...await (await api('/api/room/work/sample',{})).json(),version:1};
    const {tasks}=await (await api('/api/room/work/view',{project:target.project})).json();
    const proposal=await (await api('/api/room/work/preview',{...target,expectedAttempt:tasks[0].attempt,content:'{"doubleClickMs":600}'})).json();
    receipt=await (await api('/api/room/work/apply',{...target,id:proposal.id,confirm:true})).json();
    await open(null,{refusal:'busy'});
    await open(async second=>{
      const data=await (await second('/api/room')).json();
      assert.deepEqual(data.projects,[]);
      assert.equal(data.settings.internet,'approved');
      assert.equal(data.settings.localEnabled,false);
      await second('/api/room/work/sample',{});
    },{profile:other});
    await inspect(api);
  });
  assert.deepEqual(format(),current);
  // Recreate the original unversioned M1 layout without changing content.
  database(file,db=>db.exec('PRAGMA application_id=0; PRAGMA user_version=0'));
  assert.deepEqual(format(),[0,0]);
  const next=join(home,'different app location');
  renameSync(workspace,next);
  workspace=next;
  await open(inspect);
  assert.deepEqual(format(),current);
  await open(inspect);
  const ledger=join(dir,'copies',String(target.project),'ledger.sqlite');
  const privateCopy=join(dir,'copies',String(target.project),'files','registration.json');
  async function refuseWithoutChanges(){
    const snapshot=()=>[file,ledger,privateCopy].map(p=>readFileSync(p));
    const original=snapshot();
    await open(null,{refusal:'incompatible'});
    assert.deepEqual(snapshot(),original);
  }
  database(file,db=>db.exec('PRAGMA user_version=2'));
  await refuseWithoutChanges();
  database(file,db=>db.exec('PRAGMA user_version=1'));
  database(ledger,db=>db.exec('PRAGMA user_version=2'));
  await refuseWithoutChanges();
  database(ledger,db=>db.exec('PRAGMA user_version=0'));
  const prefs=database(file,db=>db.prepare("SELECT value FROM settings WHERE key='personalSettings'").get().value);
  const writePrefs=value=>database(file,db=>db.prepare("UPDATE settings SET value=? WHERE key='personalSettings'").run(value));
  writePrefs(JSON.stringify({...JSON.parse(prefs),internet:'future-policy'}));
  await refuseWithoutChanges();
  writePrefs('broken JSON');
  await refuseWithoutChanges();
  writePrefs(prefs);
  await open(inspect);
  // Newer metadata can be committed in a write-ahead log before the main
  // database header is updated. A direct file header check would miss it.
  const writer=new DatabaseSync(file);
  try{
    writer.exec('PRAGMA wal_autocheckpoint=0; PRAGMA user_version=99');
    assert.ok(existsSync(file+'-wal'));
    assert.equal(readFileSync(file).readUInt32BE(60),1);
    await refuseWithoutChanges();
  }finally{writer.close()}
  database(file,db=>db.exec('PRAGMA user_version=1; ALTER TABLE settings ADD COLUMN future TEXT'));
  await refuseWithoutChanges();
 }finally{rmSync(home,{recursive:true,force:true})}
});
