// Exercise the in-memory practice workflow. No server, file, browser or AI is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {checks,initial,lineup,move,presets} from '../web/rehearsal.js';

const roles=['Orchestrator','Builder','Auditor','Builder'];
const teams={
  local:{fixed:['local','local','local','local'],dynamic:['local','local','local','local']},
  mixed:{fixed:['claude','local','claude','local'],dynamic:['codex','local','codex','local']},
  hosted:{fixed:['codex','claude','codex','claude'],dynamic:['claude','codex','claude','codex']}
};
const pass=list=>list.map(row=>row.ok);
const unchanged=(state,...events)=>{
  const snapshot=structuredClone(state);
  for(const event of events){
    assert.deepEqual(move(state,event),snapshot,event+' must be ignored in '+state.phase);
    assert.deepEqual(state,snapshot,'Unexpected mutation by '+event);
  }
};
const run=(state,...events)=>events.reduce((s,e)=>move(s,e),state);
const finish=setup=>run(setup,'preview','start','next','next','next','next');

test('Only supported scope, selection and delay choices produce a practice team',()=>{
  assert.deepEqual(presets,[450,600,900]);
  for(const invalid of [{scope:'other'},{dynamic:'true'},{goal:0},{goal:'600'},{goal:735}]){
    assert.throws(()=>lineup({...initial(),...invalid}));
    assert.throws(()=>move(initial(),'configure',invalid));
  }
  assert.deepEqual(pass(checks(0,600)),[false,true,false]);
  assert.deepEqual(pass(checks(2001,600)),[true,false,false]);
  assert.deepEqual(pass(checks(735,735)),[true,true,false]);
});

for(const [scope,expected] of Object.entries(teams))for(const dynamic of [true,false]){
  const choice=dynamic?'dynamic':'fixed';
  test(scope+' / '+choice+' checks every goal and only saves a corrected draft',()=>{
    for(const goal of presets){
      const setup=move(initial(),'configure',{scope,dynamic,goal});
      unchanged(setup,'start','next','apply','undo','retry','resume','change','stop');
      const preview=move(setup,'preview');
      assert.equal(preview.phase,'preview');
      assert.equal(preview.source,setup.revision);
      assert.equal(preview.original,setup.value);
      assert.deepEqual(preview.team,lineup({scope,dynamic,goal}));
      assert.deepEqual(preview.team.map(t=>t.role),roles);
      assert.deepEqual(preview.team.map(t=>t.provider),expected[choice]);
      for(const t of preview.team){
        const name=t.provider==='local'
          ? (dynamic?(t.role==='Auditor'?'qwen3:1.7b':'qwen2.5-coder:7b'):'Local model')
          : (t.provider==='codex'?'Codex':'Claude');
        assert.equal(t.name,name);
      }
      unchanged(preview,'preview','next','apply','undo','retry','stop','resume','change');
      let s=move(preview,'start');
      for(let step=1;step<=4;step++){
        assert.equal(s.phase,'running');assert.equal(s.step,step);
        assert.equal(s.value,0);assert.equal(s.revision,setup.revision);
        unchanged(s,'preview','start','apply','undo','retry','resume','change');
        s=move(s,'next');
        if(step===1)assert.equal(s.draft,goal+135);
        if(step===2)assert.deepEqual(pass(s.first),[true,true,false]);
        if(step===3)assert.equal(s.draft,goal);
      }
      assert.equal(s.phase,'ready');assert.equal(s.value,0);
      assert.deepEqual(pass(s.first),[true,true,false]);
      assert.deepEqual(pass(s.result),[true,true,true]);
      assert.equal(s.result.at(-1).label,'Exact wait of '+goal+' ms');
      unchanged(s,'preview','start','next','stop','resume','undo','retry');
      const saved=move(s,'apply');
      assert.equal(saved.phase,'saved');assert.equal(saved.before,0);
      assert.equal(saved.value,goal);assert.equal(saved.revision,setup.revision+1);
      unchanged(saved,'preview','start','next','stop','resume','apply','retry');
      assert.deepEqual(move(saved,'configure',{goal:goal===600?450:600}),saved);
      const undone=move(saved,'undo');
      assert.equal(undone.phase,'undone');assert.equal(undone.value,0);
      assert.equal(undone.revision,saved.revision+1);
      unchanged(undone,'apply','undo','next','start','change');
      assert.deepEqual(move(undone,'retry'),{...initial(),scope,dynamic,goal,revision:undone.revision});
      assert.deepEqual(move(undone,'reset'),initial());
    }
  });
}

