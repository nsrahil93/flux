// Synthetic files and syntax-only parsing. No providers, accounts or user data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createVault } from '../server/vault.js';

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'flux-vault-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const v=createVault(root);
  const file=name=>path.join(root,'1','files',name);
  const add=(name,content)=>v.importText(1,{path:name,content});
  const edit=(name,content,rest={})=>v.preview(1,{path:name,content,...rest});
  return {v,root,file,add,edit};
}
function denied(fn) { assert.throws(fn,e=>[400,409,413].includes(e.status)); }

test('Import, preview, check, publish and verify a private copy after restart',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const name='Launch notes/roadmap.md';
  assert.deepEqual(v.list(1),[]);
  assert.equal(v.read(1,name),null);
  const initial=add(name,'# Today\n- Plan\n- Check\n');
  assert.deepEqual(v.list(1),[{path:name,hash:initial.after,size:initial.size}]);
  const text='# Today\n- Plan\n- Build\n- Check\n';
  const p=edit(name,text,{checks:[{kind:'contains',text:'- Build'},{kind:'excludes',text:'- Skip'}]});
  assert.equal(p.ok,true);
  assert.equal(p.before,initial.after);
  assert.match(p.diff,/\n\+- Build\n/);
  assert.equal(fs.readFileSync(file(name),'utf8'),'# Today\n- Plan\n- Check\n');
  assert.equal(v.receipts(1).length,1);
  assert.deepEqual(v.list(2),[]);
  denied(()=>v.apply(2,p.id));
  const fresh=createVault(root);
  const r=fresh.apply(1,{...p,path:'injected.txt',content:'forged',after:'forged'});
  assert.equal(r.after,p.after);
  assert.equal(r.path,name);
  assert.equal(r.checks.at(-1).kind,'readback');
  assert.equal(fresh.read(1,name).content,text);
  assert.equal(fs.readFileSync(file(name),'utf8'),text);
  denied(()=>v.apply(1,p.id));
  denied(()=>v.apply(1,{id:r.id}));
  denied(()=>v.undo(2,r));
  assert.equal(v.receipts(1)[0].id,r.id);
  assert.equal(v.receipts(1).length,2);
  assert.equal(fs.existsSync(file('injected.txt')),false);
  assert.equal(fs.readdirSync(path.join(root,'1')).some(x=>x.endsWith('.tmp')),false);
});

test('No stale target, repeated import or no-op can overwrite a private copy',t=>{
  const {v,file,add,edit}=fixture(t);
  const name='plan.md';
  const draft=edit(name,'First version');
  add(name,'Other work');
  denied(()=>v.apply(1,draft));
  denied(()=>add(name,'duplicate'));
  denied(()=>edit(name,'Other work'));
  const p=edit(name,'Second version');
  fs.writeFileSync(file(name),'Changed outside Flux');
  denied(()=>v.apply(1,p));
  assert.equal(v.read(1,name).content,'Changed outside Flux');
  assert.equal(v.receipts(1).length,1);
});

test('Every evidence file is checked at preview and again before writing',t=>{
  const {v,file,add,edit}=fixture(t);
  add('request.txt','Use section 4.');
  add('numbers.txt','42');
  const sources=[v.read(1,'request.txt'),'numbers.txt'];
  const p=edit('summary.md','Section 4 has 42 lines.',{sources});
  assert.equal(p.sources.length,2);
  fs.writeFileSync(file('numbers.txt'),'68');
  assert.throws(()=>v.apply(1,p.id),/numbers.txt changed/);
  assert.equal(v.read(1,'summary.md'),null);
  denied(()=>edit('summary.md','text',{sources:[{path:'request.txt',hash:'forged'}]}));
  denied(()=>edit('summary.md','text',{sources:['missing.txt']}));
  denied(()=>edit('summary.md','text',{sources:['numbers.txt','numbers.txt']}));
});

test('Independent undo restores exact bytes, survives restart, never replays or overwrites edits',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const original='\ufeffFirst\r\nline\r\n';
  const a=add('alpha.txt',original);
  const b=v.apply(1,edit('alpha.txt','Revision A'));
  const c=v.apply(1,edit('beta.txt','Revision B').id);
  denied(()=>v.undo(1,a));
  const restored=createVault(root).undo(1,b.id);
  assert.equal(restored.after,a.after);
  assert.equal(v.read(1,'alpha.txt').content,original);
  assert.equal(v.read(1,'beta.txt').content,'Revision B');
  assert.equal(v.receipts(1).find(x=>x.id===b.id).undone,true);
  denied(()=>v.undo(1,b));
  denied(()=>v.undo(1,restored));
  fs.writeFileSync(file('beta.txt'),'My edit');
  denied(()=>v.undo(1,{...c,after:v.read(1,'beta.txt').hash}));
  assert.equal(v.read(1,'beta.txt').content,'My edit');
  const removed=v.undo(1,a);
  assert.equal(removed.after,null);
  assert.equal(v.read(1,'alpha.txt'),null);
  denied(()=>v.undo(1,a));
});

