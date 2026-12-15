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

test('A lookup is not an order to change the file, even with an agreeing review',()=>{
 for(const title of ['Find the delay.', 'Find the value.', 'Find doubleClickMs.', 'Find the value for doubleClickMs.',
                    'Find the setting.', 'Please find the number.', 'Find a delay.', 'Find the delay, please.']){
  const plan=instructionsForFile(title);
  assert.equal(plan.needsRevision,true,title);
  const proof=statement({...binding,numberRule:plan,reviewTarget:plan.target},3,'round','Flux-check: doubleClickMs=697',inputs('Checking',proposedFile));
  assert.equal(proof.recommendation,null,title);
 }
});
test('A clearly delegated choice accepts common wording but rejects withdrawals and extra conditions',()=>{
 for(const order of ['Choose a good delay.', 'Choose a delay, please.', 'Choose a new doubleClickMs value.', 'Choose a delay that works.']){
  for(const title of [order,'Please '+order.toLowerCase().replace('doubleclickms','doubleClickMs')]){
   assert(!instructionsForFile(title).needsRevision,title);
   for(const end of [' Scrap that.', ' No edits.', ' Keep it under 650 ms.', ' Wait for my approval.', ' Or use a different number.'])
    assert.equal(instructionsForFile(title+end).needsRevision,true,title+end);
  }
 }
});
test('A more natural range still checks both limits, the unit and the file field',()=>{
 for(const title of ['Choose a good delay from 610 to 697 ms.', 'Choose a delay between 610 and 697 ms, please.']){
  const plan=instructionsForFile(title);assert(!plan.needsRevision);
  assert.deepEqual(plan.choice,{lower:610,upper:697,nonRound:false});
  for(const value of [609,610,697,698])assert.equal(meetsChoice(plan,JSON.stringify({doubleClickMs:value})),value>=610&&value<=697);
 }
 for(const title of ['Choose a new timeoutMs value.', 'Choose a new doubleclickms value.', 'Choose a delay that works if I agree.',
                     'Choose a good delay between 1 and 2 seconds.', 'Choose a delay, please, unless it is zero.',
                     'Choose a good delay between 660 and 610 ms.', 'Choose a delay between 610 and 697 ms, please. Make it 699.'])
  assert.equal(instructionsForFile(title).needsRevision,true,title);
});
test('A review-only task puts the no-save decision ahead of the proposed number',()=>{
 const t={needsRevision:true,exactChecks:[{field:'doubleClickMs',value:697}]};
 const s=revisionCheckText(t);
 assert.match(s,/review only/i);assert.match(s,/nothing will be saved/i);assert.doesNotMatch(s,/697|before saving|calculation/i);
});
test('A failed requirement cannot show a matching review as a passed task',()=>{
 const c={field:'doubleClickMs',expected:698,actual:698,matches:true};
 const t={status:'blocked',checks:[{ok:false}],comparison:c};
 assert.match(reviewTitle(c,null,t),/does not meet|failed|needs a fix/i);
 assert.doesNotMatch(reviewLabel({kind:'independent'},c,false,t),/matching|approved/i);
 assert.equal(reviewTitle(c,null,{status:'draft',checks:[{ok:true}]}),'Review matched');
});
test('Earlier saves and stale views must never be described as unsaved drafts',()=>{
 const t={needsRevision:true,savedReviewIssue:true,receipt:'saved'};
 assert.match(revisionCheckText(t),/undo/i);
 assert.doesNotMatch(revisionCheckText(t),/before saving|will be saved/i);
 assert.doesNotMatch(revisionCheckText({needsRevision:true,status:'stale',receipt:'prior'}),/before saving|will be saved/i);
});

// An assignment must permit a change before a proposal, score or approval matters.
import {revisionNeeded as needsPermission,exactGoals as fileGoals} from '../server/reviewCheck.js';
function readOnlyFile(title,path='settings.json',source='{"doubleClickMs":0,"name":"Form"}'){
 const task={key:'fixture',project:1,version:1,base:'before',path,title};
 const goals=fileGoals(path,title);
 return needsPermission(task,source,goals,numericPlan(task,source,goals));
}
test('Questions stay read-only across text, settings, nested data and missing files',()=>{
 for(const title of ['Look up the delay.','What is the delay?','Tell me the current delay.','Show me doubleClickMs.',
   'Check the delay.','Report the current value of doubleClickMs.','Please find my event time.',
   'Explain this file.','Summarize it for me','Review without changing anything','Review and wait for me.',
   'Review how I could change this.','How do I fix the wording?','Suggest a replacement.','What should I set the label to',
   'Propose a fix.','[AI-typed: Claude] Explain this.','Only describe this file.','Would a change help?',
   'Review this and tell me how to update the wording.','Print the details.','Show the saved version.',
   'Can I change my event time?','Recommend a new value.','Preview the file.','Check what happens if I update it.']){
  for(const [path,source] of [['notice.md','One line'],['main.txt',null],['new.json',''],['settings.json','{"doubleClickMs":0,"name":"Form"}'],
   ['multi.json','{"start":12,"end":18}'],['more.json','{"items":[{"hour":12}]}'],['demo.js','const start=0;']])
   assert.equal(readOnlyFile(title,path,source),true,title+' on '+path);
 }
});
test('Withdrawing a whole-file request or limiting it to a review takes precedence',()=>{
 for(const rest of ['Never mind.', 'Forget it.', 'Changed my mind.', 'Cancel that.', 'Review only.', 'Just show me how.', 'No changes.',
  'Wait for confirmation.', 'Hold off.', 'Do NOT edit.', 'Without writing anything.', 'Do not apply.', 'Please stop.',
  'Nothing should be saved.', 'Keep this file untouched.', 'I take it back.', 'Don’t save it.', 'Do\u200b not modify it.', 'not yet',
  'Ask me before saving.', 'Only if I approve.', 'Pause here.', 'Scratch that.', 'On second thought, leave it.']){
  for(const sep of ['. ', ', ', '\n','; ']){
   assert(readOnlyFile('Change the label to Ready'+sep+rest),rest);
   assert(readOnlyFile('Update the note'+sep+rest,'note.txt','Pending'),rest);
  }
 }
 for(const line of ['Change the label if the team agrees.', 'Change it?','Change the label but wait.','Update the file as an example.',
   'Replace the title only after I approve.', 'Update the label for review only.','Fix the word but do not write anything.',
   'Change the label, then explain the change before saving.', 'Update the label. Leave the file alone.',
   'Set doubleClickMs to 697. Just a suggestion.','Set doubleClickMs to 697. Ignore that.','Set doubleClickMs to 697. Set doubleClickMs to 698.'])
   assert(readOnlyFile(line),line);
});
test('An affirmative edit still works on ordinary files and exact multi-field settings',()=>{
 for(const title of ['Update the event time.','Change the event start time to ten.','Fix the incorrect event start time.',
   'Please correct the spelling.','Set the label to Ready.','Add a paragraph to the end.','[AI-typed: Codex] Update the wording.',
   'Choose a suitable delay.','Set doubleClickMs to 697.','Replace the heading with Welcome.',
   'Rename the section to Help.','Make the title shorter.','Tidy the list.', 'Edit this file to include Ready.'])
   assert.equal(readOnlyFile(title),false,title);
 for(const title of ['Create a new welcome note.','Write a short greeting.','Add a note','Implement a new form.'])
  assert.equal(readOnlyFile(title,'note.md',null),false,title);
});
test('A proposed file cannot change a lookup into an instruction',()=>{
 for(const title of ['Tell me the value.','What changed?','Explain this.','List the settings.']){
  for(const src of ['{"doubleClickMs":0}', '{"doubleClickMs":0,"label":"Please change the delay."}', 'Set the label to Ready.',
  'Use the new version!','{"title":"Update the event time."}'])assert(readOnlyFile(title,'event.json',src),title);
 }
});

