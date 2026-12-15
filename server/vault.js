// Only private copies live here. Input names are relative to <root>/<project>/files.
// The HTTP layer owns user consent. A model cannot supply a path to the ledger,
// replace a checked candidate's contents, or supply a command to run.
import fs from 'node:fs';
import {distinctMembers} from './reviewPolicy.js';
import {registrationChecks} from './registration.js';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';

export {registrationChecks};

const MAX = 256 * 1024;
const extensions = new Set('txt md markdown json js mjs cjs html htm css csv ts tsx jsx py yaml yml xml sql toml'.split(' '));
const hash = value => createHash('sha256').update(value).digest('hex');
const stat = file => fs.lstatSync(file, { bigint:true, throwIfNoEntry:false });
const identity = s => s.dev + '/' + s.ino;
const stamp = s => [identity(s), s.size, s.mtimeNs, s.ctimeNs].join('/');
const fail = (message,status=400) => { throw Object.assign(new Error(message), {status}); };
const stale = file => fail(file+' changed. Refresh the files and check a new preview.',409);
const unsafe = () => fail('Flux needs a regular private file and folder, with no links or aliases.',409);
const ext = file => path.posix.extname(file).slice(1).toLowerCase();
function segment(name) {
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_ .()-]*$/u.test(name) || /[. ]$/.test(name) ||
      /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name))
    fail('Use a short, ordinary file or folder name with no leading dots or drive letters.');
}
function nameOf(file) {
  if (typeof file!=='string' || Buffer.byteLength(file)>160 || file.split('/').length>8)
    fail('Choose a short path inside this project.');
  const name=file.normalize('NFC');
  name.split('/').forEach(segment);
  if (!extensions.has(ext(name))) fail('Choose a supported text, document or source file.');
  return name;
}
function checkText(content) {
  if (typeof content!=='string' || !content.isWellFormed() || /[\0-\x08\x0e-\x1f]/.test(content))
    fail('Use UTF-8 plain text, without binary data.');
  if (Buffer.byteLength(content)>MAX) fail('Each file can be up to 256 KB.',413);
}
function folder(parent,name,create=true) {
  const dir=path.join(parent,name);
  let s=stat(dir);
  if (!s && create) {
    try { fs.mkdirSync(dir,{mode:0o700}); } catch (e) { if(e.code!=='EEXIST') throw e; }
    s=stat(dir);
  }
  if (!s) return null;
  if (s.isSymbolicLink() || !s.isDirectory() || path.dirname(fs.realpathSync.native(dir))!==parent) unsafe();
  return fs.realpathSync.native(dir);
}
function location(files,file,create=false) {
  const parts=file.split('/');
  let dir=files;
  for(const [i,part] of parts.entries()){
    // Reject case aliases even on a case-sensitive volume, for Windows portability.
    const names=fs.readdirSync(dir).filter(x=>x.normalize('NFC').toUpperCase()===part.toUpperCase());
    if(names.length>1 || (names.length && names[0].normalize('NFC')!==part)) unsafe();
    const actual=names[0] ?? part;
    if (i===parts.length-1) return path.join(dir,actual);
    dir=folder(dir,actual,create);
    if (!dir) return null;
  }
}
function regular(s,links=1n) {
  if (!s?.isFile() || s.isSymbolicLink() || s.nlink!==links) unsafe();
  if (s.size>MAX) fail('Each file can be up to 256 KB.',413);
}
// Check both the opened handle and its directory entry. Never follow linked data.
function snapshot(full,file,stagingLink=null) {
  // Only rollback may inspect a still-linked staging file. Both of the
  // transaction's own names must be present and point to the same file.
  function check(s){
    if(!stagingLink)return regular(s);
    const twin=stat(stagingLink);
    regular(s,2n);
    regular(twin,2n);
    if(stamp(s)!==stamp(twin))unsafe();
  }
  const entry=full && stat(full);
  if(!entry) return null;
  check(entry);
  const fd=fs.openSync(full,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const current=fs.fstatSync(fd,{bigint:true});
    check(current);
    if (stamp(entry)!==stamp(current)) stale(file);
    const bytes=Buffer.alloc(Number(current.size)+1);
    let count=0;
    while(count<bytes.length) {
      const n=fs.readSync(fd,bytes,count,bytes.length-count,null);
      if(!n) break;
      count+=n;
    }
    const end=stat(full);
    if (!end || count!==Number(current.size) || stamp(current)!==stamp(end)) stale(file);
    check(end);
    const text=bytes.toString('utf8',0,count);
    if (!bytes.subarray(0,count).equals(Buffer.from(text))) fail('Use UTF-8 text.');
    checkText(text);
    return {path:file,content:text,size:count,hash:hash(text),version:stamp(current)};
  } finally { fs.closeSync(fd); }
}
function get(files,file) { return snapshot(location(files,file),file); }
function walk(files,dir=files,prefix='',out=[],versions) {
  for(const name of fs.readdirSync(dir)){
    if (name==='.DS_Store' || name==='desktop.ini') continue;
    const file=(prefix+name).normalize('NFC');
    if(file.split('/').length>8 || Buffer.byteLength(file)>160) unsafe();
    segment(name);
    if(stat(path.join(dir,name))?.isDirectory()){
      walk(files,folder(dir,name,false),file+'/',out,versions);
    } else {
      const {hash,size,version}=get(files,nameOf(file)) || stale(file);
      versions?.set(file,{hash,version});
      out.push({path:file,hash,size});
    }
  }
  return out.sort((a,b)=>a.path.localeCompare(b.path));
}