test('Failed checks cannot be bypassed by changing the client preview',t=>{
  const {v,edit}=fixture(t);
  const p=edit('plan.txt','Review later',{checks:{contains:['Build now'],excludes:['later']}});
  assert.equal(p.ok,false);
  assert.equal(p.checks.filter(c=>!c.ok).length,2);
  denied(()=>v.apply(1,{...p,content:'Build now',ok:true,checks:[]}));
  assert.deepEqual(v.list(1),[]);
  assert.deepEqual(v.receipts(1),[]);
  for(const checks of [{unexpected:[]}, {contains:'text'}, [{kind:'exec',text:'anything'}], [{kind:'contains',text:''}]])
    denied(()=>edit('plan.txt','Try',{checks}));
});

test('Syntax and structural checks catch broken candidates without running project code',t=>{
  const {v,root,edit,add}=fixture(t);
  const marker=path.join(root,'not-executed.txt');
  const code='import fs from "node:fs"; fs.writeFileSync('+JSON.stringify(marker)+',"ran");';
  for(const [name,good,bad] of [
    ['a.js',code,'const = forgotten'],
    ['a.mjs','export const ok = true;','export {'],
    ['a.cjs','module.exports = {ok:true};','const x = [;'],
    ['a.json','{"ok":true}','{"ok":true,}'],
    ['a.md','# Heading\n~~~js\nthing\n~~~','~~~js\nthing\n'],
    ['a.html','<!doctype html><html><body><p title=">">Hi<br></p><script>if(x < 1) {}</script></body></html>','<div><p></div>'],
    ['a.css','a { /* { */ color: red; content: "}"; }','a {color:red;'],
    ['a.txt','Simple text','  ']
  ]) {
    const rejected=edit(name,bad);
    assert.equal(rejected.ok,false,name);
    denied(()=>v.apply(1,rejected));
    const accepted=edit(name,good);
    assert.equal(accepted.ok,true,name);
    assert.equal(v.apply(1,accepted.id).ok,true,name);
  }
  assert.equal(fs.existsSync(marker),false);
  // Import preserves a broken original so the user can ask Flux to repair it.
  add('broken.json','{');
  v.apply(1,edit('broken.json','{}'));
  assert.equal(v.read(1,'broken.json').content,'{}');
});

test('Traversal, aliases, reserved Windows names, hidden files, scripts and binary input fail closed',t=>{
  const {v,add,edit}=fixture(t);
  for (const value of [0,-1,'../other','',[],{},'C:','CON']) denied(()=>v.list(value));
  for (const name of ['../escape.md','x/../escape.md','/tmp/out.txt','C:/dir/file.txt','\\\\server\\x.txt',
    'dir\\file.md','CON.txt','dir /x.md','nul.abc.md','com1.json','LPT².txt','x.md:ads','a. /b.md',
    '.git/foo.md','.env','dir//name.txt','x.bat','x.exe','file.txt\0.js','a/b/c/d/e/f/g/h/i.txt'])
    denied(()=>edit(name,'invalid'));
  for(const value of ['abc\0','\ud800',{},'x'.repeat(256*1024+1)]) denied(()=>add('bad.txt',value));
  add('Docs/Test.md','one');
  denied(()=>add('docs/test.md','two'));
  denied(()=>add('Docs/test.md','two'));
  assert.equal(v.list(1).length,1);
});

