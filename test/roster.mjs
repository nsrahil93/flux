import assert from 'node:assert/strict';
import test from 'node:test';
import {confirmLocalReview,localPair,localDisplay,localComparison} from '../server/reviewPolicy.js';
const fingerprints=names=>new Map(names.map((name,index)=>[name,(index+1).toString(16).padStart(64,'0')]));
import {chooseTeam,reviewTeam} from '../server/roster.js';

const shape=team=>team.turns.map(t=>[t.stage,t.role,t.provider]);
const issue=status=>({status});
test('Manual is the default and keeps the builder on the final turn',()=>{
  const team=chooseTeam({text:'Debug a JavaScript bug'});
  assert.deepEqual(shape(team),[[1,'Orchestrator','codex'],[2,'Builder','claude'],[3,'Auditor','codex'],[4,'Builder','claude']]);
  assert.deepEqual(team,chooseTeam({text:'Write a cover letter',dynamic:false,mode:'round'}));
  assert.match(team.turns.at(-1).task,/review corrections/);
});
test('Parallel sends two assignments at stage 2, then a final synthesis',()=>{
  const assignments={orchestrator:'claude',builder:'codex',specialist:'claude',auditor:'claude'};
  const team=chooseTeam({mode:'parallel',assignments});
  assert.deepEqual(shape(team),[[1,'Orchestrator','claude'],[2,'Builder','codex'],[2,'Specialist','claude'],[3,'Auditor','claude']]);
  assert.match(team.turns[3].task,/final answer/);
  assert.match(team.turns[2].task,/independently/);
});
test('Manual never reassigns a missing provider or adds a role in Solo',()=>{
  assert.throws(()=>chooseTeam({mode:'solo',available:['claude']}),issue(409));
  assert.throws(()=>chooseTeam({available:['codex']}),issue(409));
  assert.deepEqual(shape(chooseTeam({mode:'solo',available:['claude'],assignments:{orchestrator:'claude'}})),[[1,'Orchestrator','claude']]);
  const same=chooseTeam({available:['codex'],assignments:{builder:'codex'}});
  assert.ok(same.turns.every(t=>t.provider==='codex'));
  assert.match(same.reason,/same provider/);
});
test('Dynamic routing matches the requested artifact and keeps the audit separate',()=>{
  for(const [text,topic,provider] of [
    ['Write a Python script to compare CSV files','coding','codex'],
    ['Check the Builder draft of registration.json','coding','codex'],
    ['Check the Builder proposal of registration.json','coding','codex'],
    ['Rewrite this function to permit two separate registrations','coding','codex'],
    ['Draft an invitation about JSON','writing','claude'],
    ['Write release notes about Python changes','writing','claude'],
    ['Draft a memo on the new React app','writing','claude'],
    ['Write unit tests for a TypeScript module','quality assurance','codex'],
    ['Prepare a release plan for the app','project planning','claude'],
    ['Compare project management software and cite sources','research','claude'],
    ['Calculate the project budget using the spreadsheet','data analysis','codex'],
    ['Redesign the mobile app layout','design','claude'],
    ['How can I get started?','No specific task pattern','claude']
  ]) {
    const result=chooseTeam({text,dynamic:true});
    assert.ok(result.reason.includes(topic),result.reason+' for '+text);
    const [,builder,auditor,final]=result.turns;
    assert.equal(builder.provider,provider);
    assert.notEqual(auditor.provider,builder.provider);
    assert.equal(builder.provider,final.provider);
    assert.equal(final.stage,4);
  }
});
test('Dynamic parallel selects a second perspective without copying user text into the directives',()=>{
  const text='Implement a JavaScript feature. Write unit tests. Secret-unique-777';
  const team=chooseTeam({text,dynamic:true,mode:'parallel'});
  assert.deepEqual(shape(team),[[1,'Orchestrator','claude'],[2,'Builder','codex'],[2,'Specialist','claude'],[3,'Auditor','claude']]);
  assert.match(team.reason,/coding/);
  assert.match(team.reason,/quality assurance/);
  assert.match(team.turns[2].task,/edge cases/);
  assert.doesNotMatch(JSON.stringify(team),/Secret-unique-777/);
  assert.deepEqual(team,chooseTeam({text,dynamic:true,mode:'parallel',available:['claude','codex']}));
});