// These are deliberately bounded static checks. They never load imports,
// render HTML, evaluate expressions, run the user's tests or invoke a shell.
function jsSyntax(text,type) {
  const env=process.platform==='win32' ? {SystemRoot:process.env.SystemRoot} : {};
  const result=spawnSync(process.execPath,['--check','--input-type='+type],{
    input:text,env,windowsHide:true,timeout:4000,maxBuffer:1024*1024
  });
  return result.status===0;
}
function markdown(text) {
  let open=null;
  for(const line of text.split(/\r\n?|\n/)) {
    const match=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if(!match) continue;
    const [,marks,rest]=match;
    if(!open) open=marks;
    else if(marks.startsWith(open) && !rest.trim()) open=null;
  }
  return !open;
}
function css(text) {
  const stack=[], pairs={'{':'}','[':']','(':')'};
  let quote='';
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='\\') {i++;continue;}
    if(quote) { if(c===quote) quote='';continue; }
    if(c==='"'||c==="'") {quote=c;continue;}
    if(c==='/' && text[i+1]==='*') {
      const end=text.indexOf('*/',i+2);
      if(end<0) return false;
      i=end+1;
    } else if (pairs[c]) stack.push(pairs[c]);
    else if ('}])'.includes(c) && c!==stack.pop()) return false;
  }
  return !quote && !stack.length;
}
const voidTags=new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
function html(text) {
  const stack=[], lower=text.toLowerCase();
  let tags=0;
  for(let i=0;i<text.length;i++){
    if(text[i]!=='<') continue;
    if(text.startsWith('<!--',i)){
      const end=text.indexOf('-->',i+4);
      if(end<0) return false;
      i=end+2;continue;
    }
    if(!/[a-z!/]/i.test(text[i+1]||'')) continue;
    let end=i+1,quote='';
    for(;end<text.length;end++){
      const c=text[end];
      if(quote) { if(c===quote) quote=''; }
      else if(c==='"'||c==="'") quote=c;
      else if(c==='>') break;
      else if(c==='<') return false;
    }
    if(end===text.length) return false;
    const body=lower.slice(i+1,end);
    i=end;
    if(body.startsWith('!doctype ')) continue;
    const match=/^(\/?)([a-z][\w:.-]*)(?=\s|\/|$)/.exec(body);
    if(!match) return false;
    const [,closing,tag]=match;
    tags++;
    if(closing) {
      if(stack.pop()!==tag) return false;
    } else if(!voidTags.has(tag) && !body.endsWith('/')){
      stack.push(tag);
      if(['script','style','textarea','title'].includes(tag)){
        const close=lower.indexOf('</'+tag,i+1);
        if(close<0) return false;
        i=close-1;
      }
    }
  }
  return !!tags && !stack.length;
}
function rules(input=[]) {
  let items=input;
  if(!Array.isArray(items)){
    if(!input || typeof input!=='object' || Object.keys(input).some(k=>!['contains','excludes'].includes(k) || !Array.isArray(input[k])))
      fail('Use a list of text the file must contain or exclude.');
    items=Object.entries(input).flatMap(([kind,list])=>list.map(text=>({kind,text})));
  }
  if(items.length>24) fail('Choose up to 24 checks.');
  return items.map(check=>{
    if(!['contains','excludes'].includes(check?.kind) || typeof check.text!=='string' ||
       !check.text.trim() || check.text.length>1024 || !check.text.isWellFormed())
      fail('Each check needs a short piece of text to include or exclude.');
    return {kind:check.kind,text:check.text};
  });
}
// Bind integer requirements to the saved preview. On apply, check both
// the current task's requirements and the exact proposed contents again.
function numericChecks(file,fields){
  if(!Array.isArray(fields)||fields.length>80||fields.length&&ext(file)!=='json')
    fail('Use a JSON file for numeric field checks.');
  return fields.map(rule=>{
    if(typeof rule?.field!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(rule.field)||!Number.isSafeInteger(rule.value))
      fail('Choose a field and an exact whole number.');
    return {field:rule.field,value:rule.value};
  });
}
// Matching a requested number is only half the check. Everything outside
// the selected top-level fields must still be there and have the same
// value. Compare parsed keys and strings, but retain exact number tokens
// so that rounding cannot erase a change in an unrelated identifier.
export function onlyRequestedFields(before,after,names){
  if(!names.length)return true;
  try{
    const tokens=new Map(),integers=new Set();
    function document(text){
      const object=JSON.parse(text,(_key,value,context)=>{
        if(typeof value!=='number')return value;
        const spelling=context?.source;
        if(typeof spelling!=='string')throw Error('Missing original number');
        if(!tokens.has(spelling))tokens.set(spelling,Symbol());
        const token=tokens.get(spelling);
        if(Number.isSafeInteger(value)&&/^(?:0|-?[1-9]\d*)$/.test(spelling))integers.add(token);
        return token;
      });
      if(!object||typeof object!=='object'||Array.isArray(object)||!distinctMembers(text,object))
        throw Error('Expected one unambiguous object');
      return object;
    }
    const previous=document(before??'{}'),next=document(after);
    for(const field of new Set(names)){
      if(!Object.hasOwn(next,field))return false;
      const earlier=Object.hasOwn(previous,field)?previous[field]:undefined;
      if(typeof earlier==='string'||typeof earlier==='boolean'){
        if(typeof next[field]!==typeof earlier)return false;
      }else if(!integers.has(next[field]))return false;
      // An existing group of settings is not a single editable number.
      if(Object.hasOwn(previous,field)&&previous[field]!==null&&typeof previous[field]==='object')return false;
      delete previous[field];delete next[field];
    }
    const pending=[[previous,next]];
    while(pending.length){
      const [a,b]=pending.pop();
      if(a===b)continue;
      if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
      const keys=Object.keys(a);
      if(keys.length!==Object.keys(b).length)return false;
      for(const key of keys){
        if(!Object.hasOwn(b,key))return false;
        pending.push([a[key],b[key]]);
      }
    }
    return true;
  }catch{return false}
}
// Preserve both type and exact text. Validate the actual file again under
// the write lock, even if the preview came from an earlier build.
export function matchesRequestedValue(text,requirement,original){
  if(requirement==null)return true;
  if(requirement.kind==='clock'||requirement.kind==='line'){
    return requirement.field===null&&!requirement.unclear&&!requirement.unlocated&&
      typeof original==='string'&&typeof text==='string'&&
      hash(original)===requirement.original&&hash(text)===requirement.expected;
  }
  const {field,value}=requirement;
  if(requirement.kind==='status'){
    if(requirement.unclear||requirement.field!==null||typeof value!=='string')return false;
    try{
      const data=JSON.parse(text);
      return !!data&&typeof data==='object'&&!Array.isArray(data)&&distinctMembers(text,data)&&
        Object.hasOwn(data,'state')&&data.state===value;
    }catch{return false}
  }
  if(requirement.kind==='hour'){
    if(requirement.unclear||!fieldNameForValue.test(field)||!Number.isSafeInteger(value)||value<1||value>12)return false;
    try{
      const data=JSON.parse(text,(_k,v,ctx)=>typeof v==='number'&&!/^[1-9][0-9]?$/.test(ctx?.source??'')?null:v);
      return !!data&&typeof data==='object'&&!Array.isArray(data)&&distinctMembers(text,data)&&
        Object.hasOwn(data,field)&&data[field]===value;
    }catch{return false}
  }
  if(requirement.kind!=null)return false;
  if(requirement.unclear||typeof field!=='string'||!fieldNameForValue.test(field)||
     !['string','boolean'].includes(typeof value))return false;
  try{
    const data=JSON.parse(text);
    return !!data&&typeof data==='object'&&!Array.isArray(data)&&distinctMembers(text,data)&&
      Object.hasOwn(data,field)&&data[field]===value;
  }catch{return false}
}
const fieldNameForValue=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
function limitedFields(numbers,choice){
  if(numbers.length)return numbers.map(n=>n.field);
  if(choice==null)return [];
  if(typeof choice!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(choice))
    fail('Choose a setting before checking the draft.');
  return [choice];
}
function verify(file,text,tests,sample=false,exactChecks=[],original,choice=null,skipScope=false,requiredValue=null) {
  const checks=[];
  const add=(label,ok)=>checks.push({kind:'static',text:'',label,ok});
  add('Contains text',!!text.trim());
  switch(ext(file)){
    case 'json': {
      let valid=true,unique=true;
      try { unique=distinctMembers(text,JSON.parse(text)); } catch { valid=false; }
      add(unique?'Valid JSON':'Remove duplicate JSON keys before saving',valid&&unique);break;
    }
    case 'js': case 'mjs': case 'cjs':
      add('JavaScript syntax only',jsSyntax(text,ext(file)==='cjs'?'commonjs':'module'));break;
    case 'md': case 'markdown': add('Markdown code fences close',markdown(text));break;
    case 'htm': case 'html': add('HTML tags pair up',html(text));break;
    case 'css': add('CSS brackets, strings and comments close',css(text));break;
  }
  for (const t of tests) {
    const yes=t.kind==='contains';
    checks.push({...t,label:(yes?'Contains “':'Excludes “')+t.text+'”',ok:text.includes(t.text)===yes});
  }
  if(exactChecks.length){
    let obj;
    // Prevent rounding a high-precision decimal into the requested integer.
    try{obj=JSON.parse(text,(_key,v,context)=>typeof v==='number'&&
      !/^-?\d+$/.test(context?.source??'')?null:v)}catch{}
    for(const {field,value} of exactChecks){
      const ok=!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.hasOwn(obj,field)&&obj[field]===value;
      checks.push({kind:'number',field,value,label:field+' must equal '+value,ok});
    }
  }
  if(requiredValue!=null&&(choice!==requiredValue.field||!matchesRequestedValue(text,requiredValue,original)))
    checks.push({kind:'static',text:'',label:['clock','hour'].includes(requiredValue.kind)?'Change only the requested time':requiredValue.kind==='line'?'Change only the requested text':'Match the requested value',ok:false});
  const fields=limitedFields(exactChecks,choice);
  // Preserve the existing list of successful checks. An out-of-scope
  // edit is a separate failure, just like an invalid structure.
  if(!skipScope&&!onlyRequestedFields(original,text,fields))
    checks.push({kind:'static',text:'',label:'Keep other settings unchanged',ok:false});
  return sample?[...checks,...registrationChecks(text)]:checks;
}
// One contiguous unified hunk with context. Preserve trailing newline differences.
function difference(file,oldText,newText) {
  const lines=text=>text?.match(/[^\n]*\n|[^\n]+$/g) || [];
  const a=lines(oldText),b=lines(newText);
  let left=0,tail=0;
  while(left<Math.min(a.length,b.length) && a[left]===b[left]) left++;
  while(tail<Math.min(a.length,b.length)-left && a[a.length-1-tail]===b[b.length-1-tail]) tail++;
  const start=Math.max(0,left-3),skip=Math.max(0,tail-3);
  const header=(len)=>(len?start+1:0)+','+(len-skip-start);
  const chunk=(items,prefix)=>items.map(x=>prefix+x+(x.endsWith('\n')?'':'\n\\ No newline at end of file\n')).join('');
  return '--- '+(oldText==null?'/dev/null':'a/'+file)+'\n+++ b/'+file+'\n@@ -'+header(a.length)+' +'+header(b.length)+' @@\n'+
    chunk(a.slice(start,left),' ')+chunk(a.slice(left,a.length-tail),'-')+
    chunk(b.slice(left,b.length-tail),'+')+chunk(b.slice(b.length-tail,b.length-skip),' ');
}