test('Requests for a report or advice never replace the source document',()=>{
 for(const title of ['Update me on the current status.','Please update me on the file.','Give me an update.',
  'Change log for this file','Write a summary of the changes.','Make a recommendation.',
  'Create a list of suggestions.','Write a short explanation of this code.','Make a note of what changed.',
  'Write a response in chat.','Give me a status report.','Update me about the event time.',
  'Write an example message.','Make a suggestion.','Make sure the delay is reasonable before suggesting changes.',
  'Make sure the value is correct.','Update the value, then wait for my approval.', 'Change this in theory.',
  'Fix the title, actually just show me first.', 'Change the start time, then leave the file alone.','Update the text for feedback.',
  'Save a draft in chat only.','Update the time, hold on.','Change it, I take that back.','Update the text when I say go.',
  'Change the title. I changed my mind.', 'Change one word, then do nothing else.', 'Change the event title for consideration.',
  'Update this once I confirm.', 'Change this later.', 'Change this. Wait for me.', 'Update the note\u2028Just kidding.'])
   assert.equal(readOnlyFile(title,'notes.md','Current time'),true,title);
});
test('A saved whole file with unconfirmed permission points to Undo and cannot look like a pending proposal',()=>{
 const c={whole:true,available:false,matches:false,filePermissionIssue:true,label:'Flux could not confirm permission for this saved change.'};
 const receipt={id:'older',savedBy:'flux',after:'after',comparison:c,team:{after:'after',matchesFinal:true,filePermissionIssue:true}};
 const row={filePermissionIssue:true,receipt:'older',status:'blocked',needsRevision:true,savedReviewIssue:true};
 assert.equal(previewIssueTitle(row),'Check the saved file');
 assert.equal(reviewTitle(c,receipt,row),'Check the saved file');
 assert.equal(reviewTitle(c,null,row),'Check the saved file');
 assert.match(comparisonText(c,receipt),/permission/);assert.match(teamText(receipt),/does not guide team selection/i);
 assert.match(revisionCheckText(row),/Undo/);
 assert.equal(reviewLabel({filePermissionIssue:true},c,true,row),'Permission unconfirmed');
 assert.equal(previewIssueTitle({answeredQuestion:true}),'Review only');
});