test('Pause and resume preserve each step and never skip review',()=>{
  let s=run(initial(),'preview','start');
  for(let step=1;step<=4;step++){
    const paused=move(s,'stop');
    assert.deepEqual(paused,{...s,phase:'paused',stops:step});
    unchanged(paused,'next','start','preview','apply','undo','retry','stop','change');
    const resumed=move(paused,'resume');
    assert.deepEqual(resumed,{...s,stops:step});
    s=move(resumed,'next');
  }
  assert.equal(s.phase,'ready');assert.equal(s.stops,4);
  assert.deepEqual(pass(s.result),[true,true,true]);
});

test('Changing a goal, provider scope or selection discards the old preview and draft',()=>{
  const preview=move(initial(),'preview'),running=run(preview,'start','next');
  for(const s of [preview,running,move(running,'stop'),finish(initial())]){
    for(const config of [{goal:900},{scope:'local'},{dynamic:false}]){
      const reset=move(s,'configure',config);
      assert.equal(reset.phase,'setup');assert.equal(reset.changed,true);
      assert.equal(reset.value,s.value);assert.equal(reset.revision,s.revision);
      for(const field of ['team','source','original','draft','first','result'])assert.equal(reset[field],undefined);
      unchanged(reset,'apply','undo','start','next','resume');
      const renewed=move(reset,'preview');
      assert.equal(renewed.changed,false);
      assert.deepEqual(renewed.team,lineup({...s,...config}));
    }
  }
});

test('A changed draft is checked again before ready and again before save',()=>{
  const corrected=run(initial(),'preview','start','next','next','next');
  assert.equal(corrected.step,4);
  const blocked=move({...corrected,draft:735},'next');
  assert.equal(blocked.phase,'blocked');assert.deepEqual(pass(blocked.result),[true,true,false]);
  unchanged(blocked,'apply','undo','next','preview','resume','change');
  assert.deepEqual(move(blocked,'retry'),initial());
  const ready=move(corrected,'next');
  for(const draft of [0,735,2001,'600',undefined])unchanged({...ready,draft},'apply');
  unchanged({...ready,revision:ready.revision+1},'apply');
  const saved=move(ready,'apply');
  unchanged({...saved,revision:saved.revision+1},'undo');
  unchanged({...saved,value:250},'undo');
});

test('A ready label alone cannot authorize a changed original or incomplete checks',()=>{
  const corrected=run(initial(),'preview','start','next','next','next');
  const ready=move(corrected,'next');
  unchanged({...corrected,phase:'ready'},'apply');
  unchanged({...ready,step:4},'apply');
  unchanged({...ready,value:250},'apply');
  unchanged({...ready,original:undefined},'apply');
  unchanged({...ready,source:undefined},'apply');
  for(const result of [undefined,null,[],ready.result.slice(0,2),ready.first])
    unchanged({...ready,result},'apply');
  for(const index of [0,1,2]){
    const result=ready.result.map((check,i)=>i===index?{...check,ok:false}:check);
    unchanged({...ready,result},'apply');
  }
  assert.equal(move(ready,'apply').phase,'saved');
});