function idOf(value) {
  const id=typeof value==='string'?value:value?.id;
  if(typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id)) fail('Choose an existing preview or receipt.');
  return id;
}
function checkFolder(dir) {
  const s=stat(dir);
  if (!s?.isDirectory() || s.isSymbolicLink() || fs.realpathSync.native(dir)!==dir) unsafe();
}
function project(root,projectId,create=true) {
  if (!(typeof projectId==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(projectId)) &&
      !(Number.isSafeInteger(projectId) && projectId>0)) fail('Choose a valid project.');
  const id=String(projectId);
  segment(id);
  checkFolder(root);
  if (fs.readdirSync(root).some(x=>x!==id && x.toLowerCase()===id.toLowerCase())) unsafe();
  const dir=folder(root,id,create);
  if(!dir)return null;
  const files=folder(dir,'files',create);
  if(!files)return null;
  return {dir,files};
}
const previewLifetime=7*86400000;
function usablePreview(item,key,created){
  return item?.id===key && item.ok===true && typeof item.content==='string' &&
    item.after===hash(item.content) && Number.isSafeInteger(created) &&
    created===item.created && created>0 && created<=Date.now() && Date.now()<created+previewLifetime;
}
function ledgerFile(zone) {
  const ledger=path.join(zone.dir,'ledger.sqlite');
  for (const suffix of ['','-journal','-shm','-wal']) {
    const s=stat(ledger+suffix);
    if (s && (s.isSymbolicLink() || !s.isFile() || s.nlink!==1n)) unsafe();
  }
  return ledger;
}
function transact(zone,run) {
  const db=new DatabaseSync(ledgerFile(zone));
  // One writer owns the project during the last source check, publication and
  // receipt. Do not claim a committed change if readback or the ledger fails.
  const tx={...zone,db};
  try {
    db.exec('PRAGMA busy_timeout=2000; BEGIN IMMEDIATE;'+
      'CREATE TABLE IF NOT EXISTS draft(id TEXT PRIMARY KEY, payload TEXT, created INTEGER);'+
      'CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY, path TEXT, action TEXT, payload TEXT, prior TEXT, version TEXT, undone INTEGER DEFAULT 0)');
    db.exec('SAVEPOINT file_attempt');
    const result=run(tx);
    db.exec('COMMIT');
    return result;
  } catch(error) {
    // Restore the previous copy before releasing the project write lock.
    try {
      const repair=tx.rollback?.();
      if(repair){
        // An exclusive restore changes the file identity. First discard the
        // failed operation, then repair only the previously valid undo record.
        db.exec(db.isTransaction?'ROLLBACK TO file_attempt':'BEGIN IMMEDIATE');
        const {file,prior,restored}=repair;
        const last=db.prepare("SELECT id,payload,version FROM history WHERE path=? AND action!='undo' AND undone=0 ORDER BY rowid DESC LIMIT 1").get(file);
        if(last?.version===prior.version && JSON.parse(last.payload).after===prior.hash){
          const live=get(zone.files,file);
          if(live?.version!==restored.version || live.hash!==prior.hash) stale(file);
          db.prepare('UPDATE history SET version=? WHERE id=?').run(restored.version,last.id);
          db.exec('COMMIT');
        }
      }
    }
    catch { fail('Flux could not verify the restored copy and its receipt. Compare the saved versions before continuing.',409); }
    finally { if(db.isTransaction)try { db.exec('ROLLBACK'); } catch {} }
    if (error.status) throw error;
    fail('Flux could not finish saving the private copy. Check free space and file permissions.',500);
  } finally {
    db.close();
    for (const temp of tx.cleanup||[]) {
      try { fs.unlinkSync(temp); } catch {} // No other file is eligible for cleanup.
    }
  }
}
function checkedSources(files,inputs=[]) {
  if(!Array.isArray(inputs) || inputs.length>32) fail('Choose up to 32 source files.');
  const seen=new Set();
  return inputs.map(item=>{
    const file=nameOf(typeof item==='string'?item:item?.path);
    if(seen.has(file)) fail('Choose each source file once.');
    seen.add(file);
    const source=get(files,file);
    if(!source || (typeof item!=='string' && item.hash!==source.hash)) stale(file);
    return {path:file,hash:source.hash,version:source.version};
  });
}
function publish(tx,file,prior,text,sources=[]) {
  const {dir,files}=tx;
  const temp=()=>path.join(dir,randomUUID()+'.tmp');
  const candidate=temp(),backup=temp();
  const target=location(files,file,true);
  tx.cleanup=[];
  let staged=null;
  if(text!==null){
    fs.writeFileSync(candidate,text,{flag:'wx',mode:0o600,flush:true});
    tx.cleanup.push(candidate);
    // Unsupported volumes must fail before we move an existing private copy.
    if(prior){
      const probe=temp();
      fs.linkSync(candidate,probe);
      tx.cleanup.push(probe);
      fs.unlinkSync(probe);
      tx.cleanup.pop();
    }
    staged=snapshot(candidate,file);
    if(staged?.content!==text) fail('The temporary copy did not match. Check the file again.',409);
  }
  function checkLocation(){
    checkFolder(dir);
    checkFolder(files);
    if(location(files,file)!==target) unsafe();
  }
  checkLocation();
  for(const source of sources){
    const fresh=get(files,source.path);
    if(fresh?.hash!==source.hash || fresh.version!==source.version) stale(source.path);
  }
  const current=snapshot(target,file);
  if(current?.version!==prior?.version || current?.hash!==prior?.hash) stale(file);
  let moved=false,installed=false,linked=false,displaced,result;
  tx.rollback=()=>{
    // If a competing edit prevents restoration, keep the displaced bytes.
    tx.cleanup=tx.cleanup.filter(name=>name!==backup);
    checkLocation();
    if(installed) {
      // Never clobber a concurrent edit, even during rollback.
      const live=snapshot(target,file,linked?candidate:null);
      if(!sameMovedFile(live,staged) || (result&&live.version!==result.version)) unsafe();
      fs.unlinkSync(target);
    }
    if(moved) {
      // A Windows link restriction may have caused the failure. Restore with
      // an exclusive write instead. Never replace a competing edit or link.
      const saved=snapshot(backup,file);
      if(!saved || (displaced&&saved.version!==displaced.version))unsafe();
      checkLocation();
      const fd=fs.openSync(target,'wx',0o600);
      let created;
      try{
        fs.writeFileSync(fd,saved.content);
        fs.fsyncSync(fd);
        const handle=fs.fstatSync(fd,{bigint:true});
        regular(handle);
        created=identity(handle);
      }finally{fs.closeSync(fd)}
      const restored=get(files,file);
      if(restored?.hash!==saved.hash || !restored.version.startsWith(created+'/') ||
         snapshot(backup,file)?.version!==saved.version)unsafe();
      tx.cleanup.push(backup);
      if(sameMovedFile(saved,prior))return {file,prior,restored};
    }
  };
  if(prior) {
    fs.renameSync(target,backup);
    moved=true;
    displaced=snapshot(backup,file);
    if(!sameMovedFile(displaced,prior)) stale(file);
  }
  if(staged) {
    // A link creates the entry exclusively. rename() could overwrite another
    // writer's newly created file on both Windows and macOS.
    fs.linkSync(candidate,target);
    installed=linked=true;
    fs.unlinkSync(candidate);
    linked=false;
    tx.cleanup.pop();
  }
  checkLocation();
  result=snapshot(target,file);
  if (staged ? result?.content!==text || !sameMovedFile(result,staged) : result!==null)
    fail('The saved file did not match the checked version.',409);
  if(moved) tx.cleanup.push(backup);
  return result;
}
// Renames and links can alter ctime. The inode, size, mtime and bytes must match.
function sameMovedFile(a,b) {
  return !!a && a.hash===b.hash && a.version.split('/').slice(0,4).join('/')===b.version.split('/').slice(0,4).join('/');
}
// Derive provenance from the original import, not the current filename,
// project title or caller-supplied flags. Old ledgers have no origin field.
// Only the original seed in an event sample can qualify as a legacy sample.
function origins(tx,rows){
  const first=new Set(),current=new Map(),entries=new Map();
  for(const v of rows){
    let origin='unknown';
    if(v.action==='import'){
      origin=v.origin==='sample'||(!v.origin&&!first.has(v.path)&&tx.legacySample?.(v))?'sample':'import';
    }else if(v.action==='undo'){
      origin=entries.get(v.undoOf)??'unknown';
    }else if(v.action==='apply'){
      origin=v.before===null?'created':current.get(v.path)??'unknown';
    }
    first.add(v.path);
    entries.set(v.id,origin);
    if(v.after===null)current.delete(v.path);
    else current.set(v.path,origin);
  }
  return entries;
}
// Save a small description of the actual write. Never copy arbitrary
// previous text into a receipt. The private history is the only undo store.
function summarizeChange(file,old,saved){
  if(!old)return {kind:'created',beforeSize:0};
  const summary={kind:old.hash===saved.hash?'same':'updated',beforeSize:old.size};
  if(summary.kind==='same')return summary;
  const left=old.content,right=saved.content;
  let pos=0,line=1;
  while(pos<Math.min(left.length,right.length)&&left[pos]===right[pos]){
    if(left[pos]==='\n'||left[pos]==='\r'&&left[pos+1]!=='\n')line++;
    pos++;
  }
  summary.line=line;
  // Only show numbers for an unambiguous single duration with the same name.
  // A decimal rounded by JSON.parse is insufficient evidence.
  function timing(text){
    let entry;
    try{
      const obj=JSON.parse(text,(key,value,ctx)=>{
        if(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=86400000&&
           /^(?:0|[1-9]\d*)$/.test(ctx?.source||'')&&/^[a-zA-Z_][a-zA-Z0-9_]{0,50}(?:Ms|_ms|Milliseconds)$/.test(key))
          entry={field:key,value};
        return value;
      });
      if(entry&&obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===1&&
        Object.hasOwn(obj,entry.field)&&obj[entry.field]===entry.value&&distinctMembers(text,obj))return entry;
    }catch{}
  }
  if(ext(file)==='json'){
    const a=timing(left),b=timing(right);
    if(a&&a.field===b?.field&&a.value!==b.value)summary.time={field:a.field,before:a.value,after:b.value};
  }
  return summary;
}
function receipt(tx,action,file,before,after,checks,extra={}) {
  const value={id:randomUUID(),path:file,action,created:Date.now(),before:before?.hash??null,
    after:after?.hash??null,size:after?.size??0,ok:true,checks:[...checks,{
      kind:'readback',text:'',label:after?'Reopened and verified the exact bytes':'Verified the private copy was removed',ok:true
    }],...extra};
  if(action!=='import'){
    const previous=tx.db.prepare('SELECT payload FROM history WHERE path=? ORDER BY rowid').all(file);
    value.origin=origins(tx,[...previous.map(x=>JSON.parse(x.payload)),value]).get(value.id);
  }
  tx.db.prepare('INSERT INTO history(id,path,action,payload,prior,version) VALUES(?,?,?,?,?,?)')
    .run(value.id,file,action,JSON.stringify(value),before?.content??null,after?.version??null);
  return value;
}

