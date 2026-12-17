// Single-process launcher. It never installs dependencies or stops another listener.
import path from 'node:path';
import {homedir} from 'node:os';
import {mkdirSync,existsSync,realpathSync,lstatSync,readdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {spawn} from 'node:child_process';

const folder=realpathSync(fileURLToPath(new URL('.',import.meta.url)));
const windows=process.platform==='win32';
const old=Number(process.versions.node.split('.')[0])<24;
// Preview continuity (round 79): the preview copy stores its data
// inside its own folder (<copy>/PreviewData/workspace), never in the
// installed Flux data folder. server/db.js
// refuses that folder as well, whatever entry point opens the database.
function defaultStorage(){
 return path.join(path.dirname(folder),'PreviewData');
}
// Each OS account has one private M1 workspace. App movement, updates and
// macOS launch path randomization must never switch the active project store.
export function kitFolder(base=defaultStorage()){
 if(!path.isAbsolute(base))throw new Error('Use an absolute app data folder.');
 return path.join(base,'workspace');
}
const stat=name=>lstatSync(name,{throwIfNoEntry:false});
function requireFolder(name){
 const meta=stat(name);
 if(!meta?.isDirectory()||meta.isSymbolicLink())throw new Error('Use a local app data directory without links.');
}
function checkFiles(file){
 for(const suffix of ['','-journal','-wal','-shm']){
   const meta=stat(file+suffix);
   if(meta&&(!meta.isFile()||meta.isSymbolicLink()||meta.nlink!==1))throw new Error('Use a local workspace without file links.');
 }
}
export async function holdLock(dir){
 const {DatabaseSync}=await import('node:sqlite');
 for(const entry of [path.dirname(dir),dir]){
   mkdirSync(entry,{recursive:true,mode:0o700});
   requireFolder(entry);
 }
 // SQLite releases this exclusive lock even if the console closes unexpectedly.
 const file=path.join(dir,'launcher.db');
 checkFiles(file);
 const lock=new DatabaseSync(file);
 try{lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;')}
 catch{lock.close();throw new Error('Flux could not lock its data folder. Check whether this copy is already running. Nothing else was stopped.')}
 return ()=>lock.close();
}

// The first private M1 release wrote zero for both SQLite header fields.
// Only accept its known structure. These fingerprints cover SQL definitions,
// never user content. A schema change needs a new version and upgrade tests.
const appId=0x464c5558; // FLUX
const version=1;
const mainSchema='f3b6ac5f7407c76961d73eb219d0743a183c3423b31ecfebfd053174d5e0c639';
const ledgerSchema='b170f8b97aea219a5c0ec618ef704a9faf760402d2fb37a106ba0e3792ce9a88';
function compatible(db,main){
 const id=db.prepare('PRAGMA application_id').get().application_id;
 const v=db.prepare('PRAGMA user_version').get().user_version;
 if(!(id===0&&v===0)&&!(main&&id===appId&&v===version))return false;
 const objects=db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type,name").all();
 const sql=objects.map(({type,name,sql})=>[type,name,sql.replace(/\s+/g,' ').trim()]);
 const fingerprint=createHash('sha256').update(JSON.stringify(sql)).digest('hex');
 if(fingerprint!==(main?mainSchema:ledgerSchema))return false;
 if(!main)return true;
 const row=db.prepare("SELECT value FROM settings WHERE key='personalSettings'").get();
 if(!row)return true;
 // An unreadable privacy choice must not silently restore hosted defaults.
 const prefs=JSON.parse(row.value);
 return !!prefs&&['approved','offline','trusted'].includes(prefs.internet)&&
   ['hosted','local','mixed','first'].includes(prefs.dynamicScope)&&
   ['autonomous','supervised','custom'].includes(prefs.autonomy)&&
   typeof prefs.dynamic==='boolean'&&typeof prefs.localEnabled==='boolean';
}
function incompatible(){
 throw new Error('Flux cannot read this workspace format or its privacy settings. Keep your data folder intact and use a compatible update.');
}
async function checkProfile(dir){
 const {DatabaseSync}=await import('node:sqlite');
 function inspect(file,main){
   checkFiles(file);
   const wal=stat(file+'-wal')?.size;
   if(stat(file+'-journal')?.size)incompatible();
   if(!stat(file)){
     if(wal||stat(file+'-shm'))incompatible();
     return false;
   }
   // A clean read needs no side files. After a crash include the WAL, since
   // the last committed version can be newer than the main file header.
   const uri=pathToFileURL(file).href+(wal?'?mode=ro':'?mode=ro&immutable=1');
   const db=new DatabaseSync(uri,{readOnly:true});
   try{if(!compatible(db,main))incompatible()}finally{db.close()}
   return true;
 }
 try{
   const existing=inspect(path.join(dir,'harness.db'),true);
   const copies=path.join(dir,'copies');
   if(!stat(copies))return;
   requireFolder(copies);
   for(const name of readdirSync(copies)){
     if(!/^\d+$/.test(name))continue;
     if(!existing)incompatible();
     const project=path.join(copies,name);
     requireFolder(project);
     const ledger=path.join(project,'ledger.sqlite');
     const files=path.join(project,'files');
     requireFolder(files);
     // An abandoned first proposal can leave an empty, unused ledger.
     if(!stat(ledger)?.size&&!readdirSync(files).length){
       checkFiles(ledger);
       if(!stat(ledger+'-wal')&&!stat(ledger+'-journal')&&!stat(ledger+'-shm'))continue;
     }
     if(!inspect(ledger,false))incompatible();
   }
 }catch{incompatible()}
}
function stampProfile(db){
 if(!compatible(db,true))incompatible();
 if(db.prepare('PRAGMA user_version').get().user_version===version)return;
 db.exec('BEGIN IMMEDIATE');
 try{
   db.exec('PRAGMA application_id='+appId+'; PRAGMA user_version='+version+'; COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error}
}
export function validHealth(data){
 return data?.workspace==='flux-workspace'&&data.pid===process.pid&&data.modelsEnabled===false;
}
function openBrowser(url){
 const file=windows?path.join(process.env.SystemRoot||'C:\\Windows','System32','rundll32.exe'):'/usr/bin/open';
 const browser=spawn(file,windows?['url.dll,FileProtocolHandler',url]:[url],{shell:false,windowsHide:true,stdio:'ignore'});
 browser.once('error',()=>console.log('Open the printed address in your browser.'));
 browser.unref();
}
// The server and SQLite handle are process singletons imported by Node.
// Never attach their cached state to a second profile in the same process.
let booted=false;
export async function launch({base=defaultStorage(),open=openBrowser}={}){
 if(old)throw new Error('Install Node.js 24 or later, then try again.');
 for(const name of ['web/index.html','web/room.js','dist/studio.js','server/index.js','server/vault.js','node_modules/express/package.json','node_modules/systeminformation/package.json']){
   if(!existsSync(path.join(folder,name)))throw new Error('Extract the complete tester archive before opening Flux. Missing '+name);
 }
 const dir=kitFolder(base);
 const release=await holdLock(dir);
 let server,rooms,db,stopped=false;
 async function stop(){
   if(stopped)return;
   stopped=true;
   try{
     rooms?.stopWorkspaceRuns?.();
     if(server?.listening){
       await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()});
     }
   }finally{
     // Never import a writable database just to clean up a refused launch.
     try{db?.close()}finally{release()}
   }
 }
 try{
   await checkProfile(dir);
   if(booted)throw new Error('This process already opened a workspace. Open Flux in a fresh process.');
   booted=true;
   process.env.HARNESS_DATA_DIR=dir;
   process.env.HARNESS_ENABLE_MODELS='0';
   process.env.FLUX_WORKSPACE='1';
   for(const k of ['OPENROUTER_API_KEY','OLLAMA_HOST','HARNESS_PORT','HARNESS_DEV'])delete process.env[k];
   process.env.HARNESS_PORT='0';
   ({db}=await import('./server/db.js'));
   ({server}=await import('./server/index.js'));
   rooms=await import('./server/room.js');
   if(!server.listening)await once(server,'listening');
   const {address,port}=server.address();
   if(address!=='127.0.0.1'||!port)throw new Error('Could not verify the local listener.');
   const url='http://127.0.0.1:'+port+'/';
   const result=await fetch(url+'api/health',{redirect:'error',signal:AbortSignal.timeout(4000)});
   if(!result.ok||!validHealth(await result.json()))throw new Error('Could not verify Flux. Nothing else was stopped.');
   stampProfile(db);
   console.log('Flux M1 is ready. Open '+url);
   console.log('Keep this window open. Press Ctrl+C here to finish.');
   if(open)open(url);
   return {url,stop,dir};
 }catch(error){await stop().catch(()=>{});throw error}
}
if(process.argv[1]&&realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url))){
 try{
   const {stop}=await launch(process.argv.includes('--no-open')?{open:null}:{});
   let closing=false;
   const close=async()=>{if(closing)return;closing=true;try{await stop()}finally{process.exit(0)}};
   for(const sig of ['SIGINT','SIGTERM','SIGHUP',...(windows?['SIGBREAK']:[])])process.once(sig,close);
 }catch(e){console.error('Flux could not start.',e.message);process.exitCode=1}
}