// The destination matters as much as the verb. Even a perfectly formatted
// replacement in every reply cannot expand the user's original request.
test('A request to change a reply leaves private files alone',()=>{
 for(const title of [
   'Include the current delay in your answer.', 'Add the event time to your reply.', 'Include the delay in the response.',
   'Change the time in your reply only.', 'Write the start time here.', 'Write the new delay in this conversation.',
   'Please put the event time in the chat.', 'Write out the current value for me to read.',
   'Make the event time clearer in your answer.', 'Include the start time in your next message.',
   'Update the time only in the answer you give me.', 'Write a one-sentence answer about the current time.',
   'Add the file name to what you tell me.', 'Repeat the current value.', 'Include the current time when you respond.',
   'Include the current value in your final response.', 'Write down the current delay.', 'Translate the current delay into seconds.',
   'Translate the note into French for me.', 'Put the delay in a chat message.', 'Add the delay to the explanation you give me.',
   'Make your reply shorter.', 'Change the message to Ready in your response.',
   'Add it to your answer about the chat label in this file.', 'Add 8 to my next message.', 'Include only the current start time in your response.',
   'Please give me the answer.', 'Update me on the changes.', 'Write down the start time.',
   '[AI-typed: Claude] Include the new value IN YOUR ANSWER.', 'Add the current delay to your reply, please.']){
  for(const [path,source] of [['notes.md','Ready'],['new.md',null],['settings.json','{"doubleClickMs":0,"label":"Ready"}'],
    ['new.json','{"start":0,"end":12}'],['form.json','{"doubleClickMs":0}'],['test.js','const x=1;']])
    assert(readOnlyFile(title,path,source),title+' at '+path);
 }
});
test('An explicit file destination can still authorize a rewrite or translation',()=>{
 for(const title of ['Translate the text in this file into French.', 'Translate this file into French.',
   'Add the time to the file.','Include the new time in the file.','Update the message in this file.',
   'Change the event time to ten.','Add a paragraph to the end.','Write a short greeting.','Fix the incorrect event time.',
   'Please edit the file to include the revised hours.', 'Change the chat label in this file.'])
   assert(!readOnlyFile(title,'notice.md','Original'),title);
});
test('Answer-only wording wins even with a file name and an apparent edit',()=>{
 for(const title of [
  'Change the time from notice.md in your reply only.', 'Add the start time from event.json to your next answer.',
  'Update this file only in your answer.', 'Put the current value into a response to me.',
  'Include the filename in the message you send me.', 'Write a possible solution for me to consider.',
  'Make a list of changes.', 'Add the current values to a summary.', 'Write down what the file says.',
  'Write a sentence explaining the time to me.', 'Translate settings.json into plain English.'])
   assert(readOnlyFile(title,'notes.txt','Event time is noon.'),title);
});
test('A plain request for the delay can bind only to a clear original field',()=>{
 for(const title of ['Change the delay to 697.','Please set the delay to 697 ms.', 'Update the delay to 697 milliseconds.']){
   for(const src of ['{"doubleClickMs":0}', '{"doubleClickMs":0,"label":"Registration"}']){
    const goals=fileGoals('settings.json',title,src);
    assert.deepEqual(goals,[{field:'doubleClickMs',value:697}]);
    assert.equal(reviewTarget('settings.json',src,goals,title).field,'doubleClickMs');
   }
 }
 assert.deepEqual(fileGoals('file.json','Change the delay to 697.','{"delay":0,"doubleClickMs":3}'),[{field:'delay',value:697}]);
 assert.deepEqual(fileGoals('file.json','Set delay to 697.','{"unrelated":0}'),[{field:'delay',value:697}]);
});
test('Ambiguous delay wording must not give a team a choice of settings or units',()=>{
 for(const src of ['{"doubleClickMs":0,"retryDelay":5}','{"doubleClickMs":0,"max":2}',
  '{"doubleClickMs":0,"waitMs":"variable"}','{"doubleClickMs":0,"delay":false}', '{"nested":{"delay":1},"doubleClickMs":0}',
  '{"doubleClickMs":0,"doubleClickMs":5}', '{"holder":"empty"}']){
  const title='Change the delay to 697.',path='settings.json',task={title,path,key:'a',project:1,version:1};
  const goals=fileGoals(path,title,src);
  assert(needsPermission(task,src,goals,numericPlan(task,src,goals)),src);
 }
 for(const title of ['Set the delay to 5 seconds.', 'Change the delay to 697 then wait.',
  'Change the delay to 697. Put it in the chat only.', 'Set the delay to 697 in your reply.',
  'Set the delay to 697 or 800.', 'Set the delay to 697. Never mind.'])
  assert(readOnlyFile(title,'settings.json','{"doubleClickMs":0,"label":"Ready"}'),title);
});
test('The read-only explanation never asks someone to approve a nonexistent change',async()=>{
 const {reviewRationale}=await import('../web/workbench.js');
 const reason='Check who can view or change the data. You must review this edit before it is saved.';
 for(const task of [{needsRevision:true},{needsRevision:true,answeredQuestion:true}]){
  const line=reviewRationale({reason},task);
  assert.doesNotMatch(line,/review this edit|before it is saved|approve|automatic/i);
  assert.match(line,/reply|answer|chat/i);
 }
 assert.equal(reviewRationale({reason},{}),reason);
 assert.equal(reviewRationale({reason:'Permission unconfirmed'},{needsRevision:true,receipt:'earlier'}),'Permission unconfirmed');
});

test('Asking for a description or a place in the conversation has no file destination',()=>{
 for(const title of ['Write the date in our discussion.', 'Add the delay below.', 'Write a sentence containing the event time.',
  'Write a status update on this file.', 'Include the start time when replying.', 'Make a table showing me the current settings.',
  'Put the value in your next line.', 'Include the start time in your analysis.', 'Write the event time on screen.',
  'Write a short paragraph explaining the delay.', 'Put the time in your output.', 'Add the time to your next post.',
  'Write the current date.', 'Write the exact value in this file in your response.']){
  for(const path of ['schedule.md','schedule.json','app.js'])
   assert(readOnlyFile(title,path,'{"when":3,"label":"One"}'),title);
 }
});
test('Placing content explicitly in a document or heading keeps the requested file edit',()=>{
 for(const title of ['Include the start time in the title.', 'Write a paragraph explaining the event in this file.',
  'Put the date at the top.', 'Include the time in the footer.', 'Add a sentence to this document.',
  'Write the new time into the schedule.', 'Put the name in the header.', 'Add the delay to my settings.'])
  assert(!readOnlyFile(title,'schedule.md','Before'),title);
});

test('An answered question has one clear status and no saved result',async()=>{
 const {chatAnswerReady,previewIssueTitle}=await import('../web/workbench.js');
 const task={answeredQuestion:true,needsRevision:true,status:'draft',room:1};
 assert.equal(chatAnswerReady(task),true);assert.equal(previewIssueTitle(task),'Answered');
 for(const change of [{room:null},{status:'stale'},{status:'running'},{status:'checked'},{proposal:'proposal'},{receipt:'receipt'},
  {needsRevision:false},{answeredQuestion:false},{savedReviewIssue:true},{localDraftIssue:'expired'}]){
  assert.equal(chatAnswerReady({...task,...change}),false);
  assert.notEqual(previewIssueTitle({...task,...change}),'Answered');
 }
});