export function createVault(root,{legacySample}={}) {
  if(typeof root!=='string' || !path.isAbsolute(root)) fail('Use an absolute private folder.');
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  if (stat(root).isSymbolicLink()) unsafe();
  const base=fs.realpathSync.native(root);
  const zone=id=>project(base,id);
  const transaction=(id,run)=>transact({...zone(id),legacySample:v=>legacySample?.(id,v)},run);
  return {
    list(id) { return walk(zone(id).files); },
    read(id,file) {
      const value=get(zone(id).files,nameOf(file));
      if(!value) return null;
      const {path,hash,size,content}=value;
      return {path,hash,size,content};
    },
    // A pre-upgrade score is useful only if the original proposal has
    // a matching, checked save. Never reconstruct a missing project to
    // inspect its history, and never read old file contents for this.
    savedProposals(id,confirmNumber,confirmFile) {
      const dir=project(base,id,false);
      if(!dir)return new Map();
      const ledger=ledgerFile(dir);
      if(!stat(ledger))return new Map();
      const db=new DatabaseSync(ledger,{readOnly:true});
      const result=new Map();
      try{
        for(const row of db.prepare("SELECT id,payload FROM history WHERE action='apply'").iterate()){
          let value;
          try{value=JSON.parse(row.payload)}catch{continue}
          const key=value?.proposalId;
          if(typeof key!=='string')continue;
          const team=value.team,c=value.comparison,checks=value.checks;
          const valid=value.id===row.id&&value.action==='apply'&&value.ok===true&&
           (value.savedBy==='you'||value.savedBy==='flux')&&value.manualDifference!==true&&
           team?.matchesFinal===true&&team.final&&team.after===value.after&&/^[a-f0-9]{64}$/.test(value.after)&&
           (!c||(c.matches===true&&!c.edited&&!c.self))&&
           (!c||c.whole===true?confirmFile?.(value)===true:
             typeof c.field==='string'&&confirmNumber?.(value)===true)&&
           Array.isArray(checks)&&checks.length>1&&checks.every(x=>x?.ok===true)&&checks.at(-1).kind==='readback';
          // A proposal is single-use. Conflicting receipts prove nothing.
          result.set(key,valid&&!result.has(key)?team.final:null);
        }
        return result;
      }finally{db.close()}
    },
    // Looking at a draft must not create a ledger or extend its approval.
    // Save takes a fresh write lock and performs its own full verification.
    previewStatus(id,proposal,file,original,content,approval=null) {
      const key=idOf(proposal);
      const db=new DatabaseSync(ledgerFile(zone(id)),{readOnly:true});
      try{
        const row=db.prepare('SELECT payload,created FROM draft WHERE id=?').get(key);
        if(!row)return {issue:'missing'};
        const item=JSON.parse(row.payload);
        if((item?.approval??null)!==approval)return {issue:'changed'};
        if(item?.created===row.created && Number.isSafeInteger(row.created) &&
           Date.now()>=row.created+previewLifetime)return {issue:'expired'};
        if(!usablePreview(item,key,row.created)||item.path!==file||item.before!==original||item.content!==content)
          return {issue:'changed'};
        return {expires:row.created+previewLifetime};
      }finally{db.close()}
    },
    importText(id,{path,content},seed=false) {
      const file=nameOf(path);
      checkText(content);
      return transaction(id,tx=>{
        if(get(tx.files,file)) fail('This file already exists. Preview an edit or choose a new name.',409);
        const saved=publish(tx,file,null,content);
        return receipt(tx,'import',file,null,saved,[],{origin:seed===true?'sample':'import'});
      });
    },
    preview(id,{path,content,checks,sources,sample=false,exactChecks=[],comparison=null,approval=null,choice=null,personal=false,readOnly=false,requiredValue=null}) {
      const file=nameOf(path), tests=rules(checks);
      checkText(content);
      const numbers=numericChecks(file,exactChecks);
      return transaction(id,({files,db})=>{
        const old=get(files,file);
        const own=personal===true&&comparison?.edited===true&&comparison.matches===false;
        // A read-only multi-part request has no authorized edit scope.
        // Keep the draft available for inspection and prohibit any apply.
        // A time request needing clarification has no approved target
        // value. Display it as a read-only draft. apply rejects its stored
        // readOnly flag regardless of any confirmation in the request.
        const paused=readOnly===true&&['clock','target'].includes(requiredValue?.kind)&&requiredValue.unclear;
        const results=verify(file,content,tests,sample,numbers,old?.content,choice,own||readOnly===true,paused?null:requiredValue);
        if(old?.content===content) fail('There are no changes to preview.',409);
        const item={id:randomUUID(),path:file,content,before:old?.hash??null,after:hash(content),
          checks:results,...(comparison?{comparison}:{}),ok:results.every(x=>x.ok),created:Date.now(),sources:checkedSources(files,sources)};
        // Store the bytes, sources and tests separately from editable UI data.
        // Failed candidates can be inspected, but cannot be published.
        db.prepare('DELETE FROM draft WHERE created <= ?').run(item.created-previewLifetime);
        db.prepare('INSERT INTO draft(id,payload,created) VALUES(?,?,?)')
          .run(item.id,JSON.stringify({...item,version:old?.version??null,tests,sample,numbers,approval,choice,own,readOnly,requiredValue}),item.created);
        return {...item,diff:difference(file,old?.content,content)};
      });
    },
    apply(id,proposal,required,comparison=null,acceptDifference=false,savedBy='you',team=null,approval=null,choice=null,personal=false,requiredValue=null) {
      const key=idOf(proposal);
      return transaction(id,tx=>{
        const row=tx.db.prepare('SELECT payload,created FROM draft WHERE id=?').get(key);
        if(!row) fail('Preview unavailable or already applied. Check a new preview.',409);
        const item=JSON.parse(row.payload), file=nameOf(item.path);
        if(item.readOnly)fail('This draft is read-only. Revise the task before saving.',409);
        if(!usablePreview(item,key,row.created))
          fail('This preview expired or has failed checks. Check a new preview.',409);
        if((item.approval??null)!==approval||JSON.stringify(item.comparison??null)!==JSON.stringify(comparison))
          fail('The review changed. Check this draft again.',409);
        if(comparison&&!comparison.matches&&acceptDifference!==true)
          fail('Review the difference before saving your own version.',403);
        const numbers=numericChecks(file,item.numbers??[]);
        if(required!==undefined&&JSON.stringify(numbers)!==JSON.stringify(numericChecks(file,required)))
          fail('The required checks changed. Review a fresh preview.',409);
        // Recheck under the write lock, including older passing previews
        // that predate the limit on unrelated edits.
        if(item.requiredValue!=null&&JSON.stringify(item.requiredValue)!==JSON.stringify(requiredValue))
          fail('The requested value changed. Check a fresh preview.',409);
        if(item.choice!=null&&choice!==item.choice)fail('The requested setting changed. Check a fresh preview.',409);
        const old=get(tx.files,file);
        if((old?.hash??null)!==item.before || (old?.version??null)!==item.version) stale(file);
        const own=item.own===true&&personal===true&&comparison?.edited===true&&comparison.matches===false&&
          savedBy==='you'&&acceptDifference===true&&team?.matchesFinal===false;
        // A preview may flag new access settings for the user to inspect.
        // Even a confirmed difference cannot add them to a status edit.
        if(requiredValue?.kind==='status'&&!onlyRequestedFields(old?.content,item.content,['state']))
          fail('Change only the original status. Keep the rest of the file unchanged.');
        const checks=verify(file,item.content,item.tests,item.sample,numbers,old?.content,choice,own,requiredValue);
        if(!checks.every(x=>x.ok)) fail('A required check failed. Check a new preview.',409);
        tx.db.prepare('DELETE FROM draft WHERE id=?').run(key);
        if(team&&team.after!==item.after)fail('The proposed file changed. Check again before saving.',409);
        const saved=publish(tx,file,old,item.content,item.sources);
        return receipt(tx,'apply',file,old,saved,checks,{proposalId:key,sources:item.sources,savedBy,change:summarizeChange(file,old,saved),...(team?{team}:{}),
          ...(comparison?{comparison,manualDifference:!comparison.matches}:{} )});
      });
    },
    // A matching hash can belong to a different file after a copy or restore.
    // Show the user which actions are available now. Never expose previous
    // contents or filesystem identifiers. The write path rechecks everything.
    overview(id) {
      return transaction(id,tx=>{
        const {db,files}=tx;
        const versions=new Map(),latest=new Set();
        const items=walk(files,files,'',[],versions);
        const prior=db.prepare('SELECT prior FROM history WHERE id=?');
        const rows=db.prepare('SELECT id,path,action,payload,undone,version FROM history ORDER BY rowid DESC').all();
        function state(row,value){
          if(row.undone||row.action==='undo')return 'history';
          if(latest.has(row.path))return 'newer';
          latest.add(row.path);
          if(row.id!==value.id||row.path!==value.path||row.action!==value.action)return 'unverified';
          const current=versions.get(row.path);
          if(!current)return 'missing';
          if(current.hash!==value.after)return 'changed';
          if(current.version!==row.version){
            // Details may change on the same file. Only flag a separate
            // copy if the filesystem reports a different file identity.
            const id=s=>typeof s==='string'&&/^-?\d+\/-?\d+\/-?\d+\/-?\d+\/-?\d+$/.test(s)?
              s.split('/').slice(0,2).join('/'):null;
            const a=id(current.version),b=id(row.version);
            return !a||!b?'unverified':a===b?'saved-again':'different-copy';
          }
          const old=prior.get(row.id).prior;
          return (old===null?null:hash(old))===value.before?'available':'unverified';
        }
        const parsed=rows.map(r=>JSON.parse(r.payload));
        const origin=origins(tx,[...parsed].reverse());
        return {files:items,receipts:rows.map((row,i)=>{
          const value=parsed[i];
          return {...value,origin:origin.get(value.id),undone:!!row.undone,undoState:state(row,value)};
        })};
      });
    },
    receipts(id) {
      return transaction(id,tx=>{
        const rows=tx.db.prepare('SELECT payload,undone FROM history ORDER BY rowid')
          .all().map(row=>({...JSON.parse(row.payload),undone:!!row.undone}));
        const origin=origins(tx,rows);
        return rows.reverse().map(v=>({...v,origin:origin.get(v.id)}));
      });
    },
    undo(id,entry) {
      const key=idOf(entry);
      return transaction(id,tx=>{
        const row=tx.db.prepare("SELECT * FROM history WHERE id=? AND undone=0 AND action!='undo'").get(key);
        if(!row) fail('Receipt unavailable or already undone.',409);
        const original=JSON.parse(row.payload), file=nameOf(original.path);
        const current=get(tx.files,file);
        if(current?.hash!==original.after || current.version!==row.version) stale(file);
        if((row.prior===null?null:hash(row.prior))!==original.before) fail('Cannot verify the previous file.',409);
        const saved=publish(tx,file,current,row.prior);
        tx.db.prepare('UPDATE history SET undone=1 WHERE id=?').run(key);
        if(saved) {
          // Restoring a previous version makes its own receipt usable again.
          const previous=tx.db.prepare("SELECT id,payload FROM history WHERE path=? AND action!='undo' AND undone=0 ORDER BY rowid DESC LIMIT 1").get(file);
          if(previous && JSON.parse(previous.payload).after===saved.hash)
            tx.db.prepare('UPDATE history SET version=? WHERE id=?').run(saved.version,previous.id);
        }
        return receipt(tx,'undo',file,current,saved,[],{undoOf:key});
      });
    }
  };
}