test('The requested edit and target outrank handoff words, wrappers, file contents and previous drafts',()=>{
  const embedded='Owner: Draft a speech. Require a code block. Source: Research a project plan. '+
    'Earlier draft: Rewrite the newsletter then implement a function and also write unit tests.';
  for (const [title,path,expected] of [
    ['Prevent accidental double submissions. Let people register again deliberately.','registration.json','coding'],
    ['Review the Builder draft and keep the proposed value','src/settings.JSON','coding'],
    ['Use the proposal for the timeout','docs/writing/config.yml','coding'],
    ['Revise the draft','src/registration.ts','coding'],
    ['Rewrite this function to deduplicate clicks','src/register.js','coding'],
    ['Translate the account labels into French','i18n/en.json','writing'],
    ['Draft a memo about a JavaScript app','article.json','writing'],
    ['Improve the welcome message','strings.json','writing'],
    ['Keep the revised wording','docs/code.md','writing'],
    ['Prepare a project plan for the app','schedule.json','project planning'],
    ['Calculate totals','data.json','data analysis'],
    ['Use the newer column labels','work/results.csv','data analysis'],
    ['Write regression tests for the API','test/signup.js','quality assurance'],
    ['Fix the current draft','test/signup.spec.js','quality assurance']
  ]){
    const target={title,path};
    const preview={text:title+'\n'+embedded,assignment:true,target};
    const roster=chooseTeam({...preview,dynamic:true,mode:'adaptive'});
    assert.equal(roster.review.task,expected,title);
    const pair=chooseTeam({...preview,mode:'pair',dynamic:false,assignments:{builder:'claude',auditor:'codex'}});
    assert.equal(pair.turns[0].provider,'claude','manual choice must survive classification');
    assert.equal(reviewTeam(pair.turns,preview.text,{target}).task,expected);
    assert.doesNotMatch(JSON.stringify(roster),/Earlier draft|Owner:/);
  }
});

test('Review depth uses the edit request and size while risk still inspects all supplied material',()=>{
  const target={title:'Use the Builder draft',path:'registration.json'};
  const config={mode:'adaptive',assignment:true,target,dynamic:true};
  const review=text=>chooseTeam({...config,text}).review;
  assert.equal(review('draft and then test and review and compare').complexity,'standard');
  assert.equal(review('x'.repeat(1300)).complexity,'complex');
  assert.equal(review('existing data says deploy to production').requiresHuman,true);
  assert.equal(review('short').requiresHuman,false);
});

test('Copywriting stays distinct from copying files and implementing clipboard behavior',()=>{
  for(const [title,path,expected] of [
    ['Draft copy for the code of conduct page','conduct.html','writing'],
    ['Write the website copy about our API','landing.tsx','writing'],
    ['Polish the landing page copy','index.html','writing'],
    ['Update the signup button copy','translations.json','writing'],
    ['Copy edit the FAQ','faq.html','writing'],
    ['Copy-edit the checkout instructions','help.html','writing'],
    ['Copyedit the code of conduct','guidelines.html','writing'],
    ['Rewrite the code of conduct','code.html','writing'],
    ['Copy the HTML file to the public folder','index.html','coding'],
    ['Copy registration.json to settings.json','settings.json','coding'],
    ['Write a copy of the config file','settings.json','coding'],
    ['Update the copy button in the app','controls.tsx','coding'],
    ['Implement copy to clipboard for the welcome message','controls.js','coding'],
    ['Prepare a project plan to write page copy','plan.md','project planning'],
    ['Write unit tests for copy functionality','copy.spec.ts','quality assurance']
  ]){
    for(const target of [undefined,{title,path}]){
      const config={text:title,target,assignment:!!target,dynamic:true,mode:'adaptive'};
      const result=chooseTeam(config);
      assert.equal(result.review.task,expected,title);
      const local=chooseTeam({...config,dynamicScope:'local',available:['local'],
        localModels:['fixture-coder','fixture-writer','fixture-planner','fixture-critic']});
      assert.equal(local.review.task,expected);
      if(expected==='writing'||expected==='coding'){
        assert.equal(result.turns.find(t=>t.role==='Builder').provider,expected==='writing'?'claude':'codex');
        assert.equal(local.turns.find(t=>t.role==='Builder').model,expected==='writing'?'fixture-writer':'fixture-coder');
      }
    }
  }
});

