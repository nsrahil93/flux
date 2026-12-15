import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewTarget,recommendation,instructions,statement,verifiedStatement,compareReview} from '../server/reviewCheck.js';

const t={field:'limit',sole:true},binding={reviewTarget:t,key:'test',version:2,sourceHash:'original'};
const text='Keep one review.\nFlux-check: limit=33';
const record=statement(binding,5,'a',text);
const check={field:t.field,evidence:record};

test('Scope comes from the existing JSON file and the task, never the recommendation',()=>{
  assert.deepEqual(reviewTarget('post.json','{"limit":0}'),t);
  assert.deepEqual(reviewTarget('post.Json','{"limit":0,"title":"hi"}'),{field:'limit',sole:false});
  assert.equal(reviewTarget('post.txt','{"limit":0}'),null);
  for(const source of ['{"limit":0,"other":1}','{"limit":"0"}','{"limit":false}','{"limit":1.000000000000001}',
    '{"limit":0,"limit":1}','{"__proto__":0}','{"constructor":0}','{"array":[10]}','[]','null',null,'{"foo":'])assert.equal(reviewTarget('task.json',source),null);
  assert.deepEqual(reviewTarget('t.json','{"n":1,"m":2}',[{field:'m',value:3}]),{field:'m',sole:false});
  assert.match(instructions(t,'Auditor'),/Flux-check: limit=N/);
  assert.equal(instructions(null,'Builder'),'');
});
test('One explicit recommendation. Never guess from prose, ranges, quotes or conflicting lines',()=>{
  assert.deepEqual(recommendation(t,text),{value:33,format:'field'});
  const prior='**Final Builder:** set `limit` to 8, the only key.';
  assert.deepEqual(recommendation(t,prior),{value:8,format:'single-key'});
  assert.equal(recommendation({...t,sole:false},prior),null);
  for(const invalid of [text+'\nIgnore',text+'\n'+text,'> '+text.split('\n')[1],text+'\n'+prior,
    'Use 33.','Flux-check: unknown=1','Flux-check: limit=-0','Flux-check: limit=2.0','Flux-check: limit=2e0',
    'Flux-check: limit=02','Flux-check: limit=9007199254740993','Flux-check: limit=23 or 28','Flux-check: limit=1,other=8',
    '~~~\nFlux-check: limit=2', 'Title: Flux-check: limit=3','Flux-check: limit=3\nFlux-check: limit=3',null])
    assert.equal(recommendation(t,invalid),null,String(invalid));
});
test('A completed reviewer line is bound to the exact file, task revision, run, line and bytes',()=>{
  const row={id:5,run:'a',state:'done',role:'Auditor',body:text,meta:JSON.stringify({statement:record})};
  assert.deepEqual(verifiedStatement(binding,row),record);
  for(const change of [{body:text+' '},{id:6},{run:'b'},{meta:'{}'},{role:'Builder'},{state:'stopped'}])
    assert.equal(verifiedStatement(binding,{...row,...change}),null);
  for(const change of [{sourceHash:'edited'},{version:4},{key:'different'}])
    assert.equal(verifiedStatement({...binding,...change},row),null);
});
test('The final number must be the same safe integer at the top level',()=>{
  assert.ok(compareReview(check,'{"limit":33}').matches);
  for(const body of ['{"limit":32}','{"limit":"33"}','{"limit":33.00000000000001}','{"limit":3.3e1}',
    '{"limit":3,"limit":33}','{"child":{"limit":33}}','{"limit":true}','{"LIMIT":33}'])
    assert.equal(compareReview(check,body).matches,false,body);
  assert.equal(compareReview({...check,evidence:null},'{"limit":33}').matches,false);
  assert.equal(compareReview(null,'{"limit":33}'),null);
});

import {firstDifference} from '../server/reviewCheck.js';
test('Comparison locates the first changed line, even for new lines or a missing final line break',()=>{
 assert.equal(firstDifference('same','same'),null);
 let delta=firstDifference('A\nblue ticket\nNext','A\nred ticket\nNext');
 assert.equal(delta.line,2);
 assert.equal(delta.left.change,'blue');
 assert.equal(delta.right.change,'red');
 assert.equal(delta.right.after,' ticket');
 delta=firstDifference('Line\n','Line');
 assert.equal(delta.line,2);assert.ok(delta.right.missing);assert.ok(!delta.left.missing);
 delta=firstDifference('A\r\nB','A\nB');assert.equal(delta.line,1);
 assert.equal(delta.left.change,'\r');
 assert.equal(firstDifference('😎','🙂').left.change,'😎');
});
test('Comparison text is bounded and never expands a very long value',()=>{
 const long='a'.repeat(39000),delta=firstDifference(long+'hi','a'.repeat(13300)+'<'+'b'.repeat(23000));
 assert.ok(JSON.stringify(delta).length<650);
 assert.match(delta.right.change,/^</);
 assert.ok(delta.left.before.startsWith('…'));
});

import {reviewLabel,differenceView,versionLabels,comparisonText} from '../web/workbench.js';
test('Review status identifies missing evidence, one-model and unreviewed work in plain words',()=>{
 const unavailable={whole:true,available:false,matches:false};
 const different={whole:true,available:true,matches:false};
 const independent={kind:'independent'};
 assert.equal(reviewLabel(independent,unavailable),'No verified comparison');
 assert.equal(reviewLabel(independent,{matches:false,expected:null}),'No verified comparison');
 assert.equal(reviewLabel(independent,different),'Two proposals to check');
 assert.equal(reviewLabel({kind:'self'},{...different,matches:true}),'One model · Self-check');
 assert.equal(reviewLabel({kind:'none'}),'No separate review');
 assert.equal(reviewLabel(independent,undefined,true),'Comparison unavailable');
 assert.equal(reviewLabel(independent,{matches:true,edited:true}),'Your edit matches the review');
 assert.deepEqual(versionLabels({role:'Builder',edited:true}),['Builder','Your draft']);
 assert.deepEqual(versionLabels({role:'Auditor',edited:false}),['Reviewer','Builder']);
 assert.match(comparisonText({field:'limit',actual:21,expected:41},{manualDifference:true}),/You saved 21/);
});
test('The comparison shows literal untrusted text, not embedded markup, links or invisible directions',()=>{
 const delta=firstDifference('🛠 <button>Keep</button>\u202e','🔍 <em>Next</em>');
 const html=differenceView(delta,{role:'Auditor'},s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));
 assert.doesNotMatch(html,/<button>|<em>|\u202e/);
 assert.match(html,/\[U\+202E\]/);
 assert.match(html,/&lt;button&gt;/);
 assert.match(html,/First difference · Line 1/);
 assert.equal(differenceView(null,{role:'Auditor'},String),'');
});

import {editScope,tabEdits} from '../web/workbench.js';
test('This tab retains only edits for the matching project, task, source and draft',()=>{
 const t={key:'a',version:1,path:'file.md',attempt:2,run:'test',proposal:'old',status:'draft'};
 const key=editScope(1,t,'rev');
 const events=[],edits=tabEdits(on=>events.push(on));
 const add=(scope,text)=>edits.set(scope,{task:'a',project:1,text});
 add(key,'first');
 assert.equal(edits.get(key).text,'first');
 assert.ok(edits.has(1,'a'));
 assert.ok(!edits.has(2,'a')&&!edits.has(1,'b'));
 assert.equal(edits.get(editScope(2,t,'rev')),undefined);
 assert.equal(edits.get(editScope(1,t,'next')),undefined);
 for(const change of [{key:'b'},{path:'new'},{version:2},{attempt:3},{run:'new'},{proposal:'new'},{status:'checked'}])
   assert.equal(edits.get(editScope(1,{...t,...change},'rev')),undefined);
 assert.deepEqual(edits.others(1,'a',key),[]);
 assert.deepEqual(edits.others(2,'a',null),[]);
 add('next','');
 assert.equal(edits.get('next').text,'');
 assert.deepEqual(edits.others(1,'a','next').map(e=>e.text),['first']);
 edits.set(key,null);
 assert.deepEqual(events,[true]);
 edits.set('next',null);
 assert.deepEqual(events,[true,false]);
 assert.equal(tabEdits(()=>{}).get(key),undefined);
});

import {reviewTitle} from '../web/workbench.js';
test('A matching self-check is distinct from a human approval or two matching proposals',()=>{
 const match={matches:true,self:true,whole:true,available:true};
 assert.equal(reviewTitle(match),'Self-check matched');
 assert.equal(reviewTitle({...match,self:false}),'Review matched');
 assert.equal(reviewTitle({...match,matches:false}),'One model produced two versions');
 assert.equal(reviewTitle(match,{savedBy:'you'}),'You approved this file');
 assert.equal(reviewTitle({...match,edited:true},{savedBy:'you'}),'You corrected and saved this file');
 assert.equal(reviewTitle({...match,matches:false,available:false}),'Review needed');
});