for(const phase of ['ready','saved'])test('Revision drift after '+phase+' blocks stale actions and protects the newer edit',()=>{
  const cfg={scope:'mixed',dynamic:false,goal:900};
  const ready=finish(move(initial(),'configure',cfg));
  const original=phase==='saved'?move(ready,'apply'):ready;
  const stale=move(original,'change');
  assert.equal(stale.phase,'stale');assert.equal(stale.value,250);
  assert.equal(stale.revision,original.revision+1);
  unchanged(stale,'apply','undo','next','start','preview','resume','change');
  const retry=move(stale,'retry');
  assert.deepEqual(retry,{...initial(),...cfg,revision:stale.revision,value:250});
  unchanged(retry,'start','apply','undo');
  const fresh=finish(retry);
  assert.equal(fresh.source,stale.revision);assert.equal(fresh.value,250);assert.equal(fresh.original,250);
  const saved=move(fresh,'apply');
  assert.equal(saved.value,900);assert.equal(saved.before,250);
  assert.equal(move(saved,'undo').value,250);
});

test('Interruption reuses exactly two completed replies and requires separate approval',()=>{
  for(const scope of Object.keys(teams))for(const dynamic of [true,false])for(const goal of presets){
    const setup=move(initial(),'configure',{scope,dynamic,goal});
    const preview=move(setup,'preview');
    const normal=run(preview,'start','next');
    const stopped=move(preview,'interrupt');
    assert.deepEqual(stopped,{...normal,phase:'interrupted'});
    assert.equal(stopped.step,2);
    assert.equal(stopped.draft,goal+135);
    unchanged(stopped,'start','startRemaining','next','resume','interrupt','apply','cancelRemaining','stop');
    const review=move(stopped,'reviewRemaining');
    assert.deepEqual(review,{...stopped,phase:'remaining'});
    assert.deepEqual(review.team.slice(review.step).map(t=>t.role),['Auditor','Builder']);
    assert.deepEqual(review.team.slice(review.step).map(t=>t.provider),teams[scope][dynamic?'dynamic':'fixed'].slice(2));
    unchanged(review,'start','next','resume','interrupt','apply','stop','reviewRemaining');
    const cancelled=move(review,'cancelRemaining');
    assert.deepEqual(cancelled,stopped);
    unchanged(cancelled,'startRemaining','next','resume');
    const resumed=run(cancelled,'reviewRemaining','startRemaining');
    assert.deepEqual(resumed,move(normal,'next'));
    assert.equal(resumed.step,3);
    assert.deepEqual(pass(resumed.first),[true,true,false]);
    assert.deepEqual(resumed.team.slice(0,2),stopped.team.slice(0,2));
    unchanged(resumed,'startRemaining','reviewRemaining','cancelRemaining','interrupt','apply');
    const ready=run(resumed,'next','next');
    assert.deepEqual(ready,finish(setup));
    assert.equal(ready.phase,'ready');
    assert.equal(ready.value,0);
    assert.equal(move(ready,'apply').value,goal);
  }
});

test('Changed goals, routing, source or draft cannot reuse a remaining-turn approval',()=>{
  const stopped=run(initial(),'preview','interrupt');
  const review=move(stopped,'reviewRemaining');
  for(const state of [stopped,review]){
    for(const patch of [{scope:'local'},{scope:'mixed'},{goal:450},{dynamic:false}]){
      const next=move(state,'configure',patch);
      assert.equal(next.phase,'setup');
      assert.equal(next.step,0);
      assert.equal(next.changed,true);
      assert.equal(next.team,undefined);
      assert.equal(next.draft,undefined);
      unchanged(next,'reviewRemaining','startRemaining','next','resume','apply');
      const preview=move(next,'preview');
      assert.deepEqual(preview.team,lineup({...state,...patch}));
      unchanged(preview,'startRemaining','cancelRemaining','reviewRemaining');
    }
    assert.deepEqual(move(state,'reset'),initial());
  }
  for(const altered of [{step:1},{revision:2},{value:250},{draft:600},{goal:900},
    {scope:'local'},{team:review.team.slice(1)}]){
    unchanged({...review,...altered},'startRemaining');
  }
});