test('Grouped data summaries route to analysis while prose about the same data stays writing',()=>{
  for(const [title,expected] of [
    ['Summarise sign-ups by day','data analysis'],
    ['Summarize signups per week','data analysis'],
    ['Summarize orders by product','data analysis'],
    ['Summarise revenue grouped by region','data analysis'],
    ['Summarize this CSV with totals for each category','data analysis'],
    ['Summarise the CSV report for the newsletter','writing'],
    ['Summarize day-by-day sign-ups in plain English','writing'],
    ['Summarise sign-ups by day in a short email','writing'],
    ['Draft a memo about monthly sign-ups in this CSV','writing'],
    ['Write a script to summarize sales by week','coding'],
    ['Prepare a project plan to summarise sales by day','project planning']
  ]){
    for(const target of [undefined,{title,path:'events.CSV'}]){
      const config={text:title,target,assignment:!!target,dynamic:true,mode:'adaptive'};
      const team=chooseTeam(config);
      assert.equal(team.review.task,expected,title);
      assert.equal(reviewTeam(team.turns,title,{target}).task,expected);
      const local=chooseTeam({...config,dynamicScope:'local',available:['local'],
        localModels:['fixture-math','fixture-writer','fixture-coder','fixture-planner']});
      assert.equal(local.review.task,expected);
      if(expected==='data analysis')assert.equal(local.turns.find(t=>t.role==='Builder').model,'fixture-math');
      if(expected==='writing')assert.equal(local.turns.find(t=>t.role==='Builder').model,'fixture-writer');
    }
  }
});

test('Every dynamic format uses the same configuration category in all four provider scopes',()=>{
  const title='Prevent repeat clicks. Keep the draft if both cases pass.';
  const input={text:title+'\nWrite an article about agents.',target:{title,path:'registration.json'},
    assignment:true,dynamic:true,available:['codex','claude','local'],localModels:['writer','coder','critic']};
  for(const mode of ['adaptive','pair','solo','round','parallel']){
    for(const dynamicScope of ['hosted','local','first','mixed']){
      const team=chooseTeam({...input,mode,dynamicScope});
      const author=team.turns.find(x=>x.role==='Builder')||team.turns[0];
      assert.equal(author.provider,dynamicScope==='hosted'?'codex':'local',mode+' '+dynamicScope);
      if(author.provider==='local')assert.equal(author.model,'coder');
      assert.match(team.reason,/coding/);
      if(['local','first'].includes(dynamicScope))assert.ok(team.turns.every(x=>x.provider==='local'));
    }
  }
});