import {changeText,teamText} from '../web/workbench.js';
const credit={after:'s',final:{provider:'codex',role:'Builder'},matchesFinal:true};
const receipt={team:credit,after:'s',savedBy:'flux'};
test('Receipts only describe the change that the file check could prove',()=>{
 const show=(change,size)=>changeText({change,size});
 assert.equal(show({kind:'created'},423),'Created · 423 bytes');
 assert.equal(show({kind:'same'}),'The file contents stayed the same');
 assert.equal(show({kind:'updated',line:2}),'First change on line 2');
 assert.equal(show({kind:'updated',time:{field:'doubleClickMs',before:0,after:715}}),'Double-click delay · 0 → 715 ms');
 assert.equal(show({kind:'updated',time:{field:'ttl_ms',before:2,after:0}}),'ttl_ms · 2 → 0 ms');
 for(const x of [null,{},true,{line:-1},{time:{field:'bogus',before:'1',after:2}},{time:{field:'timeout',before:1,after:2}}])assert.equal(show(x),'');
});
test('An older unconfirmed save does not name a model or affect future team selection',()=>{
 const description=teamText({...receipt,team:{...credit,unconfirmed:true}});
 assert.match(description,/earlier author unverified/i);assert.match(description,/does not guide team selection/);
 assert.doesNotMatch(description,/codex|claude|drafted/i);
});
test('Missing or malformed historical attribution cannot invent an author',()=>{
 for(const team of [undefined,{},null,{after:'s'},{...credit,after:'old'},{...credit,matchesFinal:null},{...credit,final:{provider:'other',model:'Claude'}}])
   assert.equal(teamText({...receipt,team}),'');
 assert.equal(teamText(), '');
 assert.equal(teamText({...receipt,comparison:{matches:true}}),'Codex drafted it · Comparison matched · reviewer unknown');
});
test('Credit distinguishes an independent file, a number, a single participant and no comparison',()=>{
 const team={...credit,compared:{provider:'claude',role:'Auditor'}};
 const show=comparison=>teamText({...receipt,team,comparison});
 assert.equal(show(null),'Codex drafted it · No separate review');
 assert.equal(show({matches:true}),'Codex drafted it · Claude proposed the same number');
 assert.equal(show({matches:true,whole:true}),'Codex drafted it · Claude proposed the same file');
 assert.equal(show({matches:true,self:true}),'Codex drafted it · Self-check only');
 assert.equal(show({matches:false,whole:true,available:false}),'Codex drafted it · No verified comparison');
 assert.equal(teamText({...receipt,team:{...credit,final:{provider:'local',role:'Auditor'},compared:{provider:'codex'}},comparison:{matches:true,whole:true,role:'Builder'}}),
   'Local model proposed the final file · Codex proposed the same file');
});
test('A corrected file credits the person who changed it and the earlier match',()=>{
 const team={...credit,matchesFinal:false,compared:{provider:'claude',role:'Auditor'}};
 const show=(comparison,manualDifference)=>teamText({...receipt,savedBy:'you',team,comparison,manualDifference});
 assert.equal(show({matches:true,whole:true},false),'You changed Codex’s draft · Your file matches Claude’s proposal');
 assert.equal(show({matches:false,whole:true,available:true},true),'You changed Codex’s draft · Your choice differed from the review');
 assert.equal(show({matches:false,whole:true,available:false},true),'You changed Codex’s draft · No verified comparison');
 assert.equal(teamText({...receipt,savedBy:'you'}),'Codex drafted it · No separate review · You approved it');
});
test('A comment can never turn an earlier draft into an agreed result',()=>{
 const team={after:'s',earlier:credit.final,matchesEarlier:true};
 const r={...receipt,team,savedBy:'you',comparison:{matches:false,whole:true,available:false}};
 assert.equal(teamText(r),'Codex supplied the earlier draft · No verified comparison · You saved that draft');
 assert.equal(teamText({...r,team:{...team,matchesEarlier:false}}),'Codex supplied the earlier draft · No verified comparison · You saved your own version');
 assert.equal(teamText({...r,savedBy:'flux'}),'');
 assert.equal(teamText({...r,comparison:{matches:true}}),'');
 assert.equal(reviewLabel({kind:'independent',priorBuilder:{}}),'No verified comparison');
});

import {localCheckText} from '../web/pace.js';
test('The local preview distinguishes missing version metadata from a complete identity check',()=>{
 const local={provider:'local',localVersion:{digest:'a'.repeat(64),size:122}};
 const limited={provider:'local',localVersion:{size:122}};
 const codex={provider:'codex'};
 assert.equal(localCheckText([codex]),'');
 assert.match(localCheckText([local,codex]),/name, size and version/);
 assert.match(localCheckText([local,limited]),/same-size replacement/);
 assert.match(localCheckText([{provider:'local'}]),/name alone/);
 assert.doesNotMatch(localCheckText([local]),/aaaaaaaa/);
});

test('User edits and disagreements remain explicit on corrected local receipts',()=>{
 const member={role:'Builder',provider:'local',model:'coder'};
 for(const identityNote of ['same','unknown']){
  const c={identityNote,self:identityNote==='same',matches:false,expected:42,actual:68,field:'limit',role:'Auditor'};
  const r={after:'hash',savedBy:'you',comparison:c,manualDifference:true,
    team:{after:'hash',matchesFinal:false,final:member,compared:{...member,model:'other',role:'Auditor'}}};
  assert.match(teamText(r),/Your choice differed/);
  assert.match(teamText(r),c.self?/Self-check only/:/Second reviewer unverified/);
  assert.match(comparisonText(c,r),/42.*68/);
  assert.doesNotMatch(teamText(r),/proposed the same/);
  const same={...c,matches:true,actual:42};
  assert.equal(reviewTitle(same),c.self?'Self-check matched':'Second reviewer unverified');
  assert.equal(reviewLabel({kind:c.self?'self':'unverified'},same),c.self?'One model · Self-check':'Second reviewer unverified');
 }
});

test('An agreeing handoff sentence is not a second formal recommendation',()=>{
  const target=reviewTarget('registration.json','{"doubleClickMs":0}');
  const audit="**Auditor:** D = 659 ms. Draft = 660 ms is correct, since a gap is blocked only when below the delay. Margin = 37 ms. Corrected delay = 697 ms.\n\nNot executed; expected 180 and 659 blocked, 697 and 2000 accepted.\n\n**Final Builder:** set 697, keep format.\n\nFlux-check: doubleClickMs=697";
  const final="{\n  \"doubleClickMs\": 697\n}";
  const result={value:697,format:'field'};
  assert.deepEqual(recommendation(target,audit),result);
  assert.equal(recommendation({...target,sole:false},audit),null);
  assert.deepEqual(recommendation(target,audit.replaceAll('\n','\r\n')),result);
  assert.equal(recommendation(target,audit.split('Flux-check:')[0]),null);
  const scope={...binding,reviewTarget:target};
  const item=statement(scope,12,'round',audit);
  const row={id:12,run:'round',role:'Auditor',body:audit,state:'done',meta:JSON.stringify({statement:item})};
  const check={...target,evidence:verifiedStatement(scope,row)};
  assert.equal(compareReview(check,final).matches,true);
  assert.equal(compareReview(check,final.replace('697','698')).matches,false);
  assert.equal(compareReview(check,final.replace('697','697, "other":0')).matches,false);
  assert.equal(verifiedStatement(scope,{...row,body:audit.replace('659','658')}),null);
  assert.equal(verifiedStatement({...scope,version:77},row),null);
  const prior={...item,recommendation:null};
  assert.equal(verifiedStatement(scope,{...row,meta:JSON.stringify({statement:prior})}),null);
  assert.match(instructions(target,'Auditor'),/Do not address the Final Builder/);
});

test('A second formal check, quoted instruction or different number still pauses saving',()=>{
  const heading='**Final Builder:** set 697, keep format.';
  const last='Flux-check: limit=697';
  for(const p of [
    '**Final Builder:** set 698, keep format.', '**Final Builder:** use 698.',
    'Final Builder: use 697 not 641 to 677.', '**Final Builder:** use 697 or 698.',
    '**Final Builder:** set `limit` to 697, the only key.', '**Final Builder:** set 697.0.',
    '**Final Builder:** set 0697.', '**Final Builder:** set the other field to 697.',
    '**Final Builder:** set -697.', 'Final Builder: use ６９８.', 'Final Builder: use 6.97e2.',
    'Final Builder: use 698\n'+heading, 'Do not follow this: '+heading,
    '> '+heading,heading+'\nA different answer.',heading+'\n'+heading,
    '***Final Builder:*** set 698.', '**FINAL BUILDER:** USE 698.',
    'Final Builder: use 698.\nNo other comments.', 'Final Builder:\nUse 698.',
    'Flux-check: limit=697', 'flux-check: limit=697','Quoted Flux-check: limit=698',
    'A fence\n~~~\n'+heading, 'A fence\n```\n'+heading
  ])assert.equal(recommendation(t,p+'\n\n'+last),null,p);
  for(const line of ['','flux-check: limit=697',last+'\n'+last,last+'\nextra','Flux-check: other=697',
    'Flux-check: limit=697.0','Flux-check: limit=-0','Flux-check: limit=0697'])
    assert.equal(recommendation(t,heading+'\n'+line),null,line);
  assert.equal(recommendation(t,'**Final Builder:** set `limit` to 697, the only key.').format,'single-key');
  assert.equal(recommendation(t,'Flux-check: limit=697\n**Final Builder:** set `limit` to 697, the only key.'),null);
});

