import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,existsSync,readFileSync,writeFileSync,linkSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {kitFolder,holdLock,launch,validHealth} from '../start.mjs';

test('Health verification matches the running process and private build',()=>{
 const good={workspace:'flux-workspace',pid:process.pid,modelsEnabled:false};
 assert.ok(validHealth(good));
 for(const bad of [{workspace:'flux-preview'},{pid:0},{modelsEnabled:true}])assert.equal(validHealth({...good,...bad}),false);
 const cmd=new URL('../../Start Flux.cmd',import.meta.url);
 const mac=new URL('../../Start Flux.command',import.meta.url);
 assert.ok(existsSync(cmd) || existsSync(mac));
 if(existsSync(cmd)) {
   const source=readFileSync(cmd,'utf8');
   assert.ok(source.includes('\r\n')&&!/(?:^|[^\r])\n/.test(source));
   assert.doesNotMatch(source,/npm (?:i|install|ci)|taskkill|powershell|\$PATH/i);
   assert.ok(source.includes('"%~dp0Runtime\\node.exe" "%~dp0Workspace\\start.mjs"'));
   assert.match(readFileSync(new URL('../../Start Flux.vbs',import.meta.url),'utf8'),/incompatible/);
 }
 if(existsSync(mac)) {
   const source=readFileSync(mac,'utf8');
   assert.match(source,/^#!\/bin\/zsh -f/);
   assert.ok(source.includes('exec "$base/Runtime/node"'));
   assert.doesNotMatch(source,/npm (?:i|install|ci)|killall|sudo|xattr/i);
 }
});
test('One lock for every copy in the same OS profile, separate stores for different users',async()=>{
 const base=mkdtempSync(join(tmpdir(),'flux launch '));
 try{
   const a=kitFolder(base),b=kitFolder(join(base,'other-user'));
   assert.notEqual(a,b);
   const release=await holdLock(a);
   try{await assert.rejects(holdLock(a),/already running/);(await holdLock(b))()}
   finally{release()}
   (await holdLock(a))();
 }finally{rmSync(base,{recursive:true,force:true})}
});
test('Refuse unknown databases, future versions and broken files before initialising the store or opening a browser',async()=>{
 const root=mkdtempSync(join(tmpdir(),'flux checks #'));
 try{
   for(const [name,sql] of [
     ['newer','PRAGMA application_id=0x464c5558; PRAGMA user_version=2'],
     ['foreign','PRAGMA application_id=41'],
     ['legacy-incomplete','CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)'],
     ['damaged',null]
   ]){
     const base=join(root,name),dir=kitFolder(base),file=join(dir,'harness.db');
     mkdirSync(dir,{recursive:true});
     if(sql){
       const db=new DatabaseSync(file);
       try{db.exec(sql)}finally{db.close()}
     }else writeFileSync(file,'invalid sqlite file');
     const before=readFileSync(file),opened=[];
     await assert.rejects(launch({base,open:u=>opened.push(u)}),/workspace format/);
     assert.deepEqual(opened,[]);
     assert.deepEqual(readFileSync(file),before);
     assert.deepEqual(readdirSync(dir).sort(),['harness.db','launcher.db']);
     (await holdLock(dir))();
   }
 }finally{rmSync(root,{recursive:true,force:true})}
});
test('A second link to a launch lock, database or journal prevents use of that file',async t=>{
 const root=mkdtempSync(join(tmpdir(),'flux-links-'));
 try{
   const sentinel=join(root,'untouched');
   writeFileSync(sentinel,'leave unchanged');
   for(const name of ['launcher.db','harness.db','harness.db-wal']){
     const base=join(root,'profile '+name),dir=kitFolder(base);
     mkdirSync(dir,{recursive:true});
     try{linkSync(sentinel,join(dir,name))}
     catch(e){if(['ENOTSUP','EPERM','EACCES','ENOSYS'].includes(e.code))return t.skip('No hard links here');throw e}
     await assert.rejects(launch({base,open:null}),/file links|workspace format/);
     assert.equal(readFileSync(sentinel,'utf8'),'leave unchanged');
   }
 }finally{rmSync(root,{recursive:true,force:true})}
});
test('Blank loopback session opens only after verification. No calls to models or system tools.',async t=>{
 const base=mkdtempSync(join(tmpdir(),'flux launch '));
 const calls=[];
 for(const key of ['spawn','exec','execFile','spawnSync','execSync','execFileSync','fork'])
   t.mock.method(child,key,()=>{calls.push(key);throw new Error('External program forbidden')});
 syncBuiltinESMExports();
 const get=globalThis.fetch;
 t.mock.method(globalThis,'fetch',(url,opts)=>{
   if(!/^http:\/\/127\.0\.0\.1:\d+\//.test(String(url))){calls.push('other network');throw new Error('Only loopback allowed')}
   return get(url,opts);
 });
 process.env.HARNESS_PORT='4891';
 process.env.HARNESS_DATA_DIR=join(base,'forbidden');
 const opened=[];let session;
 try{
   session=await launch({base,open:url=>opened.push(url)});
   const {url,dir}=session;
   assert.deepEqual(opened,[url]);
   assert.ok(existsSync(join(dir,'harness.db')));
   assert.ok(!['4891','4892','4893'].includes(new URL(url).port));
   assert.ok(!existsSync(join(base,'forbidden')));
   await assert.rejects(launch({base,open:url=>opened.push(url)}),/already running/);
   const second=join(base,'second profile');
   await assert.rejects(launch({base:second,open:url=>opened.push(url)}),/fresh process/);
   assert.ok(!existsSync(join(kitFolder(second),'harness.db')));
   assert.deepEqual(opened,[url]);
   assert.ok(validHealth(await (await fetch(url+'api/health')).json()));
   const state=await (await fetch(url+'api/room')).json();
   for(const field of ['threads','projects','receipts','decisions'])assert.deepEqual(state[field],[]);
   for(const file of ['','room.js','guide.js','guide.css','night.css','studio.js'])assert.equal((await fetch(url+file)).status,200);
   for(const missing of ['practice','api/desk','server/index.js','data/harness.db','server/vault.js','ledger.sqlite'])assert.equal((await fetch(url+missing)).status,404);
   const origin=new URL(url).origin;
   const post=(headers={})=>fetch(url+'api/room/settings',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({dynamic:true,dark:true})});
   assert.equal((await post()).status,403);
   assert.equal((await post({origin})).status,403);
   assert.equal((await post({origin:'https://invalid.example','X-Flux':'workspace'})).status,403);
   assert.equal((await post({origin,'X-Flux':'workspace'})).status,200);
   // Prove the extracted server mounted the real private workspace, not just
   // the home page or a sample. Use regular text only, never a provider.
   const write=async(route,body,status=200)=>{
     const response=await fetch(url+route,{method:'POST',headers:{
       'Content-Type':'application/json','X-Flux':'workspace',origin
     },body:JSON.stringify(body)});
     assert.equal(response.status,status,route);
     return response.json();
   };
   const {id:project}=await write('api/projects',{name:'Temporary package check'});
   const work=(route,body,status)=>write('api/room/work/'+route,{project,...body},status);
   const path='welcome.txt';
   await work('import',{path,content:'Pending'});
   const {key,version,attempt}=await work('task',{path,title:'Mark as ready',contains:'Ready'});
   const preview=await work('preview',{key,version,expectedAttempt:attempt,content:'Ready'});
   assert.ok(preview.ok && preview.diff.includes('Ready'));
   const saved=await work('apply',{key,version,id:preview.id,confirm:true});
   assert.equal((await work('file',{path})).content,'Ready');
   await work('undo',{id:saved.id,confirm:true});
   assert.equal((await work('file',{path})).content,'Pending');
   assert.equal((await fetch(url+'copies/'+project+'/files/'+path)).status,404);
   const wrongHost=await new Promise((resolve,reject)=>request(url,{headers:{host:'invalid.example'}},r=>{r.resume();resolve(r.statusCode)}).once('error',reject).end());
   assert.equal(wrongHost,403);
   assert.equal((await fetch(url+'api/room')).status,200);
   assert.deepEqual(calls,[]);
 }finally{
   await session?.stop();
   t.mock.restoreAll();syncBuiltinESMExports();
   rmSync(base,{recursive:true,force:true,maxRetries:4});
 }
});