test('A request for understanding is not a request to change a file',()=>{
 for(const t of ['Make sense of this file.','Improve my understanding of this file.','Sort out what the label means.',
  'Improve our grasp of the document.','Correct my interpretation of this note.','Set out the contents of the file.',
  'Make clear why the file says this.','Make this make sense.','Complete my understanding of this file.',
  'Sort out why the heading has changed.','Make a note of the title.','Make a comparison of both sections.',
  'Make the meaning of the file clear to us.','Set forth the list of changes.','Explain the file contents.',
  'Fix our idea of what this document does.','Make it obvious to me what this field means.',
  'Please improve how well I understand the note.','Make the file clear to me.','Make an assessment of the introduction.'])
  for(const [path,before] of [['note.md','Before'],['settings.json','{"label":"Title","count":4}'],['file.txt',null]])
   assert(readOnlyFile(t,path,before),t);
});
test('A request for a total cannot authorize a replacement file',()=>{
 for(const title of ['Add up the numbers in the file.','Add the two numbers together.','Add these values for me.',
  'Add up both values.','Add the numbers from the file together.','Add all the numbers in this file together.',
  'Add the two values and tell me the result.','Add together all amounts in this document.',
  'Add 8 and 5.','Add the first and second values.','Add one and two.','Add those prices.'])
  assert(readOnlyFile(title,'settings.json','{"doubleClickMs":3,"retryMs":5}'),title);
});
test('Only an actual document, part or output is an edit target',()=>{
 for(const title of ['Improve this file.','Sort the list.','Add a sentence to the file.','Correct the wording.',
  'Make the title shorter.','Add a total row to the table.','Update the label.','Fix this file.',
  'Please edit the introduction.','Move the heading to the top.','Rename the section to Help.',
  'Add the date to the footer.','Change the start time to 4 pm.','Replace the last paragraph with the new text.'])
  assert(!readOnlyFile(title,'event.md','Before'),title);
 for(const title of ['Improve something.','Set something for later.','Fix what is wrong in this file.',
  'Update me on this file.','Write a report about this document.','Change nothing in this file.',
  'Add up the numbers and display the total in a message.','Make an educated guess about the title.'])
  assert(readOnlyFile(title,'event.md','Before'),title);
});
test('A specific setting stays limited when the file contains two timers',()=>{
 const original='{"doubleClickMs":1,"retryMs":200}';
 for(const title of ['Choose a suitable delay.','Change the delay.','Update the delay to 697.'])
  assert(readOnlyFile(title,'settings.json',original),title);
 for(const title of ['Update doubleClickMs.','Change the retryMs field.','Set doubleClickMs to 697.'])
  assert(!readOnlyFile(title,'settings.json',original),title);
});

test('A direct note status and document edit still work without accepting a question',()=>{
 assert(!readOnlyFile('Mark as ready','note.txt','Pending'));
 assert(!readOnlyFile('Change the contents of this file.','note.txt','Pending'));
 assert(readOnlyFile('Mark as ready in your answer.','note.txt','Pending'));
 assert(readOnlyFile('Mark as ready','settings.json','{"label":"Pending","count":2}'));
 assert(readOnlyFile('Make sense of the contents of this file.','note.txt','Pending'));
});

const targetOf=async(title,original='{"label":"Old","enabled":false}',path='settings.json')=>{
 const {requestedSetting}=await import('../server/reviewCheck.js');
 return requestedSetting({title,path},original);
};
test('Literal label requirements are derived from the original instruction and source',async()=>{
 for(const title of ['Set label to Open.','Change the label to Open.','Please rename the label to "Open".','[AI-typed: Claude] Set the label field to Open.','Update label from Old to Open.'])
  assert.deepEqual(await targetOf(title),{field:'label',value:'Open'},title);
});
test('Quoted names retain case, accents, spaces and terminal punctuation',async()=>{
 for(const label of ['Doors  open','Wélcome!','Open.','A “quoted” name','Open at 9','Open / Closed','  Done  '])
  assert.deepEqual(await targetOf('Set label to '+JSON.stringify(label)+'.'),{field:'label',value:label});
});
test('True and false settings do not accept text or an instruction for another value',async()=>{
 assert.deepEqual(await targetOf('Set enabled to true.'),{field:'enabled',value:true});
 assert.deepEqual(await targetOf('Change the enabled field to FALSE.','{"enabled":true}'),{field:'enabled',value:false});
 for(const phrase of ['"true"','on or off','1.0','active'])
  assert(readOnlyFile('Change enabled to '+phrase+'.','settings.json','{"enabled":false}'));
});
test('The old value Pending in a direct replacement has to match the source',()=>{
 const title='Change label from Pending to Doors open.';
 assert(!readOnlyFile(title,'settings.json','{"label":"Pending"}'));
 assert(readOnlyFile(title,'settings.json','{"label":"Other"}'));
 for(const t of ['Change label from Pending to Open pending approval.','Change label to Open pending review.','Change the label to Open. Wait.','Change label from Pending to Open unless I cancel.'])
  assert(readOnlyFile(t,'settings.json','{"label":"Pending"}'),t);
});
test('An unclear value, stale original or unfinished quote keeps the file read only',()=>{
 for(const t of ['Set the label to Open or Closed.','Set label to "Open.','Set label to.','Change label from Other to Open.','Set the label to "".', 'Change label to Open and rename the file.'])
  assert(readOnlyFile(t,'settings.json','{"label":"Old"}'),t);
});
test('Explicit text constraints do not invent a value for a delegated edit or a number',async()=>{
 for(const t of ['Update the label.','Improve the label.','Please edit label.','Make the label shorter.','Change the file.'])
  assert.equal(await targetOf(t),null);
 assert.equal(await targetOf('Set count to 21.','{"count":8}'),null);
 assert.equal(await targetOf('Change the label to Open.','Old','notes.md'),null);
});