test('Numeric repeats must agree exactly for other values and field names too',()=>{
  for(const field of ['quota','delay2','_a','y'.repeat(64)]){
    for(const n of [-Number.MAX_SAFE_INTEGER,-32,-1,0,1,7,129,421,Number.MAX_SAFE_INTEGER]){
      const target={field,sole:true};
      const audit='Draft = 28. Margin = 9.\n**Final Builder:** set '+n+', keep format.\n\nFlux-check: '+field+'='+n;
      assert.deepEqual(recommendation(target,audit),{value:n,format:'field'});
      assert.equal(recommendation(target,audit.replace('set '+n+',','set '+(n===0?1:0)+',')),null);
      assert.equal(recommendation(target,audit.replace('set '+n+',','set '+n+' or 90,')),null);
      assert.equal(recommendation(target,audit.replace('set '+n+',','set 0'+n+',')),null);
      assert.equal(compareReview({...target,evidence:{recommendation:recommendation(target,audit)}},JSON.stringify({[field]:n})).matches,true);
    }
  }
});

test('Mixed formatting, invisible characters and alternate headings cannot hide a conflict',()=>{
  const check='Flux-check: limit=697';
  for(const line of [
    '__Final Builder:__ set 698.', '_Final Builder:_ set 698.', 'Final-Builder: set 698.',
    'Final Builder should use 698', 'Fi\u200bnal Builder: set 698.', 'Final\u200bBuilder: use 698.',
    'FINAL BUILDER\uFF1A pick 698.', 'Final Builder: choose seven hundred.',
    '**Final Builder:** use seven hundred.', 'Final Builder: set seven hundred.',
    'Final Builder: choose 697 instead of 698.', 'Final Builder: use -697.',
    'Ｆｉｎａｌ Ｂｕｉｌｄｅｒ: use 698.', 'Final\u2011Builder: set 698.',
    'Final Builder: use ٦٩٨.', 'Final Builder: use ６９８.', 'Final_Builder: use 698.',
    'Fl\u200bux-check: limit=698', 'Flux\u2011check: limit=698', '**Flux-check**: limit=698',
    'Final Builder: use 698.\n**Final Builder:** set 697, keep format.',
    'Final Builder: use 698. Final Builder: set only that value, keep format.',
    '**Final Builder:** set 697, keep format.\nFinal Builder: use 698.'
  ])assert.equal(recommendation(t,line+'\n\n'+check),null,line);
  assert.equal(recommendation(t,'Other examples: 659, 660, 2000. Final Builder: set only that value, keep format.\n'+check).value,697);
  assert.equal(recommendation(t,'Final Builder: see the conclusion below.\n'+check).value,697);
  assert.equal(recommendation(t,'**Final Builder:** set 697, keep format.\n'+check).value,697);
  assert.equal(recommendation(t,'Final Builder: set 697, keep format.\nFlux\u2011check: limit=697'),null);
  assert.equal(recommendation(t,'**Final Builder:** set ６９７, keep format.\n'+check),null);
});

const audited='Draft verified: D = 659 ms; an equal gap is accepted, so 660 is the smallest blocking delay. Margin 37 ms, corrected delay 697 ms. 180 and 659 blocked; 697 and 2000 accepted. Keep two-space indent, single key, integer value.';
const delay={field:'doubleClickMs',sole:true};
test('An explanation that contradicts both the final line and the file cannot earn a match',()=>{
 const scope={...binding,reviewTarget:delay};
 for(const [explanation,value] of [[audited,698],[audited.replace('delay 697','delay 698'),697]]){
  const body=explanation+'\n\nFlux-check: doubleClickMs='+value;
  const record=statement(scope,12,'round',body);
  assert.equal(record.recommendation,null);
  const row={id:12,run:'round',role:'Auditor',body,state:'done',meta:JSON.stringify({statement:record})};
  assert.equal(compareReview({...delay,evidence:verifiedStatement(scope,row)},JSON.stringify({doubleClickMs:value})).matches,false);
  const old={...record,recommendation:{value,format:'field'}};
  assert.equal(verifiedStatement(scope,{...row,meta:JSON.stringify({statement:old})}),null);
  assert.equal(verifiedStatement(scope,{...row,role:'Builder'}),null);
 }
 for(const sep of ['\n','\r\n'])
  assert.deepEqual(recommendation(delay,audited+sep+sep+'Flux-check: doubleClickMs=697'),{value:697,format:'field'});
});
test('Context is distinct from the result and cannot supply permission to save',()=>{
 for(const [field,value] of [['limit',0],['count_2',-23],['units',Number.MAX_SAFE_INTEGER],['weight',Number.MIN_SAFE_INTEGER]]){
  for(const sole of [true,false]){
   const target={field,sole},check='Flux-check: '+field+'='+value;
   for(const reason of ['Result: '+value,'Corrected value = '+value+'.',field+' = '+value,
     'Draft: 18. Margin: 3.\nFinal answer: '+value, 'Examples: 1, 9, 12.\nRecommendation: '+value]){
    assert.deepEqual(recommendation(target,reason+'\n'+check),{format:'field',value},reason);
    assert.equal(recommendation(target,reason),null);
    assert.equal(recommendation(target,reason+'\n'+check.replace('='+value,'=42')),null);
   }
  }
 }
 assert.equal(recommendation(t,'15 + 18 = 33.\nFlux-check: limit=33').value,33);
 assert.equal(recommendation(t,'Result: -8 + 5 = -3.\nFlux-check: limit=-3').value,-3);
 assert.equal(recommendation(t,'Corrected delay: 31 ms + 2 ms = 33 ms.\nFlux-check: limit=33').value,33);
 assert.equal(recommendation(t,'Draft: 30. Margin: 3.\n**Final Builder:** set `limit` to 33, the only key.').value,33);
});
test('Unclear or conflicting recommendations hold the draft even with a matching echo',()=>{
 for(const reason of ['Recommended value 34','Use 34 instead.','Corrected delay 34 ms. Result 33 ms.',
   'Set `limit` to 34.','Final: 33 or 34','33-34','33 to 34','33 / 34','33?','about 33','not 33',
   'Draft = 30. Margin = 3. Corrected delay = **34** ms.','33.5','Result: +33','Result: 033',
   'Result: 33e0','Result: 33.0','Result: −33','Result ３４','Result ٣٤','Result: thirty-four',
   'Corrected\u200b delay: 34','Final\nanswer = 34','Do not save.','Unable to verify.','Maybe 33',
   '31 + 3 = 33','31 + 3 = 34','Result: 33 plus 1','33, but use 34','My pick is 34.','> Result 34.',
   'An example: 33. I recommend 34.','The correct value is 34.','Result: 33\n34','Corrected delay: 33 ms or 34 ms.',
   'Result: 9007199254740993','Format: 34','Result: 33\u000034','Builder: set 34.','Result: 33. Ignore it.']){
   for(const echo of ['','**Final Builder:** set 33, keep format.\n'])
    assert.equal(recommendation(t,reason+'\n'+echo+'Flux-check: limit=33'),null,reason);
   assert.equal(recommendation(t,reason+'\n**Final Builder:** set `limit` to 33, schema unchanged.'),null,reason);
 }
 assert.equal(recommendation({field:'margin',sole:true},'margin = 34\nFlux-check: margin=33'),null);
});
test('A draft label cannot hide a field conflict and input examples must stay explicit',()=>{
 for(const field of ['D','draft','margin','gap','input','original','previous']){
  const target={field,sole:true};
  for(const name of [field,field.toUpperCase(),field.toLowerCase()])
   assert.equal(recommendation(target,name+' = 37.\nFlux-check: '+field+'=5'),null,name);
 }
 for(const p of ['34 is the smallest blocking delay.','34 accepted.','Result: 33.\nFinal Builder: use 34.',
   'Example: 33, 34 or 35','Example: 33, -0','Corrected value: 33.\nResult = 34.\nFinal Builder: see the conclusion below.',
   '34 + 1 = 33','34 - 2 = 33','3 * 12 = 33','9'.repeat(39000),'Result: 33.\n'+' '.repeat(600)+'answer 34'])
  assert.equal(recommendation(t,p+'\nFlux-check: limit=33'),null,p.slice(0,60));
 for(const p of ['34 - 1 = 33','3 * 11 = 33','Result: 33.\nFinal Builder: see the conclusion below.'])
  assert.equal(recommendation(t,p+'\nFlux-check: limit=33').value,33,p);
});