test('Links inside the project cannot read, overwrite or undo another file',t=>{
  const {v,root,file,add,edit}=fixture(t);
  add('input.txt','private');
  const outside=path.join(root,'outside');
  fs.mkdirSync(outside);
  const other=path.join(outside,'keep.txt');
  fs.writeFileSync(other,'unchanged');
  fs.symlinkSync(outside,file('alias'),process.platform==='win32'?'junction':'dir');
  denied(()=>v.read(1,'alias/keep.txt'));
  denied(()=>edit('alias/keep.txt','changed'));
  denied(()=>add('alias/new.txt','wrong'));
  denied(()=>v.list(1));
  const proposed=edit('safe.txt','safe');
  fs.linkSync(other,file('safe.txt'));
  denied(()=>v.apply(1,proposed));
  denied(()=>v.read(1,'safe.txt'));
  if(process.platform!=='win32') {
    fs.symlinkSync(other,file('symbolic.txt'));
    denied(()=>v.read(1,'symbolic.txt'));
    denied(()=>add('symbolic.txt','wrong'));
  }
  assert.equal(fs.readFileSync(other,'utf8'),'unchanged');
  assert.equal(fs.existsSync(path.join(outside,'new.txt')),false);
});

test('A publication failure rolls back the moved original and creates no receipt',t=>{
  const {v,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const p=edit('task.txt','changed');
  const link=fs.linkSync;
  let injected=false;
  t.mock.method(fs,'linkSync',function(from,to){
    if(!injected && to.endsWith('task.txt')) {injected=true;throw new Error('test write failure');}
    return link(from,to);
  });
  assert.throws(()=>v.apply(1,p),/could not finish/);
  assert.equal(injected,true);
  assert.equal(fs.readFileSync(file('task.txt'),'utf8'),'original');
  assert.equal(v.receipts(1).length,1);
  assert.equal(v.undo(1,initial).after,null);
});

test('A receipt failure rolls back both an edit and a new file',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const p=edit('task.txt','changed'), q=edit('new.txt','new');
  const db=new DatabaseSync(path.join(root,'1','ledger.sqlite'));
  try {
    db.exec("CREATE TRIGGER force_failure BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT,'synthetic receipt failure'); END;");
  } finally {db.close();}
  assert.throws(()=>v.apply(1,p),/could not finish/);
  assert.throws(()=>v.apply(1,q),/could not finish/);
  assert.equal(fs.readFileSync(file('task.txt'),'utf8'),'original');
  assert.equal(fs.existsSync(file('new.txt')),false);
  assert.equal(v.receipts(1).length,1);
  // Even a receipt failure during undo must permit a later verified undo.
  assert.throws(()=>v.undo(1,initial),/could not finish/);
  assert.equal(v.read(1,'task.txt').content,'original');
  const recovered=new DatabaseSync(path.join(root,'1','ledger.sqlite'));
  try{recovered.exec('DROP TRIGGER force_failure')}finally{recovered.close()}
  assert.equal(createVault(root).undo(1,initial).after,null);
});

test('An unsupported volume fails before displacing an existing private copy',t=>{
  const {v,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const p=edit('task.txt','changed');
  const rename=t.mock.method(fs,'renameSync');
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error('links unsupported'),{code:'ENOTSUP'})});
  assert.throws(()=>v.apply(1,p),/could not finish/);
  assert.equal(rename.mock.callCount(),0);
  assert.equal(fs.readFileSync(file('task.txt'),'utf8'),'original');
  assert.equal(v.receipts(1).length,1);
  assert.equal(v.undo(1,initial).after,null);
});

test('A persistent link denial at the destination restores the private file and preserves the previous undo',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const name='task.txt',initial=add(name,'initial');
  const previous=v.apply(1,edit(name,'original'));
  const p=edit(name,'new');
  const link=fs.linkSync;
  t.mock.method(fs,'linkSync',(from,to)=>{
    if(to.endsWith('task.txt'))throw Object.assign(Error('link denied'),{code:'EPERM'});
    return link(from,to);
  });
  assert.throws(()=>v.apply(1,p),/could not finish/);
  assert.equal(fs.readFileSync(file(name),'utf8'),'original');
  assert.equal(v.receipts(1).length,2);
  t.mock.restoreAll();
  assert.equal(createVault(root).undo(1,previous).after,initial.after);
  assert.equal(v.read(1,name).content,'initial');
  assert.equal(v.undo(1,initial).after,null);
});

test('A sharing violation while unlinking the staged copy rolls back the two known names only',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const link=fs.linkSync,unlink=fs.unlinkSync;
  let candidate,failures=0;
  t.mock.method(fs,'linkSync',(from,to)=>{
    link(from,to);
    if(to.endsWith('.txt'))candidate=from;
  });
  t.mock.method(fs,'unlinkSync',name=>{
    if(name===candidate){
      candidate=null;
      failures++;
      throw Object.assign(Error('sharing violation'),{code:'EBUSY'});
    }
    return unlink(name);
  });
  for(const name of ['task.txt','new.txt']){
    assert.throws(()=>v.apply(1,edit(name,'changed')),/could not finish/);
  }
  assert.equal(failures,2);
  assert.equal(v.read(1,'task.txt').content,'original');
  assert.equal(fs.existsSync(file('new.txt')),false);
  assert.equal(v.receipts(1).length,1);
  assert.equal(fs.readdirSync(path.join(root,'1')).some(x=>x.endsWith('.tmp')),false);
  assert.equal(v.undo(1,initial).after,null);
});