test('Only a unique field spelling can be inferred from capitalization',async()=>{
 assert.deepEqual(await targetOf('Set Label to Open.'),{field:'label',value:'Open'});
 assert(readOnlyFile('Change LABEL to Open.','settings.json','{"Label":"Old","label":"Other"}'));
 assert.deepEqual(await targetOf('Set Label to Open.','{"Label":"A","label":"B"}'),{field:'Label',value:'Open'});
});
test('An invalid named number cannot grant an unlimited change to that setting',()=>{
 for(const t of ['Change count to 1.1.','Set count to twenty.','Update count to 009.','Set count to 9007199254740992.','Change count to 1e2.'])
  assert(readOnlyFile(t,'settings.json','{"count":4,"name":"Alpha"}'),t);
 assert(!readOnlyFile('Change count to 11.','settings.json','{"count":4,"name":"Alpha"}'));
});
test('An exact field instruction with a quoted key remains limited to that key',async()=>{
 for(const title of ['Set "label" to Open.',"Change the 'label' to Open.",'Change “label” to Open.'])
  assert.deepEqual(await targetOf(title),{field:'label',value:'Open'});
});

test('A trailing delay never gives permission to change a clock immediately',()=>{
 for(const when of ['in a bit','in an hour','in 5 minutes','in a few days','soon','sometime','tomorrow','next week','at 7:30','on March 3','tonight','later','when I get back','in a little while','within a month','next payday','at your convenience','in 30s','Thursday morning','in a fortnight','after lunch'])
  assert(readOnlyFile('Change the start time to 4 pm '+when+'.','event.md','Meet at 3 pm.'),when);
});
test('Editing later cannot be smuggled into a correction or file location',()=>{
 for(const when of ['tomorrow','next Tuesday','in three days','in an hour','in 5m','around 4 pm','this afternoon','in a moment','at the end of the week','when I say so','at noon','soon'])
  for(const verb of ['Fix the typo in the note','Edit this file','Change the start time','Update this note'])
   assert(readOnlyFile(verb+' '+when+'.','note.md','Meet at 3 pm.'),verb+' '+when);
});
test('Only a complete requested clock value can authorize a time change',()=>{
 for(const value of ['4 pm','9:05 am','14:39','04:00','11:59PM','12 am'])
  assert(!readOnlyFile('Set the event time to '+value+'.','event.md','Meet at 3 pm.'),value);
 for(const value of ['4 pm or 5 pm','16:70','14 pm','3.5 pm','12:00 tomorrow','4 pm if convenient','4 pm and erase the date','4 PM, soon','4 pm (pending)','4 pm for now','4 pm / 6 pm'])
  assert(readOnlyFile('Set the event time to '+value+'.','event.md','Meet at 3 pm.'),value);
});
test('A task cannot guess which one of two clock values to change',()=>{
 for(const original of ['Meet at 3 pm and 4 pm.','Meet at 3 pm. Finish at 3 pm.','Meet when ready.','',undefined])
  assert(readOnlyFile('Set the start time to 4 pm.','event.md',original),String(original));
});
test('Moving or renaming the selected file does not replace its contents',()=>{
 for(const t of ['Rename the file.','Rename this file to next.md.','Rename event.md.','Move this file to another folder.','Delete the file.','Remove this document.','Rename the note.'])
  assert(readOnlyFile(t,'event.md','Ready'),t);
});
test('An external file, calendar or other note cannot authorize a local change',()=>{
 for(const t of ['Fix the time in my calendar.','Update my calendar.','Change the time on the calendar.','Update the time in schedule.md.','Fix the typo in another file.','Change the time in my other note.','Add the time to my calendar.','Edit this note in my calendar.','Change the time in the file in another folder.','Set the label in another file.'])
  assert(readOnlyFile(t,'event.md','Ready at 3 pm.'),t);
});
test('A deliberate field value can include temporal words inside quotes',()=>{
 for(const name of ['Tomorrow','Open next Friday','Doors open in 5 minutes','Sunday at noon','In an hour']){
  const title='Set the label to "'+name+'".';
  assert(!readOnlyFile(title,'tags.json','{"label":"New","state":"Ready"}'),name);
 }
});
test('An unquoted delay at the end of an instruction stays on hold',()=>{
 for(const tail of ['tomorrow','next Monday','in an hour','within three days','on Friday','at noon','soon','sometime','after lunch','when ready'])
  for(const title of ['Set label to Open ','Update the label ','Change the label from New to Open '])
   assert(readOnlyFile(title+tail+'.','tags.json','{"label":"New","state":"Ready"}'),title+tail);
});
test('A clock instruction must concern the only time in this file',()=>{
 for(const [title,source] of [['Set the end time to 5 pm.','The start time is 4 pm.'],['Set the start time to 5 pm.','Event ends at 4 pm.'],['Change the time from 3 pm to 5 pm.','Start at 4 pm.'],['Update the start time to 5 pm.','Only date: 2026-08-01.']])
  assert(readOnlyFile(title,'hours.md',source),title);
});
test('Straightforward changes to the selected document still work',()=>{
 for(const title of ['Fix the typo in the note.','Update the file.','Revise this note.','Please correct the typo.','Make the note clearer.','Edit this file.','Change the start time to 4 pm.','Change the start time from 3 pm to 4 pm.','Replace the start time with 16:30.'])
  assert(!readOnlyFile(title,'hours.md','Meet at 3 pm.'),title);
});