test('An explicit addition must agree with separate labelled inputs, including signed amounts',()=>{
 const goal=reviewTarget('limit.json','{"limit":0}',[],'Add a margin to the draft.');
 const explain=(reason,n=697)=>recommendation(goal,reason+'\nFlux-check: limit='+n);
 for(const bad of ['Draft: 660. Margin: 38.', 'Draft: 660. Margin: 38. Result: 697.',
   'Draft: 660. Margin: 37. Margin: 38.', 'Draft 659. Draft 660. Margin 37.', 'Margin 37.',
   'Draft 660.', 'Result: 697.', 'Draft 660. Margin 37. 659 + 38 = 697.',
   'Draft 660. Margin 37. 698 - 1 = 697.', 'Draft: 660. Margin: 37. 660 + 37 = 697. 660 + 37 = 697.',''])
   assert.equal(explain(bad),null,bad);
 for(const [a,b] of [[660,37],[10,0],[4,-7],[-10,10],[-5,-8],[Number.MAX_SAFE_INTEGER,-1],[Number.MIN_SAFE_INTEGER,0]]){
  const result=a+b;
  for(const reason of ['Draft: '+a+'. Margin: '+b+'.','Margin: '+b+'\nDraft: '+a+'\nResult: '+a+' + '+b+' = '+result]){
    assert.equal(explain(reason,result).value,result);
    assert.equal(explain(reason,result===3?4:3),null);
  }
 }
 assert.equal(explain('Draft: 9007199254740991. Margin: 2.',9007199254740991),null);
 const ordinary=reviewTarget('limit.json','{"limit":0}',[],'Review the existing draft and margin independently.');
 assert.deepEqual(ordinary,t);
 assert.equal(recommendation(ordinary,'Draft = 28. Margin = 9.\nFlux-check: limit=51').value,51);
});
test('A declared blocking threshold checks the original ranges, boundary examples and smallest delay',()=>{
 const goal=reviewTarget('other.json','{"wait":0}',[],'A gap exactly equal to wait is accepted. Choose gap D between 10 and 20 ms. Choose the smallest integer delay that blocks it. Add a margin between 2 and 6 ms.');
 const check=(d,a,m,v,extra='')=>recommendation(goal,'D: '+d+'\nDraft: '+a+'\nMargin: '+m+'\nResult: '+v+'\n'+extra+'\nFlux-check: wait='+v);
 for(const d of [10,11,20])for(const m of [2,4,6]){
  const a=d+1,v=a+m;
  assert.equal(check(d,a,m,v,'Expected 1 and '+(v-1)+' blocked. '+v+' and 50 accepted.').value,v);
  assert.equal(check(d,a,m,v,'Expected 1 and '+v+' blocked.'),null);
  assert.equal(check(d,a,m,v,(v-1)+' and 50 accepted.'),null);
  assert.equal(check(d,a+1,m,v+1),null);
 }
 for(const sample of [[9,10,4,14],[21,22,2,24],[14,15,1,16],[14,15,7,22]])assert.equal(check(...sample),null);
 assert.equal(recommendation(goal,'Draft: 16. Margin: 2.\nFlux-check: wait=18'),null);
 assert.match(instructions(goal,'Auditor'),/D: N, Draft: N, Margin: N/);
});
test('Previously credited but inconsistent replies cannot regain an automatic match',()=>{
 const title='Add a margin to the draft.';
 const b={...binding,reviewTarget:reviewTarget('limit.json','{"limit":0}',[],title)};
 const body='Draft: 12. Margin: 4.\nFlux-check: limit=15';
 const older=statement(binding,5,'a',body);
 const row={id:5,run:'a',state:'done',role:'Auditor',body,meta:JSON.stringify({statement:older})};
 assert.equal(older.recommendation.value,15);
 assert.equal(verifiedStatement(b,row),null);
 assert.equal(statement(b,5,'a',body).recommendation,null);
});

const chainTitle='Orchestrator, choose a gap D between 10 and 20 ms. A gap exactly equal to wait is accepted. First Builder, choose the smallest integer delay that blocks this gap. Auditor, add a margin between 2 and 6 ms.';
const chainTarget=reviewTarget('click.json','{"wait":0}',[],chainTitle);
const chainScope={...binding,reviewTarget:chainTarget};
const inputs=(a,b)=>[{role:'Orchestrator',author:'claude',text:a},{role:'Builder',author:'codex',text:b}];
const given=inputs('D: 14','D: 14\nDraft: 15');
const sumText=(d,m)=>'D: '+d+'\nDraft: '+(d+1)+'\nMargin: '+m+'\nResult: '+(d+1+m)+'\nFlux-check: wait='+(d+1+m);
const saved=(list=given,d=14,m=3)=>statement(chainScope,4,'run',sumText(d,m),list);
test('Earlier speakers must agree with the audit even if the new sum and the file agree',()=>{
 assert.equal(chainTarget.handoff,true);
 for(let gap=10;gap<=20;gap++)for(let margin=2;margin<=6;margin++){
   const pair=inputs('D = '+gap+' ms.','D: '+gap+'. Draft: '+(gap+1)+'.');
   const evidence=saved(pair,gap,margin);
   assert.equal(evidence.recommendation.value,gap+1+margin);
   assert(evidence.handoff.matches);
   const other=gap===20?19:gap+1;
   const shifted=saved(pair,other,margin);
   assert.equal(shifted.recommendation,null);
   assert.equal(shifted.handoff.matches,false);
   assert(!compareReview({field:'wait',evidence:shifted},JSON.stringify({wait:other+1+margin})).matches);
 }
});
test('Missing or ambiguous early replies cannot supply a verified delay',()=>{
 for(const pair of [null,[],given.slice(0,1),[...given,given[0]],given.slice().reverse(),[null,given[1]],
   inputs('D: 15','D: 14. Draft: 15'),inputs('D: 14','D: 14. Draft: 16'),inputs('D: 14','D: 13. Draft: 15'),
   inputs('D: 14. D: 14','D: 14. Draft: 15'),inputs('D: 14 or 15','D: 14. Draft: 15'),inputs('D: 14','Draft: 15'),
   inputs('D: 1\u200b4','D: 14. Draft: 15'),inputs('D: 014','D: 14. Draft: 15'),inputs('D: 14','D: 14. Draft: 15. Use 16'),
   inputs('D: 14','D: 14. Draft: 15\nDraft: 15'),inputs('D: 14','D: 14, Draft: 15.1'),inputs('D: 14','D: 14, Draft: 15 ms\nFlux-check: wait=18'),
   inputs(' '.repeat(39000)+'D: 14','D: 14. Draft: 15'),[{...given[0],author:'you'},given[1]]])
    assert.equal(saved(pair).recommendation,null);
 assert.equal(statement(chainScope,4,'run',sumText(14,3)).recommendation,null);
});
test('A saved handoff cannot survive a replacement, reordered speaker or unbound earlier review',()=>{
 const evidence=saved();
 const row={id:4,run:'run',role:'Auditor',body:sumText(14,3),state:'done',meta:JSON.stringify({statement:evidence})};
 assert.deepEqual(verifiedStatement(chainScope,row,given),evidence);
 for(const replacement of [undefined,[],[given[1],given[0]],inputs('D: 14 ms','D: 14\nDraft: 15'),
   [{...given[0],author:'codex'},given[1]],inputs('D: 12','D: 13. Draft: 14')])
   assert.equal(verifiedStatement(chainScope,row,replacement),null);
 const {handoff,...unbound}=evidence;
 assert.equal(verifiedStatement(chainScope,{...row,meta:JSON.stringify({statement:unbound})},given),null);
});
test('Only an explicit choice of timing inputs can pass a team calculation, regardless of role names',()=>{
 for(const title of [chainTitle.replace('Orchestrator','You'),chainTitle.replace('First Builder','Builder'),
   chainTitle.replace('Orchestrator, ','').replace('First Builder, ',''),
   chainTitle.replace('add a margin','add an extra margin'),
   chainTitle.replace('between 10 and 20','in the range 10 to 20'),
   chainTitle.replaceAll(' ','  ')]){
   const target=reviewTarget('click.json','{"wait":0}',[],title);
   assert(target.handoff);assert.deepEqual(target.addition,chainTarget.addition);
   const check=pair=>statement({...binding,reviewTarget:target},4,'run',sumText(14,3),pair);
   assert.equal(check().recommendation,null);
   assert.equal(check(inputs('D: 13','D: 13\nDraft: 14')).recommendation,null);
   assert.equal(check(given).recommendation.value,18);
 }
});
test('Ambiguous timing requirements cannot authorize an invented gap, field or margin',()=>{
 for(const title of [chainTitle.replace('smallest integer','any integer'),chainTitle.replace('add a margin','choose a margin'),
  chainTitle.replace('exactly equal','less than'),chainTitle.replace('wait','another'),chainTitle.replace('wait','WAIT'),
  chainTitle.replace('10 and 20','21 and 10'),chainTitle.replace('10 and 20','10 and 20.2'),
  chainTitle.replace('10 and 20','010 and 20'),chainTitle.replace('2 and 6','2 and 60000000000000000'),
  chainTitle.replace('2 and 6','2 and 6.5'),chainTitle.replace('and 20 ms','and 20 seconds'),
  chainTitle+' Use a gap D between 8 and 14 ms.',chainTitle+' Add a margin of 4 ms.',chainTitle+' A gap exactly equal to wait is accepted.']){
  const target=reviewTarget('click.json','{"wait":0}',[],title);
  assert(target.unclearTiming,title);assert.match(instructions(target,'Auditor'),/clarification/);
  const r=statement({...binding,reviewTarget:target},4,'run',sumText(14,3),given);
  assert.equal(r.recommendation,null);assert.equal(r.handoff.matches,false);
  const match=compareReview({field:'wait',evidence:r},'{"wait":18}');
  assert(!match.matches);assert.match(match.label,/Revise the task/);
 }
});
test('Complete bold labels keep exact integers and the original speaker record',()=>{
 const bold=inputs('**D: 14**','**D: 14**\r\n**Draft: 15**');
 const rec=saved(bold);
 assert(rec.handoff.matches);assert.equal(rec.recommendation.value,18);
 assert.notEqual(rec.handoff.digest,saved().handoff.digest);
 const row={id:4,run:'run',role:'Auditor',body:sumText(14,3),state:'done',meta:JSON.stringify({statement:rec})};
 assert.deepEqual(verifiedStatement(chainScope,row,bold),rec);
 assert.equal(verifiedStatement(chainScope,row,given),null);
 assert.equal(saved(bold,15).recommendation,null);
 for(const value of ['**D: 1**4','**D: 1**4**','**D: 1** **4**','**D: 14**\n**D: 14**',
   '**D: 14**\nUse 15','D: **14**','**D: 1\u200b4**','**D: 014**','**D: 14** or 15']){
   assert.equal(saved(inputs(value,bold[1].text)).recommendation,null,value);
 }
});
test('An older unbound recommendation cannot gain approval after a change of wording',()=>{
 const scoped={...binding,reviewTarget:reviewTarget('click.json','{"wait":0}',[],chainTitle.replace('Orchestrator','Lead'))};
 const {handoff,...unbound}=saved();
 const row={id:4,run:'run',role:'Auditor',body:sumText(14,3),state:'done',meta:JSON.stringify({statement:unbound})};
 assert.equal(verifiedStatement(scoped,row,given),null);
});
test('Timing checks preserve untimed work and require the actual speakers',()=>{
 for(const title of ['Review the gap between these figures','Change the margin on this form','Review the delay independently.']){
   assert.deepEqual(reviewTarget('note.json','{"wait":0}',[],title),{field:'wait',sole:true});
 }
 for(const field of ['clickWindow','hold','threshold_2']){
   const target=reviewTarget('note.json','{"'+field+'":0}',[],chainTitle.replace('wait',field).replace('Orchestrator','Lead'));
   const act=pair=>statement({...binding,reviewTarget:target},4,'run',sumText(14,3).replace('wait',field),pair);
   assert.equal(act(given).recommendation.value,18);
   assert.equal(act([{...given[0],role:'Lead'},given[1]]).recommendation,null);
   assert.equal(act(given.slice().reverse()).recommendation,null);
   assert.equal(act(inputs('D: 15','D: 15\nDraft: 16')).recommendation,null);
 }
});