test('A competing file appearing during rollback is never overwritten and displaced bytes survive',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const p=edit('task.txt','changed');
  const link=fs.linkSync;
  t.mock.method(fs,'linkSync',(from,to)=>{
    if(to.endsWith('task.txt'))fs.writeFileSync(to,'competing edit',{flag:'wx'});
    return link(from,to);
  });
  denied(()=>v.apply(1,p));
  assert.equal(fs.readFileSync(file('task.txt'),'utf8'),'competing edit');
  const folder=path.join(root,'1');
  const copies=fs.readdirSync(folder).filter(x=>x.endsWith('.tmp'));
  assert.equal(copies.length,1);
  assert.equal(fs.readFileSync(path.join(folder,copies[0]),'utf8'),'original');
  assert.equal(v.receipts(1).length,1);
  denied(()=>v.undo(1,initial));
});

test('An outside replacement with identical bytes cannot regain undo rights after a failed edit',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const external=path.join(root,'replacement.txt');
  fs.writeFileSync(external,'original');
  fs.renameSync(external,file('task.txt'));
  denied(()=>v.undo(1,initial));
  const p=edit('task.txt','changed');
  const link=fs.linkSync;
  t.mock.method(fs,'linkSync',(from,to)=>{
    if(to.endsWith('task.txt'))throw Error('write denied');
    return link(from,to);
  });
  assert.throws(()=>v.apply(1,p),/could not finish/);
  assert.equal(v.read(1,'task.txt').content,'original');
  denied(()=>v.undo(1,initial));
});

test('A same-byte replacement during restoration cannot take ownership of an old undo receipt',t=>{
  const {v,root,file,add,edit}=fixture(t);
  const initial=add('task.txt','original');
  const external=path.join(root,'replacement.txt');
  fs.writeFileSync(external,'original');
  const p=edit('task.txt','changed');
  const link=fs.linkSync,open=fs.openSync,close=fs.closeSync;
  let restoreFd,replaced=false;
  t.mock.method(fs,'linkSync',(from,to)=>{
    if(to.endsWith('task.txt'))throw Error('write denied');
    return link(from,to);
  });
  t.mock.method(fs,'openSync',(name,flags,...args)=>{
    const fd=open(name,flags,...args);
    if(name.endsWith('task.txt')&&flags==='wx')restoreFd=fd;
    return fd;
  });
  t.mock.method(fs,'closeSync',fd=>{
    close(fd);
    if(fd===restoreFd){
      restoreFd=undefined;
      fs.renameSync(external,file('task.txt'));
      replaced=true;
    }
  });
  denied(()=>v.apply(1,p));
  assert.equal(replaced,true);
  assert.equal(v.read(1,'task.txt').content,'original');
  denied(()=>v.undo(1,initial));
});

test('Ambiguous JSON cannot be applied, including nested and escaped duplicate names',t=>{
 const {v,edit,add}=fixture(t);
 add('policy.json','{"gate":"staff"}');
 for(const text of ['{"gate":"staff","gate":"all"}','{"gate":1,"g\\u0061te":2}',
    '{"a":[{"x":false,"x":true}]}','{"a":0,"a":{"b":2}}','{"__proto__":[],"__proto__":{}}']){
   const pr=edit('policy.json',text);
   assert.ok(!pr.ok&&pr.checks.some(c=>!c.ok&&c.label.includes('duplicate')));
   denied(()=>v.apply(1,pr));
   assert.equal(v.read(1,'policy.json').content,'{"gate":"staff"}');
 }
 for(const doc of [[{a:1},{a:2}],{'a:b':'quote":"value\\','nested':{'a:b':'x:y'}},{'':true},['a:b',0,null]]){
   assert.equal(edit('policy.json',JSON.stringify(doc)).ok,true);
 }
});