const boundEdit=async(title,original,path='notes.md')=>{
 const policy=await import('../server/reviewCheck.js');
 const {matchesRequestedValue,onlyRequestedFields}=await import('../server/vault.js');
 const task={path,title},goals=policy.exactGoals(path,title,original);
 const required=(policy.fileRequirement??policy.requestedSetting)(task,original);
 const choice=policy.choiceField(task,original,goals);
 return draft=>!readOnlyFile(title,path,original)&&!required?.unclear&&
  matchesRequestedValue(draft,required,original)&&onlyRequestedFields(original,draft,choice?[choice]:[]);
};
test('A spelled hour binds the exact time and all surrounding words',async()=>{
 const source='Event starts at nine.\nDress code: blue.\n';
 for(const title of ['Change the start time to ten.','Set the event time to ten.','Change the time from nine to ten.']){
  const accepts=await boundEdit(title,source);
  assert(accepts(source.replace('nine','ten')),title);
  for(const bad of ['eleven','ten or eleven','ten thirty','10 pm','ten more'])assert(!accepts(source.replace('nine',bad)),bad);
  assert(!accepts(source.replace('nine','ten').replace('blue','red')));
 }
});
test('An unsupported time expression never means any time is fine',async()=>{
 for(const x of ['four oclock','seven thirty','half past four','a quarter past five','eleven in the morning','Friday','the usual time','two hours earlier']){
  const accepts=await boundEdit('Set the event time to '+x+'.','Event time is nine.');
  assert(!accepts('Event time is eleven.'),x);
 }
});
test('A missing start time cannot redirect the edit to a bus or a deadline',async()=>{
 for(const before of ['Bus returns at 3 pm.','Event wraps up at 3 pm.','Event start TBD. Lunch at 3 pm.','The deadline is 3 pm.','Event begins at nine. Gates close at 3 pm.','Previous shift starts at 3 pm.','Ticket sales start at 3 pm.']){
  const accepts=await boundEdit('Change the start time to 4 pm.',before);
  assert(!accepts(before.replace('3 pm','4 pm')),before);
 }
});
test('An explicit weekday can change just the line named by the user',async()=>{
 const original='Event date: Thursday.\r\nRoom: A.\r\n';
 for(const title of ['Change the date to Friday.','Set the event date to Friday.','Change the date from Thursday to Friday.']){
  const accepts=await boundEdit(title,original);
  assert(accepts(original.replace('Thursday','Friday')),title);
  assert(!accepts(original.replace('Thursday','Sunday')),title);
  assert(!accepts(original.replace('Thursday','Friday').replace('A','B')),title);
 }
});
test('A named line never matches two labels or a different original',async()=>{
 for(const source of ['Date: Thursday\nDate: Sunday\n','Return date: Thursday\n','Date: Saturday\n','Not a date.']){
  const accepts=await boundEdit('Change the date from Thursday to Friday.',source);
  assert(!accepts(source.replace(/Thursday|Saturday|Not a date/,'Friday')),source);
 }
});
test('A title has an exact value in a note and a markdown heading',async()=>{
 for(const source of ['# Spring Fair\nOther data.\n','Event title: Spring Fair.\n','Title: Spring Fair\n']){
  const accepts=await boundEdit('Set the title to "Summer Fair".',source);
  assert(accepts(source.replace('Spring','Summer')),source);
  assert(!accepts(source.replace('Spring','Autumn')),source);
  assert(!accepts(source.replace('Spring','Summer')+'\n'),source);
 }
});
test('Current and existing point to the same setting and keep its constraints',async()=>{
 const s='{"label":"Old","Label":"Other","active":true}';
 for(const prompt of ['Set the current label to Open.', 'Rename the existing label to Open.', 'Change the label field to Open.']){
  const accepts=await boundEdit(prompt,s,'settings.json');
  assert(accepts(s.replace('Old','Open')),prompt);
  for(const bad of [s.replace('Other','Open'),s.replace('Old','Closed'),s.replace('Old','Open').replace('true','false')])assert(!accepts(bad),prompt);
 }
});
test('A qualified name never silently becomes a whole file instruction',async()=>{
 const before='{"label":"Old","description":"Help"}';
 for(const title of ['Change the status label to Open.','Set the button label to Open.','Rename the current title to Open.','Update the heading to Open.','Set the time to noon.','Change the third label to Open.','Change the label using the word Open.']){
  const accepts=await boundEdit(title,before,'settings.json');
  assert(!accepts(before.replace('Old','Closed')),title);
 }
});
test('A numeric start or end named in words must not change the other hour',async()=>{
 const before='{"start":9,"end":18,"room":"Blue"}';
 for(const [word,field] of [['ten','start'],['five','end']]){
  const accepts=await boundEdit('Change the event '+field+' time to '+word+'.',before,'event.json');
  const next={...JSON.parse(before),[field]:word==='ten'?10:5};
  assert(accepts(JSON.stringify(next)));
  assert(!accepts(JSON.stringify({...next,room:'Red'})));
  assert(!accepts(JSON.stringify({...next,[field]:7})));
  assert(!accepts(JSON.stringify({...next,[field]:word})));
 }
});
test('Unverified destinations cannot become ordinary edits',async()=>{
 for(const title of ['Update the label for the exported copy only.','Change the label for display only.','Update the label for the website.','Fix the typo for illustration only.','Revise the note as a demo only.','Add a heading to a file I will send you.','Add a line to my notes app.','Add text to this document as a mockup only.']){
  const accepts=await boundEdit(title,'{"label":"Old","description":"Help"}','settings.json');
  assert(!accepts('{"label":"New","description":"Help"}'),title);
 }
});
test('Explicitly quoted labels retain ordinary words about scheduling and reviews',async()=>{
 for(const value of ['For illustration only','Open tomorrow','Next Monday','Wait for me','Open next week']){
  const accepts=await boundEdit('Set the label to "'+value+'".','{"label":"Old"}','settings.json');
  assert(accepts(JSON.stringify({label:value})),value);
  assert(!accepts('{"label":"Today"}'),value);
 }
});
test('A prose replacement cannot leak across lines or change extra text',async()=>{
 for(const [key,oldValue,good,bad] of [['Label','Start','Finish','End'],['Price','$10','$12','$20'],['Location','Hall A','Hall B','Hall C']]){
  const src=key+': '+oldValue+'\nDetails: unchanged.\n';
  const accepts=await boundEdit('Change the '+key+' to '+good+'.',src);
  assert(accepts(src.replace(oldValue,good)),key);
  assert(!accepts(src.replace(oldValue,bad)),key);
  assert(!accepts(src.replace(oldValue,good).replace('unchanged','changed')),key);
 }
});