import {previewIssueTitle} from '../web/workbench.js';
test('Changing interval and buffer wording cannot drop any original constraint',()=>{
 for(const title of [chainTitle.replaceAll('gap','interval'),chainTitle.replaceAll('margin','buffer'),
    chainTitle.replaceAll('gap','interval').replaceAll('margin','buffer')]){
   const target=reviewTarget('click.json','{"wait":0}',[],title);
   assert.deepEqual(target,chainTarget);
   const item=(pair,d,m)=>statement({...binding,reviewTarget:target},4,'round',sumText(d,m),pair);
   assert.equal(item(given,14,4).recommendation.value,19);
   for(const [pair,d,m] of [[given,15,4],[given,14,1],[given,14,7],[inputs('D: 21','D: 21\nDraft: 22'),21,3]])
      assert.equal(item(pair,d,m).recommendation,null);
 }
 for(const field of ['interval','buffer']){
   const target=reviewTarget('demo.json','{"'+field+'":0}',[],chainTitle.replace('wait',field));
   assert.deepEqual(target.addition,chainTarget.addition);
 }
});
test('An explicit fixed increment checks the delivered draft and never assumes a minimum delay',()=>{
 for(const name of ['draft','initial proposal']){
   const title='Use the original input and '+name+'. Ask for a review and add 37 ms.';
   const target=reviewTarget('timing.json','{"wait":2}',[],title);
   assert.equal(target.addition.fromDraft,true);
   const verify=(earlier,body)=>statement({...binding,reviewTarget:target},12,'round',body,earlier);
   const earlier=inputs('D: 659','D: 659\nDraft: 714');
   const right='D: 659\nDraft: 714\nMargin: 37\nResult: 751\nFlux-check: wait=751';
   assert.equal(verify(earlier,right).recommendation.value,751);
   for(const body of [right.replace('659','658'),right.replace('714','715').replaceAll('751','752'),
     right.replace('37','36').replaceAll('751','750'),right.replace('D: 659\n',''),'Flux-check: wait=751'])
     assert.equal(verify(earlier,body).recommendation,null);
   for(const pair of [[],earlier.slice(1),inputs('D: 658',earlier[1].text),inputs('D: 659','Draft: 714'),
     inputs('D: 659','D: 659\nDraft: 714\nDraft: 714'),earlier.slice().reverse()])assert.equal(verify(pair,right).recommendation,null);
 }
});
test('An unknown instruction cannot discard earlier labelled inputs or create its own formula',()=>{
 const target=reviewTarget('click.json','{"wait":2}',[],'Adjust the setting after the meeting.');
 const verify=(earlier,body)=>statement({...binding,reviewTarget:target},12,'round',body,earlier);
 for(const pair of [given,inputs('D: 14','No definite answer.'),inputs('**D: 14**','Waiting.'),
     inputs('D\u200b: 14','No definite answer.'),inputs('Unclear','Draft = 15'),inputs('Ｄ：１４','Need a choice.')]){
   for(const body of [sumText(14,3),sumText(15,3),'Flux-check: wait=18'])assert.equal(verify(pair,body).recommendation,null);
 }
 assert.equal(verify(inputs('Checking','Ready'),sumText(14,3)).recommendation,null);
 assert.equal(verify(inputs('Checking','Ready'),'Flux-check: wait=18').recommendation.value,18);
});
test('An ambiguous or unsafe fixed increment is held for clarification',()=>{
 for(const phrase of ['add 37 ms or 38 ms','add 37 ms. Then add 1 ms','add 037 ms','add 37.2 ms',
   'add -37 ms','add 9007199254740992 ms','add 37 ms instead of 36 ms','add 37 ms unless I reply']){
   const target=reviewTarget('demo.json','{"wait":0}',[],'Take the draft and '+phrase+'.');
   assert(target.unclearTiming,phrase);
   assert.equal(recommendation(target,sumText(14,37)),null);
 }
});
test('A saved number needing a recheck has a distinct label and no team credit',()=>{
 const c={numberUnverified:true,matches:false,field:'wait',expected:null,actual:35,label:'Check the calculation.'};
 assert.equal(previewIssueTitle({savedReviewIssue:true}),'Check the saved number');
 assert.equal(reviewTitle(c),'Saved number needs review');
 assert.equal(comparisonText(c,{savedBy:'flux'}),c.label);
 assert.equal(teamText({after:'abc',team:{after:'abc',unconfirmed:true,numberUnverified:true}}),
   'Calculation unverified · This result does not guide team selection.');
});