test('File review history belongs to the author of the final proposed file',()=>{
  const target={title:'Adjust the delay',path:'registration.json'};
  const evidence=['a','b','c'].map((model,i)=>({provider:'local',model,task:'coding',passed:i+1,total:3}));
  const assignments={orchestrator:'local',builder:'local',auditor:'local',specialist:'local'};
  for(const mode of ['round','parallel','pair','solo']){
    const {turns}=chooseTeam({mode,text:'Sample',target,available:['local'],assignments});
    const models={Orchestrator:'a',Builder:'b',Auditor:'c',Specialist:'b'};
    for(const turn of turns)turn.model=models[turn.role];
    const review=reviewTeam(turns,'Sample',{target,evidence});
    assert.equal(review.history.scope,'model');
    assert.equal(review.history.total,3);
    assert.equal(review.history.passed,mode==='round'?2:mode==='solo'?1:3);
  }
});
test('Dynamic Solo uses the only connection and never creates extra turns',()=>{
  for(const id of ['codex','claude']){
    const cfg={dynamic:true,text:'Debug my Python script',available:[id,id]};
    const result=chooseTeam({...cfg,mode:'solo'});
    assert.deepEqual(shape(result),[[1,'Orchestrator',id]]);
    assert.match(result.reason,/only connected/);
    assert.throws(()=>chooseTeam({...cfg,mode:'parallel'}),issue(409));
    assert.throws(()=>chooseTeam(cfg),issue(409));
  }
  assert.throws(()=>chooseTeam({dynamic:true,mode:'solo',available:[]}),issue(409));
});
test('Unexpected inputs fail before dispatch',()=>{
  for(const config of [{available:['local']},{available:'codex'},{mode:'custom'},{dynamic:'yes'},{text:{}},{assignments:{builder:'__proto__'}},{assignments:{auditor:''}}])
    assert.throws(()=>chooseTeam(config),issue(400));
});

test('Draft and review has precisely two ordered turns and can keep the first plan in context',()=>{
  const p=chooseTeam({mode:'pair',dynamic:true,text:'Draft an invitation'});
  assert.deepEqual(shape(p),[[1,'Builder','claude'],[2,'Auditor','codex']]);
  assert.throws(()=>chooseTeam({mode:'pair',dynamic:true,available:['codex']}),issue(409));
});
test('Local models are manual only, work in every role, and never make a hosted role implicit',()=>{
  const assignments={orchestrator:'local',builder:'local',specialist:'local',auditor:'local'};
  for(const mode of ['round','parallel','solo','pair']){
    const local=chooseTeam({assignments,mode,available:['local']});
    assert.ok(local.turns.every(t=>t.provider==='local'));
    assert.match(local.reason,/on this computer/);
    const dynamic=chooseTeam({dynamic:true,mode,available:['local','codex','claude'],assignments});
    assert.ok(dynamic.turns.every(t=>t.provider!=='local'));
    assert.throws(()=>chooseTeam({mode,dynamic:true,available:['local']}),issue(409));
  }
  assert.throws(()=>chooseTeam({mode:'pair',assignments:{builder:'local'},available:['local','codex']}),issue(400));
  const pair=chooseTeam({mode:'pair',assignments:{builder:'local',auditor:'codex'},available:['local','codex']});
  assert.match(pair.reason,/mixed team/);
  assert.deepEqual(shape(pair),[[1,'Builder','local'],[2,'Auditor','codex']]);
});

test('Local routing uses task type and stable model names, then user preference for ties',()=>{
  const localModels=['qwen-coder:7b','fixture-writer','qa-critic','deep-planner','research-chat','math-9b','designer-vl','assistant'];
  const cfg={available:['local'],dynamic:true,dynamicScope:'local',localModels,localVersions:fingerprints(localModels),localModel:'assistant'};
  for(const [text,expected] of [
    ['Debug this API','qwen-coder:7b'],['Draft an email','fixture-writer'],['Write unit tests','qa-critic'],
    ['Plan a vacation','deep-planner'],['Research possible venues','research-chat'],
    ['Calculate my budget','math-9b'],['Design a logo','designer-vl']
  ]){
    const a=chooseTeam({...cfg,text}),b=chooseTeam({...cfg,text,localModels:[...localModels].reverse()});
    assert.deepEqual(a,b);
    assert.equal(a.turns[1].model,expected);
    assert.equal(a.turns[3].model,expected);
    assert.notEqual(a.turns[2].model,expected);
    assert.ok(a.turns.every(t=>t.provider==='local'));
  }
  const tie={...cfg,text:'Debug this program',localModels:['a-coder','b-coder'],localModel:'b-coder'};
  assert.equal(chooseTeam(tie).turns[1].model,'b-coder');
  assert.equal(chooseTeam({...tie,localModel:'absent'}).turns[1].model,'a-coder');
  assert.throws(()=>chooseTeam({...cfg,localModels:[]}),issue(409));
  assert.throws(()=>chooseTeam({...cfg,dynamicScope:'unknown'}),issue(400));
});
test('Mixed teams use local builders and hosted review, while mixed solo always stays local',()=>{
  const cfg={dynamic:true,dynamicScope:'mixed',available:['codex','claude','local'],localModels:['writer','coder'],text:'Draft a memo'};
  for(const mode of ['pair','round','parallel']){
    const team=chooseTeam({...cfg,mode});
    assert.ok(team.turns.some(t=>t.role==='Builder'&&t.provider==='local'&&t.model==='writer'));
    assert.ok(team.turns.some(t=>t.role==='Auditor'&&t.provider==='claude'&&!t.model));
    assert.throws(()=>chooseTeam({...cfg,mode,available:['local']}),issue(409));
    assert.throws(()=>chooseTeam({...cfg,mode,available:['codex','claude']}),issue(409));
  }
  assert.equal(chooseTeam({...cfg,mode:'solo',available:['local']}).turns[0].provider,'local');
});