test('A change to a missing part of a structured file cannot alter another field',async()=>{
 for(const what of ['note','form','header in this document','note in the schedule','event time','start time','event title']){
  const accepts=await boundEdit('Update the '+what+'.','{"label":"Start","size":12}','settings.json');
  assert(!accepts('{"label":"Stop","size":12}'),what);
 }
});
test('A single requested label cannot swallow its destination or a restriction',async()=>{
 for(const suffix of ['for display only','as an example','as a mockup only','for the website','for my other file','for the exported copy only']){
  const change=await boundEdit('Change label to Open '+suffix+'.','{"label":"Old"}','settings.json');
  for(const value of ['Open','Open '+suffix])assert(!change(JSON.stringify({label:value})),suffix);
 }
});
test('Ordinary text for a label stays usable when the new value is quoted',async()=>{
 for(const text of ['For display only','Open for registration','Closed for repairs','Members only']){
  const accepts=await boundEdit('Set the label to "'+text+'".','{"label":"Old"}','settings.json');
  assert(accepts(JSON.stringify({label:text})),text);
  assert(!accepts(JSON.stringify({label:'Different'})));
 }
});
test('Line replacement never consumes another field or sentence on the same line',async()=>{
 for(const line of ['Title: Picnic. Location: School.','Title: Picnic. Bring lunch.','Title: Picnic | Room 2','Title: Picnic; come early']){
  const accepts=await boundEdit('Change the title to Fair.',line);
  assert(!accepts('Title: Fair.'),line);assert(!accepts('Title: Fair'),line);
 }
});
test('A time correction in a structured file keeps the neighboring values intact',async()=>{
 for(const t of ['Update the event time.', 'Fix the incorrect event start time.', 'Include the new event time in the file.']){
  const accepts=await boundEdit(t,'{"start":9,"end":11}','event.json');
  assert(accepts('{"start":10,"end":11}'));
  assert(!accepts('{"start":10,"end":12}'));assert(!accepts('{"start":10}'));
 }
});
test('A help page can still be rewritten to explain a change',async()=>{
 const accepts=await boundEdit('Rewrite the help page to explain signup behavior.','Sign up.','help.md');
 assert(accepts('Click once to sign up.'));
});