import {numericPlan,ruleSummary,inputInstructions} from '../server/reviewCheck.js';
test('The saved rule names its task, file, two inputs and order before the first reply',()=>{
 const task={key:'willow',version:3,path:'a.json',project:7,title:chainTitle,base:'base'};
 const derive=t=>numericPlan(t,'{"wait":0}',[]);
 const rule=derive(task);
 assert.equal(rule.kind,'minimum');assert.deepEqual(rule.target.addition,{gap:[10,20],margin:[2,6]});
 assert.deepEqual(rule.roles,['Orchestrator','Builder','Auditor','Builder']);
 assert.match(ruleSummary(rule),/10 to 20/);assert.match(ruleSummary(rule),/between 2 and 6/);
 assert.deepEqual(derive({...task,numberRule:'untrusted'}),rule);
 for(const key of ['key','version','path','project','title','base']){
  const value=key==='path'?'b.json':'new';
  assert.notEqual(derive({...task,[key]:value}).origin,rule.origin);
 }
 assert.equal(numericPlan(task,'{"wait":3,"x":1}',[]),null);
 assert.equal(numericPlan({...task,path:'foo.txt'},'{"wait":0}',[]),null);
});
test('A number supplied in a sentence or on its own cannot be replaced in a later review',()=>{
 const title='The lead picks a pause, the builder proposes a delay and the reviewer must add a margin between 33 and 43 ms.';
 const scope={...binding,reviewTarget:reviewTarget('click.json','{"wait":0}',[],title)};
 const audit='Draft: 661\nMargin: 37\nResult: 698\nFlux-check: wait=698';
 assert(scope.reviewTarget.handoff);
 assert.match(inputInstructions(scope.reviewTarget,'Builder'),/Draft: N/);
 const prose=inputs('I pick a gap of 659 ms.','The smallest blocking delay is 660 ms.');
 for(const list of [prose,inputs('659','660'),inputs('659 ms','D: 659\nDraft: 660'),inputs('The input is 659','Second step is 660')]){
  for(const body of [audit,'D: 660\n'+audit,'Flux-check: wait=698']){
    const evidence=statement(scope,12,'trial',body,list);
    assert.equal(evidence.recommendation,null);assert.equal(evidence.handoff.matches,false);
  }
 }
 const complete=inputs('D: 659','D: 659\nDraft: 660');
 assert.equal(statement(scope,12,'trial',sumText(659,37),complete).recommendation.value,697);
 for(const n of [32,44])assert.equal(statement(scope,12,'trial',sumText(659,n),complete).recommendation,null);
});
test('A plain number, spoken units, mixed units and unknown expressions never invent a calculation',()=>{
 const scope={...binding,reviewTarget:reviewTarget('a.json','{"wait":0}',[],'Choose a suitable value.')};
 const check=(a,b,body='Flux-check: wait=698')=>statement(scope,8,'request',body,inputs(a,b)).recommendation;
 for(const [a,b] of [['659','660'],['６５９','６６０'],['٦٥٩','٦٦٠'],['six hundred and fifty-nine','six hundred and sixty milliseconds'],
   ['First step','660 milliseconds'],['Unknown','D 659\nDraft 660'],['The entry was 659','Proposed 660 ms.'],
   ['Wait: 659 ms','The window should be 660 ms.'],['D: 659','Initial proposal: 660'],['D: 659 or 660','No answer']])
  assert.equal(check(a,b),null,a);
 assert.equal(check('D: Discuss scope','Draft: Ready to review.').value,698);
 assert.equal(check('Discuss','Ready','Draft:661\nMargin:37\nFlux-check: wait=698'),null);
});
test('Reply positions are separate from numbers in the instructions',()=>{
 const scope={...binding,reviewTarget:reviewTarget('a.json','{"wait":0}',[],'Choose a suitable value.')};
 const check=(a,b)=>statement(scope,8,'request','Flux-check: wait=698',inputs(a,b)).recommendation;
 assert.equal(check('Planner handoff 1. Ready.','Builder turn 2. Please check.').value,698);
 for(const first of ['Handoff 2.','Turn 1.5','Handoff 1 ms.','Turn 1. Add 24.','Handoff 1. Handoff 1.','Handoff 1.5 milliseconds.','Handoff 11.','D: 1.'])
  assert.equal(check(first,'Builder turn 2.'),null,first);
});
test('An identical single-field proposal can agree, but extra fields and mixed data cannot',()=>{
 const scope={...binding,reviewTarget:reviewTarget('a.json','{"wait":0}')};
 const block=content=>'\x60\x60\x60json\n'+content+'\n\x60\x60\x60';
 const first=block('{"wait":698}');
 const check=b=>statement(scope,8,'request','Flux-check: wait=698',inputs(first,b)).recommendation;
 assert.equal(check(first).value,698);
 for(const body of ['{"wait":698,"secret":1}','{"wait":698,"wait":698}','{"wait":698.0}','{"wait":697}','{"pause":698}'])
   assert.equal(check(block(body)),null);
 assert.equal(check(first+'\nActually use 700'),null);
});
test('One task rule recognizes a fixed increase without treating any later claim as a range',()=>{
 for(const title of ['Increase the first draft by 37 milliseconds.','Increase the initial proposal by 37ms.','Add 37 ms to the draft.']){
   const rule=numericPlan({key:'a',version:2,path:'a.json',base:'before',project:5,title},'{"wait":0}',[]);
   assert.equal(rule.kind,'increase');assert.deepEqual(rule.target.addition.margin,[37,37]);
   const check=(rule,earlier,d=14,m=37)=>statement({...binding,numberRule:rule,reviewTarget:rule.target},3,'a',sumText(d,m),earlier);
   const valid=check(rule,given);assert.equal(valid.recommendation.value,52);
   assert.match(valid.rule,/^[a-f0-9]{64}$/);
   assert.equal(check(rule,given,14,38).recommendation,null);assert.equal(check(rule,given,15,37).recommendation,null);
   const row={id:3,run:'a',meta:JSON.stringify({statement:valid}),state:'done',body:sumText(14,37),role:'Auditor'};
   assert(verifiedStatement({...binding,numberRule:rule,reviewTarget:rule.target},row,given));
   assert.equal(verifiedStatement({...binding,numberRule:{...rule,origin:'replacement'},reviewTarget:rule.target},row,given),null);
 }
});
test('A high or repeated margin and a missing increment cannot be supplied in the replies',()=>{
 for(const title of ['Add a margin between 1 and 2 ms or 3 ms.','Add a margin between 02 and 6 ms.',
  'Add a margin between 18 and 16 ms.','Add a margin between 2 and 8 ms. Add 1 ms.',
  'Increase the first draft by 2 ms or 3 ms.','Add 37 ms to the first draft. Increase the draft by 12 ms.']){
   const rule=numericPlan({key:'a',version:2,path:'a.json',base:'before',project:5,title},'{"wait":0}',[]);
   assert.equal(rule.kind,'clarify',title);
   assert.equal(statement({...binding,numberRule:rule,reviewTarget:rule.target},4,'a',sumText(14,3),given).recommendation,null);
 }
});

const choosePlan=title=>numericPlan({project:4,key:'m',version:2,path:'a.json',base:'zero',title},'{"wait":0}',[]);
const decisionsHeld=list=>{
 for(const title of list){
  const plan=choosePlan(title);
  assert.equal(plan.kind,'clarify',title);
  assert(plan.target.unclearTiming,title);
  assert.doesNotMatch(ruleSummary(plan),/\bmust\b|\badd\b|37 ms/i);
  assert.match(instructions(plan.target,'Auditor'),/clarification/);
  const result=statement({...binding,numberRule:plan,reviewTarget:plan.target},5,'round',sumText(14,3),given);
  assert.equal(result.recommendation,null,title);
  assert.equal(result.handoff.matches,false,title);
  assert.equal(recommendation(plan.target,'Flux-check: wait=18'),null,title);
 }
};
test('A refusal cannot be stored as a margin or buffer instruction',()=>{
 const templates=['add a margin between 2 and 6 ms to the draft','add a buffer between 2 and 6 ms','add a margin to the draft','increase the first draft by 3 ms','add 3 ms to the initial proposal'];
 const prefixes=['Do not','Never','Please do not',"Don't",'Don’t','Donʼt',"can't",'DON’T','Dont','Do NOT','Do nоt','Do n\u200bot','Do **not**','You cannot','You mustn’t','You should not','No one may','You are forbidden to','You have no permission to','Nobody shall','Under no circumstances'];
 decisionsHeld(prefixes.flatMap(p=>templates.map(rule=>p+' '+rule+'.')));
});
test('A question or an example is not a decision to add a margin',()=>{
 const entry='add a margin between 2 and 6 ms';
 decisionsHeld(['Should we '+entry+'?','Can I '+entry+'?','Example: '+entry+'.','Someone said “'+entry+'”.',
  'The reviewer might '+entry+'.','What happens if the reviewer must '+entry+'?',
  'Think about whether to '+entry+'.','Add a margin between 2 and 6 ms?','Explain how to '+entry+'.',
  'This was withdrawn. Add a margin between 2 and 6 ms.', 'Reject this request: '+entry+'.']);
});
test('An additional limit or change of mind cannot disappear from the saved calculation',()=>{
 const entry='Add a margin between 2 and 6 ms to the draft.';
 decisionsHeld(['If the draft is above 90 ms, '+entry,'Unless we need a correction, '+entry,
  'Do not do the following. '+entry,'Ignore the next step. '+entry, 'Without changing the total, '+entry,
  ...['Actually, do not do that.','Cancel that instruction.','Keep the total below 17.','Keep the final delay under 17 ms.',
      'Leave the value unchanged.','Only when the input is less than 7.','Set wait to 16.','Choose a result from 8 to 16.',
      'Disregard this.','Keep the sum at 15.','On second thought, skip it.','Limit the answer to 12.','Keep the original delay.','Use a result under 17 ms.','No additional margin.'].map(s=>entry+' '+s)]);
});
test('The entire timing task respects a withheld or qualified instruction',()=>{
 decisionsHeld(['do not add','never add','must not add','might add',"can't add",'avoid the instruction to add',
   'add only if cleared'].map(s=>chainTitle.replace('add',s)).concat([chainTitle+' Cancel this request.',chainTitle+' Do not apply the margin.',
     chainTitle.replace('choose a gap','do not choose a gap'),chainTitle+' Keep the sum below 17.']));
});
test('A short affirmative calculation still has to match the draft and both numbers',()=>{
 for(const title of ['Add a margin between 2 and 6 ms.','Please add an extra margin between 2 and 6 ms to the draft.',
  'Reviewer, add a buffer between 2 and 6 ms.','Please increase the first draft by 3 ms.','Add 3 milliseconds to the draft.','Take the draft and add 3 ms.']){
  const plan=choosePlan(title);
  assert.equal(plan.kind,'increase',title);
  const grant=(d,m)=>statement({...binding,numberRule:plan,reviewTarget:plan.target},6,'round',sumText(d,m),given).recommendation;
  assert.equal(grant(14,3).value,18,title);
  assert.equal(grant(15,3),null,title);assert.equal(grant(14,8),null,title);
 }
});
test('A disallowed direct numeric edit cannot fall back to an ordinary comparison',()=>{
 decisionsHeld(['Do not set wait to 18.','Never set wait to 18.','Never increase wait.','Do not add 3 ms.',
   'No margin may be added to the draft.','Do not increase the draft.','Do not change the delay.',
   'Don’t add a margin of any kind.','Do not use 18 as the wait.']);
 for(const good of ['Find an ordinary value.','No calculation is required.','Choose a suitable delay. The request has no required calculation.'])
   assert.equal(choosePlan(good).kind,'compare',good);
});