test('Adaptive team size follows task complexity and real reviewer availability',()=>{
  const config={mode:'adaptive',dynamic:true};
  const short=chooseTeam({...config,text:'Draft a memo'});
  assert.equal(short.review.kind,'none');
  assert.equal(short.review.requiresHuman,false);
  assert.equal(short.turns.length,1);
  const routine=chooseTeam({...config,text:'Implement a function'});
  assert.deepEqual(shape(routine),[[1,'Builder','codex'],[2,'Auditor','claude']]);
  assert.equal(routine.review.kind,'independent');
  const risk=chooseTeam({...config,text:'Deploy the app to production',available:['codex']});
  assert.deepEqual(shape(risk),[[1,'Orchestrator','codex'],[2,'Builder','codex'],[3,'Auditor','codex']]);
  assert.equal(risk.review.kind,'self');
  assert.equal(risk.review.requiresHuman,true);
  assert.equal(risk.review.label,'Self-reviewed');
  const complex=chooseTeam({...config,text:'Refactor the Python API',dynamicScope:'local',available:['local'],
    localModels:['coder','assistant','critic'],localVersions:fingerprints(['coder','assistant','critic'])});
  assert.equal(complex.review.complexity,'complex');
  assert.deepEqual(complex.turns.map(t=>t.role),['Orchestrator','Builder','Specialist','Auditor']);
  assert.equal(new Set(complex.turns.map(t=>t.model)).size,3);
  assert.equal(chooseTeam({...config,text:'Draft a memo',reviewRequired:true}).review.requiresHuman,true);
  assert.equal(chooseTeam({...config,text:'Continue',context:'Delete files'}).review.requiresHuman,true);
  assert.throws(()=>chooseTeam({...config,dynamic:false}),issue(400));
});

test('Adaptive routing compares verified results only within the same task and model',()=>{
  const config={mode:'adaptive',text:'Implement an API',dynamic:true,dynamicScope:'first',
    available:['local','codex','claude'],localModels:['coder','critic','assistant'],localVersions:fingerprints(['coder','critic','assistant'])};
  const coder={task:'coding',provider:'local',model:'coder',passed:0,total:4};
  const other={task:'coding',provider:'local',model:'critic',passed:4,total:4};
  const same=chooseTeam({...config,evidence:[{...coder,task:'writing'},{...coder,model:'coder:old'}]});
  assert.equal(same.turns[0].model,'coder');
  assert.equal(same.review.history.total,0);
  const measured=chooseTeam({...config,evidence:[coder,other]});
  assert.equal(measured.turns[0].model,'critic');
  assert.equal(measured.turns.at(-1).model,'assistant');
  assert.equal(measured.review.history.passed,4);
  assert.ok(measured.turns.every(t=>t.provider==='local'));
  assert.match(measured.reason,/new preview and approval/);
  const oneMiss=chooseTeam({...config,evidence:[{...coder,total:1}]});
  assert.equal(oneMiss.turns[0].model,'coder');
  assert.equal(oneMiss.turns.length,4);
  assert.match(oneMiss.review.reason,/extra review/);
  assert.throws(()=>chooseTeam({...config,localModels:[]}),issue(409));
  const hosted=chooseTeam({...config,dynamicScope:'hosted',connections:{codex:{model:'current'}},
    evidence:[{...coder,model:'old',provider:'codex'}]});
  assert.equal(hosted.turns[0].provider,'codex');
  assert.equal(hosted.review.history.total,0);
});