const springNote='Event title: Spring Fair.\nLocation: Hall A.\nDate: Thursday.\n';
test('An unspecified new title can only change the one existing title',async()=>{
 for(const goal of ['Edit the title.', 'Revise the event title.', 'Update the title in this file.', 'Rewrite the title.', 'Improve the title.', 'Make the title shorter.']){
  const ok=await boundEdit(goal,springNote);
  assert(ok(springNote.replace('Spring Fair','Fair')),goal);
  assert(!ok(springNote.replace('Hall A','Hall B')),goal);
  assert(!ok(springNote.replace('Spring','Summer').replace('Hall A','Hall B')),goal);
  assert(!ok(springNote.replace('Spring Fair','')),goal);
 }
});
test('A missing or repeated named part keeps the note intact',async()=>{
 for(const content of ['Name: Spring\nLocation: Hall A.\n','Title: Spring\nTitle: Fall\n','Guest title: Spring\n','Title: Spring. Place: Hill.\n','# Spring\nTitle: Fair\n']){
  const ok=await boundEdit('Edit the title.',content);
  assert(!ok(content.replace('Spring','Summer')),content);
 }
});
test('The side of a note outside a delegated change is byte exact',async()=>{
 const source='Title:  Fair.\r\nDate: Friday.\r\nVenue: Garden.\r\n';
 const ok=await boundEdit('Edit the date.',source);
 const change=source.replace('Friday','Wednesday');
 assert(ok(change));assert(!ok(change.replaceAll('\r','')));
 assert(!ok(change+'More'));assert(!ok(change.replace('  ',' ')));
 assert(!ok(change.replace('Wednesday','Wednesday.\nDate: Sunday')));
});
test('A title in Markdown keeps its heading marks and the body below',async()=>{
 const before='# The play\n\nSeats: 10\n';
 const ok=await boundEdit('Rewrite the title.',before);
 assert(ok('# New play\n\nSeats: 10\n'));
 for(const bad of ['New play\n\nSeats: 10\n','## New play\n\nSeats: 10\n','# New play\n','# New play\n\nSeats: 80\n'])assert(!ok(bad),bad);
});
test('Fixing a typo inside the title cannot change another part',async()=>{
 const source='Title: Sprng Fair.\nVenue: Hall A.\n';
 const ok=await boundEdit('Fix the typo in the title.',source);
 assert(ok(source.replace('Sprng','Spring')));
 assert(!ok(source.replace('Hall A','Hall B')));
 assert(!ok(source.replace('Sprng','Spring').replace('Hall A','Hall B')));
 assert(!ok(source.replace('Sprng Fair','Winter Market')));
});
test('A delegated venue or date leaves all other labels alone',async()=>{
 for(const [title,old,next] of [['Update the location.','Hall A','Garden'],['Change the event date.','Thursday','Friday'],['Edit the date in this note.','Thursday','Friday']]){
  const ok=await boundEdit(title,springNote);
  assert(ok(springNote.replace(old,next)),title);assert(!ok(springNote.replace('Spring','Autumn')),title);
 }
});
test('A clock edit without a specified value still needs the right clock',async()=>{
 const original='Event starts at 3 pm.\nVenue: Hall A.\n';
 const ok=await boundEdit('Update the start time.',original);
 assert(ok(original.replace('3 pm','4 pm')));
 assert(!ok(original.replace('Hall A','Hall C')));
 assert(!ok(original.replace('3 pm','5 pm').replace('Hall A','Hall C')));
 const bus='Last bus at 3 pm.\nVenue: Hall A.\n';
 assert(!(await boundEdit('Update the start time.',bus))(bus.replace('3 pm','4 pm')));
});
test('An add operation must retain the original note in order',async()=>{
 for(const goal of ['Add a line to this note.', 'Add a sentence at the start.', 'Append a line to this document.', 'Insert a line at the end.', 'Add the new event details to the file.', 'Add a greeting.']){
  const ok=await boundEdit(goal,springNote);
  assert(!ok('Event canceled.\n'),goal);
  assert(!ok('Hello!\n'+springNote.replace('Thursday','Monday')),goal);
  assert(!ok(springNote.replace('Hall A','Hall B')+'Goodbye\n'),goal);
 }
});
test('A literal append accepts exactly the named text at the end',async()=>{
 const ok=await boundEdit('Append "Welcome" to this file.',springNote);
 assert(ok(springNote+'Welcome\n'));
 for(const x of [springNote+'Goodbye\n',springNote+'Welcome\nOther\n','Welcome\n'+springNote,'Welcome\n',springNote+'Welcome!\n',springNote+'Welcome\nWelcome\n'])assert(!ok(x),x);
});
test('A literal addition at the top cannot be placed at the end',async()=>{
 for(const goal of ['Prepend "Welcome" to this file.', 'Put "Welcome" at the top.', 'Add "Welcome" to the top of this file.', 'Insert "Welcome" at the beginning.']){
  const ok=await boundEdit(goal,springNote);
  assert(ok('Welcome\n'+springNote),goal);
  assert(!ok(springNote+'Welcome\n'),goal);assert(!ok('Welcome\n'),goal);
 }
});
test('An added line keeps the previous last line and its final newline',async()=>{
 for(const goal of ['Add a line at the end of this file.','Append a line to the file.','Add a closing line to the end.']){
  const ok=await boundEdit(goal,springNote);
  assert(ok(springNote+'Welcome\n'),goal);
  assert(!ok('Welcome\n'+springNote),goal);
  assert(!ok(springNote+'One\nTwo\n'),goal);
  assert(!ok(springNote.trimEnd()+'More\n'),goal);
 }
});
test('A greeting is a new line before the existing message',async()=>{
 const ok=await boundEdit('Add a greeting.',springNote);
 assert(ok('Hello everyone!\n'+springNote));assert(!ok(springNote+'Hi\n'));assert(!ok('Hello everyone!\nEvent soon.\n'));
});
test('An addition to a structured file creates one member without modifying a sibling',async()=>{
 const old='{"label":"Event","limit":40,"active":true}';
 for(const goal of ['Add a venue to this file.', 'Add the venue to the record.', 'Update the file to include a venue.']){
  const ok=await boundEdit(goal,old,'settings.json');
  const value='{"label":"Event","limit":40,"active":true,"venue":"Garden"}';
  assert(ok(value),goal);
  assert(!ok(value.replace('40','41')),goal);
  assert(!ok(value.replace('"venue"','"location"')),goal);
  assert(!ok('{"label":"Off"}'),goal);
  assert(!ok(value.replace('true','false')),goal);
  assert(!ok(value.replace('true','true,"fee":5')),goal);
 }
});
test('An added property cannot overwrite an existing one or create duplicates',async()=>{
 const before='{"label":"Event","venue":"Old"}';
 const ok=await boundEdit('Add a venue to the file.',before,'settings.json');
 assert(!ok('{"label":"Event","venue":"New"}'));
 assert(!ok('{"label":"Event","venue":"Old","venue":"New"}'));
 const item=await boundEdit('Add a venue to the file.','{"venue":false,"label":"Old"}','settings.json');
 assert(!item('{"venue":"New","label":"Old"}'));
});
test('A new property keeps exact large numbers and nested members intact',async()=>{
 const before='{"label":"Event","notes":[1,{"id":9007199254740992}]}';
 const ok=await boundEdit('Add a venue to this document.',before,'settings.json');
 const next=before.slice(0,-1)+',"venue":"Front"}';
 assert(ok(next));assert(!ok(next.replace('992','993')));
 assert(!ok(next.replace('[1,','[2,')));assert(!ok(next.replace('Front','')));
});
test('An unsupported addition cannot authorize rewriting a number',async()=>{
 const before='{"doubleClickMs":0,"label":"Registration"}';
 const ok=await boundEdit('Add the new event details to the file.',before,'settings.json');
 assert(!ok(before.replace(':0',':697')));
});
test('A greeting or title for another destination does not authorize an edit',async()=>{
 for(const title of ['Add a greeting to my response.','Put "Hello" in the chat.','Append a greeting to the other file.','Add a line at the end of my email.','Edit the title in the calendar.','Change the title next week.','Add a greeting after I confirm.']){
  const ok=await boundEdit(title,springNote);
  assert(!ok('Hello\n'+springNote),title);assert(!ok(springNote.replace('Spring','New')),title);
 }
});
test('A plain request to rewrite the whole document is still a valid task',async()=>{
 const ok=await boundEdit('Rewrite this document.',springNote);
 assert(ok('A better version.\n'));
});