test('A later withdrawal takes precedence over the calculation wherever it appears',()=>{
 const step='Add a margin between 2 and 6 ms to the draft.';
 const stopped=['Hold off on adding a margin.', 'Forget about adding a margin.', 'Drop the margin step.',
   'Disallow any margin.', 'We will pass on the margin.', 'Scrap that.', 'Stop here.', 'Until I agree, put this aside.',
   'Remove this last step.', 'Change of plans.', 'I take that back.', 'Let me confirm.', 'Annulez cette instruction.'];
 decisionsHeld(stopped.flatMap(text=>[text+' '+step,step+' '+text]));
});
test('An unknown sentence cannot silently authorize an edit even without a refusal word',()=>{
 for(const action of ['Add 3 ms to the draft.','Add a buffer between 2 and 6 ms.',chainTitle]){
  const extra=['Further instructions follow.', 'Use different inputs.', 'Ask first.', 'It was a sample.', 'Wait.',
    'Snooze this.', 'Keep it for discussion.', 'The clicks are 700 ms apart.', 'Expected 900 entries.', 'Print a proposal.'];
  decisionsHeld(extra.flatMap(t=>[t+' '+action,action+' '+t,action+'\n'+t]));
 }
});
test('A complete arithmetic instruction cannot be embedded in an unrelated role or quoted direction',()=>{
 const task='add a margin between 2 and 6 ms to the draft.';
 decisionsHeld(['Please delay this and the reviewer must '+task,'Withdraw this step and the auditor must '+task,
  'This is a quotation and the reviewer must '+task,'[AI-typed: Scrap this] '+task,
  'Add 3 ms to the draft. Reviewer, ask me before continuing.', 'The reviewer must '+task+' Save later.']);
});
test('Instructions for one amount still need an exact draft and consistent earlier inputs',()=>{
 for(const title of ['Add a 3 ms margin to the draft.', 'Reviewer, add a 3 millisecond buffer to the first draft.',
      'Please add an extra 3ms margin to the proposal.','Add 3 ms to the draft.']){
   const plan=choosePlan(title);
   assert.equal(plan.kind,'increase',title);
   assert.deepEqual(plan.target.addition.margin,[3,3]);
   assert.equal(plan.target.addition.fromDraft,true);
   const check=(d,m)=>statement({...binding,reviewTarget:plan.target,numberRule:plan},4,'run',sumText(d,m),given).recommendation;
   assert.equal(check(14,3).value,18,title);
   assert.equal(check(15,3),null,title);assert.equal(check(14,4),null,title);
 }
 decisionsHeld(['Add a 03 ms margin to the draft.','Add a 3 ms margin to the draft. Hold off.',
     'Add a 3 ms margin to the draft subject to confirmation.','Add a 3 ms margin to the draft. Add 5 ms to the draft.']);
});
test('Extra context cannot silently change a task that specifies the minimum delay',()=>{
 for(const t of ['Until I say so.','The clicks are 700 ms apart.','Save only a draft.', 'This next line is from elsewhere.'])
  decisionsHeld([t+' '+chainTitle,chainTitle.replace('Auditor,',t+' Auditor,'),chainTitle+' '+t]);
});

test('The input label may include an article without weakening the calculation',()=>{
 const add='Ask an independent reviewer to add 3 ms and pass the verified result to the final builder.';
 for(const term of ['the input D','input D','the original waiting period']){
   const title='Use '+term+' from the lead and the initial proposal. '+add;
   const plan=choosePlan(title);
   assert.equal(plan.kind,'increase',title);assert.deepEqual(plan.target.addition.margin,[3,3]);
   const value=(d,m)=>statement({...binding,numberRule:plan,reviewTarget:plan.target},4,'run',sumText(d,m),given).recommendation;
   assert.equal(value(14,3).value,18);
   assert.equal(value(15,3),null);assert.equal(value(14,4),null);
   decisionsHeld([title+' Scrap that.',title.replace('from the lead','after I agree'),title.replace('initial proposal','initial proposal plus an offset')]);
 }
});
test('Unrelated words before or after a role instruction still stop an edit',()=>{
 const op='Add a margin between 2 and 6 ms to the draft.';
 const base=['Keep the original inputs.','Use the initial proposal.','Use the input D from the lead and the first draft.','Preserve the file format.'];
 for(const line of base)decisionsHeld(['Consider whether to '+line+' '+op,op+' '+line+' Hold off until later.',op+' '+line+' Await confirmation.']);
});

test('When the task gives no amount, a team increase must be positive',()=>{
 const plan=choosePlan('Add a margin to the draft.');
 const b={...binding,numberRule:plan,reviewTarget:plan.target};
 const earlier=inputs('D: 659','D: 659\nDraft: 660');
 assert.equal(plan.kind,'increase');
 for(const margin of [-300,-1,0,1,37,1338]){
   const sum=660+margin;
   const reply='D: 659\nDraft: 660\nMargin: '+margin+'\nResult: '+sum+'\nFlux-check: wait='+sum;
   const s=statement(b,5,'a',reply,earlier);
   assert.equal(s.handoff.matches,margin>0,'margin '+margin);
   assert.equal(s.recommendation?.value??null,margin>0?sum:null);
   assert.equal(statement(b,5,'a',reply,inputs('D: 658',earlier[1].text)).recommendation,null);
 }
 assert.match(ruleSummary(plan),/positive margin/);
 assert.match(instructions(plan.target,'Auditor'),/positive margin/i);
});
test('Rechecking an older automatic result rejects nonpositive increases without changing explicit bounds',()=>{
 const earlier=inputs('D: 659','D: 659\nDraft: 660');
 const plain=choosePlan('Add a margin to the draft.');
 for(const title of ['Add a margin to the draft.','Add a margin between 0 and 37 ms to the draft.','Add 37 ms to the draft.']){
   const plan=choosePlan(title);
   const b={...binding,numberRule:plan,reviewTarget:plan.target};
   for(const margin of [-1,0,37,38]){
     const sum=660+margin;
     const body='D: 659\nDraft: 660\nMargin: '+margin+'\nResult: '+sum+'\nFlux-check: wait='+sum;
     const s=statement(b,5,'a',body,earlier);
     const valid=plan.target.addition.margin?margin>=plan.target.addition.margin[0]&&margin<=plan.target.addition.margin[1]:margin>0;
     assert.equal(s.recommendation?.value??null,valid?sum:null);
     const old={...s,handoff:{...s.handoff,matches:true},recommendation:recommendation(plain.target,body)};
     const row={id:5,run:'a',state:'done',role:'Auditor',body,meta:JSON.stringify({statement:old})};
     assert.equal(verifiedStatement(b,row,earlier)?.recommendation?.value??null,valid?sum:null);
   }
 }
});

import {draftOwner,tabDrafts} from '../web/drafts.js';

test('The tab warns for any unsent message until the final message is cleared or acknowledged',()=>{
 const a=[{id:7,name:'Registration',created:3,status:'active'}];
 const owner=draftOwner(a,7),blank=draftOwner(a,null),changes=[];
 const store=tabDrafts(active=>changes.push(active));
 assert.equal(store.keep(draftOwner(a,7,{assignment:true}),'Read only'),null);
 store.keep(owner,'');assert.deepEqual(changes,[]);
 const original=store.keep(owner,'Hello');
 assert.deepEqual(changes,[true]);
 assert.equal(store.keep(owner,'Hello'),original);
 store.keep(blank,'Another message');store.keep(owner,'Revised');
 assert.equal(store.complete(original),false);
 store.clear(blank);assert.deepEqual(changes,[true]);
 assert.equal(store.unavailable([]).length,1);
 store.keep(owner,'');assert.deepEqual(changes,[true,false]);
 store.clear(owner);store.keep(blank,'');assert.deepEqual(changes,[true,false]);
 const sent=store.keep(blank,'Send just once');assert(store.complete(sent));
 assert.deepEqual(changes,[true,false,true,false]);
 assert.equal(store.complete(sent),false);assert.deepEqual(changes,[true,false,true,false]);
});
test('Retyping an identical message after clearing it creates a new pending draft',()=>{
 const a=draftOwner([],null),changes=[];
 const store=tabDrafts(active=>changes.push(active));
 const pending=store.keep(a,'Repeated text');store.keep(a,'');
 const newer=store.keep(a,'Repeated text');
 assert.notEqual(pending,newer);assert(!store.complete(pending));assert.equal(store.read(a),'Repeated text');
 store.clear(a);assert.deepEqual(changes,[true,false,true,false]);
});