test('Exact integers are checked on the intended JSON field and bound to the saved preview',t=>{
  const {v,add,edit,file}=fixture(t);
  const path='config.json',original='{"count":0}',exactChecks=[{field:'count',value:600}];
  add(path,original);
  for(const bad of ['{"count":735}', '{"count":"600"}', '{"count":false}', '{"other":600}',
    '{"deep":{"count":600}}','{"count":600,"count":600}', '{"count":599.99999999999999999}', '{"count":6000}', 'null']){
    const proposal=edit(path,bad,{exactChecks});
    assert.equal(proposal.ok,false,bad);
    denied(()=>v.apply(1,proposal.id));
    assert.equal(fs.readFileSync(file(path),'utf8'),original);
  }
  const old=edit(path,'{"count":735}');
  denied(()=>v.apply(1,old.id,exactChecks));
  const valid=edit(path,'{"count":600}',{exactChecks});
  assert(valid.ok);
  denied(()=>v.apply(1,valid.id,[{field:'count',value:735}]));
  denied(()=>v.apply(1,valid.id,[]));
  for(const fields of [null,[{field:'count',value:Infinity}],[{field:'count',value:'600'}],[{field:'x.y',value:1}]]){
    denied(()=>edit(path,'{"count":600}',{exactChecks:fields}));
  }
  const receipt=v.apply(1,valid.id,exactChecks);
  assert.equal(receipt.checks.find(x=>x.kind==='number').value,600);
  assert(receipt.checks.every(x=>x.ok));
  v.undo(1,receipt.id);assert.equal(fs.readFileSync(file(path),'utf8'),original);
});

test('Only the current receipt is offered. An ordinary undo restores the previous option',t=>{
  const {v,add,edit}=fixture(t),name='Notes/day one.md';
  const start=add(name,'First'),next=v.apply(1,edit(name,'Second'));
  const unrelated=add('Other.md','Separate file');
  const state=receipt=>v.overview(1).receipts.find(r=>r.id===receipt.id).undoState;
  assert.equal(state(next),'available');assert.equal(state(start),'newer');
  assert.equal(state(unrelated),'available');
  const undo=v.undo(1,next.id);
  assert.equal(state(undo),'history');assert.equal(state(next),'history');assert.equal(state(start),'available');
  assert.equal(state(unrelated),'available');
  assert.deepEqual(v.overview(1).files,v.list(1));
});
test('A restored or copied file with identical bytes loses the old undo option before a click',t=>{
  const {v,add,edit,file}=fixture(t),name='Folder/copy.txt';
  add(name,'old private text');
  const current=v.apply(1,edit(name,'new private text'));
  const path=file(name);
  fs.renameSync(path,path+'.old.txt');
  fs.copyFileSync(path+'.old.txt',path);
  const snapshot=v.overview(1);
  assert.equal(snapshot.receipts[0].undoState,'different-copy');
  assert.equal(snapshot.receipts[1].undoState,'newer');
  assert.ok(!/old private text|new private text|"version"|"prior"/.test(JSON.stringify(snapshot)));
  denied(()=>v.undo(1,current.id));
  assert.equal(v.read(1,name).content,'new private text');
  assert.equal(v.receipts(1).length,2);
});
test('Changed or missing files cannot use their receipts. Old previews never authorize undo',t=>{
  const {v,add,file}=fixture(t),name='Project/task.txt';
  const source=add(name,'Approved');
  assert.equal(v.overview(1).receipts[0].undoState,'available');
  fs.writeFileSync(file(name),'Edited after review');
  denied(()=>v.undo(1,source.id));
  assert.equal(v.overview(1).receipts[0].undoState,'changed');
  fs.renameSync(file(name),file('Project/new.txt'));
  assert.equal(v.overview(1).receipts[0].undoState,'missing');
  denied(()=>v.undo(1,source.id));
});
test('Prior bytes must still match before undo is displayed or applied',t=>{
  const {v,root,add,edit}=fixture(t);
  add('task.txt','First');
  const current=v.apply(1,edit('task.txt','Second'));
  const db=new DatabaseSync(path.join(root,'1','ledger.sqlite'));
  try{db.prepare('UPDATE history SET prior=? WHERE id=?').run('Not the prior text',current.id)}finally{db.close()}
  assert.equal(v.overview(1).receipts[0].undoState,'unverified');
  denied(()=>v.undo(1,current.id));
  assert.equal(v.read(1,'task.txt').content,'Second');
});