for(const mode of ['adaptive','round','pair','parallel']){
  test('Same local file under two names cannot count as two reviewers in '+mode,()=>{
    const primary='coder:current',copy='coder:spare',other='general:small',third='helper:1b';
    const localModels=[copy,primary,other,third],localVersions=fingerprints(localModels);
    localVersions.set(copy,localVersions.get(primary));
    const prefs={available:['local'],text:'Refactor a JavaScript function',dynamic:true,dynamicScope:'local',
      mode,localVersions,localModel:primary,assignment:true};
    const select=names=>chooseTeam({...prefs,localModels:names});
    const audit=r=>r.turns.find(t=>t.role==='Auditor').model;
    const aliases=select([primary,copy]);
    assert.ok(aliases.turns.every(t=>t.model===primary));
    assert.match(aliases.review?.reason||aliases.reason,/same local model/);
    if(mode==='adaptive')assert.equal(aliases.review.kind,'self');
    const distinct=select([primary,copy,other]);
    assert.equal(audit(distinct),other);
    assert.ok(distinct.turns.every(t=>t.model!==copy));
    assert.equal(audit(select([other,copy,primary])),other);
    const three=select(localModels);
    assert.equal(audit(three),other);
    if(mode==='parallel'||mode==='adaptive')assert.equal(three.turns.find(t=>t.role==='Specialist').model,third);
    localVersions.delete(copy);
    assert.equal(audit(select([primary,copy,other])),other);
    assert.equal(audit(select([primary,copy])),primary);
    localVersions.delete(primary);
    const unknown=select([primary,other]);
    assert.equal(audit(unknown),primary);
    assert.match(unknown.review?.reason||unknown.reason,/could not confirm/);
    assert.ok(unknown.turns.every(t=>t.provider==='local'));
  });
}

test('Verify the original local roles before allowing an older handoff to resume',()=>{
  const turn=(role,model,digest)=>({role,model,provider:'local',localVersion:{size:500,digest}});
  const a='1'.repeat(64),b='2'.repeat(64);
  const original=turn('Builder','first',a),other=turn('Auditor','other',b),team=[original,other];
  const review={kind:'independent'};
  assert.doesNotThrow(()=>confirmLocalReview(team,review));
  for(const alternate of [turn('Auditor','other',a),turn('Auditor','other'),turn('Auditor','first',b),
    turn('Auditor','other','bad')]){
    assert.throws(()=>confirmLocalReview([original,alternate],review),{status:409});
  }
  assert.doesNotThrow(()=>confirmLocalReview([original,{...original,role:'Auditor'}],{kind:'self'}));
  assert.doesNotThrow(()=>confirmLocalReview([original,{...other,provider:'claude'}],review));
});