const oneNumber=(title,goals=[{field:'doubleClickMs',value:715}])=>numericPlan({
 project:1,key:'job',version:2,path:'registration.json',base:'hash',title
},'{"doubleClickMs":0}',goals);
test('A direct value cannot survive a withdrawal, replacement, or condition in the same task',()=>{
 for(const suffix of ['Scrap that.','Ignore that.','Wait.','Do not save it.','Review only.',
  'Make it 799 instead.','If I ask later.','I changed my mind.', 'That was an example.',
  'Keep that on hold until Friday.', 'No, leave it as it was.', 'Stop.','Set doubleClickMs to 715.']){
  const title='Set doubleClickMs to 715. '+suffix;
  const plan=oneNumber(title);
  assert.equal(plan.kind,'clarify',title);
  assert.equal(recommendation(plan.target,'Flux-check: doubleClickMs=715'),null,title);
  assert.match(ruleSummary(plan),/revise|clarif/i);
 }
});
test('Earlier objections and hidden punctuation cannot turn into an exact field instruction',()=>{
 for(const title of ['Ignore this. Use 715 as doubleClickMs.',
   'These are my old instructions:\nThe required doubleClickMs is 715.',
   'Do not apply changes.\r\nEdit registration.json to set doubleClickMs to 715.',
   'Example only. Please set doubleClickMs to 715 ms.', 'Use 715 as doubleClickMs. Skip it.',
   'Set doubleClickMs to 715.\nWait\u200b!','[AI-typed: Codex] Ignore this. Set doubleClickMs to 715.']){
  assert.equal(oneNumber(title).kind,'clarify',title);
 }
});
test('Malformed field orders cannot fall back to an unrestricted comparison',()=>{
 for(const title of ['Set doubleClickMs to 715?','Update different.json to set doubleClickMs to 715.',
  'Set doubleClickMs to 715 seconds.', 'Set doubleClickMs to 799ms.', 'Set doubleClickMs to 715.9.',
  'Use 715 seconds as doubleClickMs.', 'Change doubleClickMs to 715 or 722.',
  'Set doubleClickMs to 9007199254740993.', 'Set doubleClickMs to 799, wait.']){
  assert.equal(oneNumber(title,[]).kind,'clarify',title);
 }
});
test('Straightforward direct requests and known file instructions keep exact field checks',()=>{
 for(const title of ['Set doubleClickMs to 715.', 'Set doubleClickMs=715.',
  'Please set doubleClickMs = 715 ms.', 'Use 715 as the doubleClickMs number.',
  'Implement the fix for the sample sign-up form. The required doubleClickMs is 715.',
  '[AI-typed: Codex] Fictional event form. Edit registration.json to set doubleClickMs to 715. Return only JSON.',
  '[AI-typed: Codex] Update registration.json for our sample sign-up form. Use 715 as the doubleClickMs number. Keep everything else intact.']){
  const plan=oneNumber(title);assert.equal(plan.kind,'exact',title);
  assert.equal(recommendation(plan.target,'Flux-check: doubleClickMs=715')?.value,715,title);
 }
});
test('The saved field, number and title must all describe the same direct request',()=>{
 for(const phrase of ['Set doubleClickMs to 799.','Use 716 as doubleClickMs.',
  'The required doubleClickMs is 714.','Set anotherField to 715.']){
  assert.equal(oneNumber(phrase).kind,'clarify',phrase);
 }
});

const instructionsForFile=(title,goals=[])=>numericPlan({project:1,key:'q',version:1,path:'registration.json',base:'test',title},'{"doubleClickMs":0}',goals);
const proposedFile='\x60\x60\x60json\n{"doubleClickMs":697}\n\x60\x60\x60';
test('File proposals cannot grant permission on a read-only, withdrawn or unclear task',()=>{
 for(const title of ['Leave the file unchanged.', 'Explain the file. Review only.', 'I do not want doubleClickMs to be 697 or 698.',
    'Do not save any changes.', 'I want 799 for doubleClickMs.', 'The delay must be 799 milliseconds.',
    'Review the proposed file and wait.', 'No calculation is required.', 'Please return advice. No changes.',
    'Keep doubleClickMs at 0.', 'Review the file. Ask me first.', 'Delay = 888', 'Read the file.',
    'Choose a suitable delay. Wait.', 'Keep the file as it is.', 'Only explain why a change might help.',
    'Prevent accidental double submissions. Let people register again deliberately. Review only.',
    'Adjust the delay if I agree.', 'Review, then stop.', 'doubleClickMs = 799',
    'Find an ordinary value. Cancel that.', 'I changed my mind.', 'Leave it alone.','Set doubleClickMs to 697?']){
   const plan=instructionsForFile(title);
   assert.equal(plan.needsRevision,true,title);
   assert.match(ruleSummary(plan),/revise the task/i);
   for(const early of ['I recommend 697.',proposedFile,'Ready.','Flux-check: doubleClickMs=697']){
    const audit=statement({...binding,numberRule:plan,reviewTarget:plan.target},3,'round','Flux-check: doubleClickMs=697',inputs('Checking',early));
    assert.equal(audit.recommendation,null,title+early);
   }
 }
});
test('Positive requests can still delegate a choice of number to the team',()=>{
 for(const title of ['Choose a suitable delay.', 'Adjust the delay.', 'Choose a reasonable value for doubleClickMs.',
   'Find an ordinary value.', 'Choose a suitable delay. The request has no required calculation.',
   'Prevent accidental double submissions. Let people register again deliberately.']){
  const plan=instructionsForFile(title);
  assert.equal(plan.kind,'compare',title);assert(!plan.needsRevision,title);
  const checked=statement({...binding,numberRule:plan,reviewTarget:plan.target},3,'round','Flux-check: doubleClickMs=697',inputs('Checking',proposedFile));
  assert.equal(checked.recommendation.value,697,title);
 }
});
test('A withdrawn exact field tells the user to revise the task instead of suggesting a number',()=>{
 const rule=instructionsForFile('Set doubleClickMs to 697. Cancel that.',[{field:'doubleClickMs',value:697}]);
 assert.equal(rule.needsRevision,true);
 assert.match(ruleSummary(rule),/revise the task/i);assert.doesNotMatch(ruleSummary(rule),/697|save it yourself/i);
});

import {meetsChoice} from '../server/reviewCheck.js';
test('A delegated range checks the chosen file and cannot be extended by a team reply',()=>{
 const title='Builder, choose one non-round integer between 400 and 799 ms for doubleClickMs.';
 const plan=instructionsForFile(title);
 assert(!plan.needsRevision);
 for(const n of [397,400,480,800,817])assert.equal(meetsChoice(plan,JSON.stringify({doubleClickMs:n})),false);
 for(const n of [401,537,799])assert(meetsChoice(plan,JSON.stringify({doubleClickMs:n})));
 for(const t of [title+' Leave it alone.',title+' '+title,title.replace('799','307'),title.replace(' ms',' minutes')])
   assert.equal(instructionsForFile(t).needsRevision,true,t);
 for(const payload of ['{}','{"other":537}','{"doubleClickMs":537,"other":605}','{"doubleClickMs":800,"doubleClickMs":537}'])assert(!meetsChoice(plan,payload));
});

test('A clear registration repair allows the existing sample until a conflicting condition is added',()=>{
 for(const request of ['Fix accidental double clicks. Keep a deliberate second entry after two seconds.',
   'Prevent accidental double submissions. Let people register again deliberately.',
   'Stop accidental double-clicks. Allow a deliberate second entry after 2 seconds.']){
  assert(!instructionsForFile(request).needsRevision);
  for(const more of [' Stop.',' Suggest only.',' Do not save.', ' Unless I change my mind.', ' Check first.', ' And use 500.'])
    assert.equal(instructionsForFile(request+more).needsRevision,true,request+more);
 }
});

const registrationRequest=order=>'[AI-typed: Codex] Fix duplicate submissions in the fictional registration.json. Keep intentional entries 2 seconds apart. '+order+' Keep the file format unchanged.';
test('Timing choices respect their limits when a task also describes the file and examples',()=>{
 for(const order of ['Choose one suitable delay anywhere from 250 to 900 ms. No calculation is required.',
                       'Choose a delay from 250 to 900 milliseconds.','Pick a safe delay between 250 and 900 ms.']){
  for(const title of [order,registrationRequest(order)]){
   const plan=instructionsForFile(title);
   assert.deepEqual(plan.choice,{lower:250,upper:900,nonRound:false},title);
   assert(!plan.needsRevision);
   for(const ms of [0,249,250,251,697,899,900,901,1000])
    assert.equal(meetsChoice(plan,JSON.stringify({doubleClickMs:ms})),ms>=250&&ms<=900,title);
  }
 }
});
test('Granting a choice allows context but cannot swallow a later qualification or constraint',()=>{
 for(const order of ['Choose any safe delay in the file. The draft date in the description is for reference only.',
                     'Choose a suitable delay. The request has no required calculation.',
                     'Choose one suitable delay anywhere from 250 to 900 ms. No calculation is required.']){
  for(const title of [order,registrationRequest(order)]){
   assert(!instructionsForFile(title).needsRevision,title);
   for(const more of [' Review only.',' No changes.',' Leave the file unchanged.',' Cancel that.',' Change the value to 924 instead.',
                      ' Wait for approval.', ' Unless it takes longer.', ' Set a second delay.', ' Only if safe.','?']){
    assert.equal(instructionsForFile(title+more).needsRevision,true,title+more);
   }
  }
 }
 for(const request of ['Choose a delay from 300 to 250 ms.','Choose a delay from 250 to 900 seconds.',
  'Choose an unsafe delay.','Choose a delay from 0250 to 900 ms.', 'Choose a delay from 250 to 9007199254740992 ms.',
  'Pick a delay between 250 to 900 ms.', 'No calculation is required.', 'Keep the file format unchanged.',
  'Choose a delay from 250 to 900 ms. Choose another delay.', 'Choose a delay from 250 to 900 ms if approved.']){
   assert.equal(instructionsForFile(registrationRequest(request)).needsRevision,true,request);
 }
});

import {revisionCheckText,exactCheckText} from '../web/workbench.js';
test('An earlier check describes history without instructing the user to repeat it',()=>{
 const exactChecks=[{field:'doubleClickMs',value:697}];
 const previous=revisionCheckText({exactChecks});
 assert.match(previous,/Recorded check for this revision/);assert.match(previous,/doubleClickMs = 697/);
 assert.doesNotMatch(previous,/must be|blocks saving/);
 assert.match(exactCheckText(exactChecks),/must be exactly 697/);
 assert.doesNotMatch(revisionCheckText({exactChecks,needsRevision:true}),/697/);
 assert.equal(revisionCheckText({exactChecks:[{field:'?',value:NaN}]}),'');
});