test('Reopening the same private registration file can restore the exact original after an upgrade',t=>{
  const {v,root,add,edit,file}=fixture(t);
  const name='registration.json',original='{\r\n  "doubleClickMs": 0\r\n}\r\n';
  const old=add(name,original);
  const current=v.apply(1,edit(name,'{"doubleClickMs":505}',{sample:true}));
  const reopened=createVault(root);
  assert.equal(reopened.overview(1).receipts[0].undoState,'available');
  const undone=reopened.undo(1,current.id);
  assert.equal(undone.after,old.after);
  assert.deepEqual(fs.readFileSync(file(name)),Buffer.from(original));
  denied(()=>reopened.undo(1,current.id));
  assert.equal(reopened.receipts(1).length,3);
});

test('Matching text saved again on the same file is distinct from a different copy. Neither can undo',t=>{
  const {v,file,add,edit}=fixture(t),name='sample.txt';
  add(name,'old');
  const receipt=v.apply(1,edit(name,'new'));
  const source=file(name);
  fs.utimesSync(source,1000000000,1000000000);
  assert.equal(v.overview(1).receipts[0].undoState,'saved-again');
  denied(()=>v.undo(1,receipt.id));
  fs.renameSync(source,source+'.old.txt');
  fs.copyFileSync(source+'.old.txt',source);
  assert.equal(v.overview(1).receipts[0].undoState,'different-copy');
  denied(()=>v.undo(1,receipt.id));
  assert.equal(fs.readFileSync(source,'utf8'),'new');
});

test('Saved change summaries use the verified before and after values and survive reopening',t=>{
 const {v,root,add,edit}=fixture(t);
 const name='config.json';
 add(name,'{\n  "delayMs": 0\n}');
 const r=v.apply(1,edit(name,'{\n  "delayMs": 715\n}'));
 assert.deepEqual(r.change.time,{field:'delayMs',before:0,after:715});
 assert.equal(r.change.line,2);
 assert.equal(r.change.kind,'updated');
 assert.equal(r.change.beforeSize,Buffer.byteLength('{\n  "delayMs": 0\n}'));
 assert.deepEqual(createVault(root).overview(1).receipts[0].change,r.change);
 assert.equal(v.undo(1,r.id).after,r.before);
 assert.equal(v.overview(1).receipts[1].undoState,'history');
});
test('A change summary never copies previous text or unrelated private numbers',t=>{
 const {v,add,edit}=fixture(t);
 for(const [index,prior] of [
   '{"account":512345678}', '{"delayMs":512345678}', '{"delayMs":1,"status":"pending"}',
   '{"delayMs":12,"delayMs":13}', '{"delayMs":1.00000000000000001}', '{"delayMs":1e2}',
   '{"differentMs":1}', '{"delayMs":-1}', '{"delayMs":"private old text"}'
 ].entries()){
   const name='value'+index+'.json';add(name,prior);
   const r=v.apply(1,edit(name,'{"delayMs":60}'));
   assert.equal(r.change.time,undefined);
   assert.doesNotMatch(JSON.stringify(r.change),/account|private old text|512345678/);
 }
 const note=v.apply(1,edit('copy.txt','first\nsecond'));
 assert.deepEqual(note.change,{kind:'created',beforeSize:0});
 const updated=v.apply(1,edit('copy.txt','first\nsafer'));
 assert.equal(updated.change.line,2);
 assert.equal(updated.change.time,undefined);
});

test('Scoring never creates a project or ledger to look for a receipt',t=>{
  const {v,root}=fixture(t);
  assert.equal(v.savedProposals(5).size,0);assert(!fs.existsSync(path.join(root,'5')));
  const files=path.join(root,'6','files');fs.mkdirSync(files,{recursive:true});
  assert.equal(v.savedProposals(6).size,0);
  assert.deepEqual(fs.readdirSync(path.join(root,'6')),['files']);
});
test('A preview pins the approval proof beside the file and requires both on Save',t=>{
 const {v,add,edit}=fixture(t);
 add('sample.txt','One');
 const proof='3'.repeat(64),p=edit('sample.txt','Two',{approval:proof});
 assert.equal(v.previewStatus(1,p.id,p.path,p.before,p.content).issue,'changed');
 for(const key of [null,'4'.repeat(64)])denied(()=>v.apply(1,p.id,undefined,null,false,'you',null,key));
 assert.equal(v.read(1,'sample.txt').content,'One');
 const receipt=v.apply(1,p.id,undefined,null,false,'you',null,proof);
 assert.equal(v.read(1,'sample.txt').content,'Two');assert(!JSON.stringify(receipt).includes(proof));
 assert.equal(v.savedProposals(1).get(p.id),null);
});