test('Two local versions keep the reviewer separate from both parallel drafts',()=>{
  const names=['coder:7b','writer:1b','helper:3b'];
  for(const dynamicScope of ['first','local']){
    const select=count=>chooseTeam({available:['local'],text:'Refactor a JavaScript file',mode:'parallel',
      dynamic:true,dynamicScope,localModels:names.slice(0,count),localModel:names[0],localVersions:fingerprints(names)});
    const two=select(2);
    const role=(r,who)=>r.turns.find(t=>t.role===who).model;
    assert.equal(role(two,'Builder'),role(two,'Specialist'));
    assert.notEqual(role(two,'Builder'),role(two,'Auditor'));
    assert.match(two.reason,/Builder also handles the Specialist/);
    const job=two.turns.find(t=>t.role==='Specialist').task;
    assert.match(job,/share the Builder/);assert.doesNotMatch(job,/independently from the builder/i);
    const three=select(3);
    assert.equal(new Set(['Builder','Specialist','Auditor'].map(who=>role(three,who))).size,3);
    assert.doesNotMatch(three.reason,/Builder also handles the Specialist/);
  }
});
test('Old local reviews show only provable assignments without modifying evidence',()=>{
  const line=(role,model,digest)=>({role,model,provider:'local',localVersion:{size:16,digest}});
  const x='a'.repeat(64),y='b'.repeat(64),b=line('Builder','x',x),a=line('Auditor','y',x);
  const review=Object.freeze({kind:'independent',requiresHuman:true,reason:'Earlier review'});
  const c=Object.freeze({line:1,digest:y,matches:true,self:false});
  assert.equal(localPair([b,a]),'same');
  assert.equal(localPair([b,line('Auditor','y',y)]),'different');
  assert.equal(localPair([b,line('Auditor','x',y)]),'unknown');
  assert.equal(localPair([b,line('Auditor','y')]),'unknown');
  assert.equal(localPair([b,{...a,provider:'claude'}]),null);
  assert.equal(localPair([b]),null);
  for(const value of ['unknown','same','missing']){
    const corrected=localDisplay(review,value);
    assert.equal(corrected.kind,value==='same'?'self':'unverified');
    assert.equal(corrected.requiresHuman,true);
    assert.match(corrected.reason,/Human review is still required/);
    assert.equal(localComparison(c,value).identityNote,value);
    assert.equal(localComparison(c,value).self,value==='same');
    assert.equal(localComparison(c,value).digest,y);
    assert.equal(localDisplay(corrected,value),corrected);
  }
  for(const value of ['different',undefined,null]){
    assert.equal(localDisplay(review,value),review);
    assert.equal(localComparison(c,value),c);
  }
  for(const kind of ['self','none']){
    const existing={kind};
    assert.equal(localDisplay(existing,'same'),existing);
  }
});

test('A second name with no fingerprint is unverified while the actual reviewer remains the builder',()=>{
 const a='1'.repeat(64),b='2'.repeat(64),names=['coder','other'];
 for(const mode of ['round','adaptive','pair']){
  for(const versions of [new Map([['coder',a]]),new Map([['other',b]]),new Map()]){
   const cfg={mode,text:'Implement the double-click fix in JSON.',dynamic:true,dynamicScope:'local',
    localModel:'coder',localModels:names,available:['local'],localVersions:versions};
   const p=chooseTeam(cfg),check=p.review||reviewTeam(p.turns,cfg.text,cfg);
   assert.equal(check.kind,'self');
   assert.equal(new Set(p.turns.map(t=>t.model)).size,1);
   assert.equal(check.reviewerUnverified,true);
   assert.equal(check.label,'Second reviewer unverified');
   assert.match(check.reason,/same model|one model|itself|self-check/i);
   assert.equal(JSON.stringify(check).includes(a),false);
  }
 }
});
test('Known aliases, one known model and genuinely distinct reviewers retain their accurate labels',()=>{
 const d='1'.repeat(64);
 for(const [names,versions,kind] of [
  [['coder'],new Map([['coder',d]]),'self'],
  [['coder','other'],new Map([['coder',d],['other',d]]),'self'],
  [['coder','other'],fingerprints(['coder','other']),'independent']]){
   const cfg={mode:'adaptive',text:'Review my function.',dynamic:true,dynamicScope:'local',
     localModel:'coder',available:['local'],localModels:names,localVersions:versions};
   const review=chooseTeam(cfg).review;
   assert.equal(review.kind,kind);assert(!review.reviewerUnverified);
   assert.equal(review.label,kind==='self'?'Self-reviewed':'Separate reviewer');
 }
});
