const labels={none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max',off:'Off',on:'On',skip:'Off'};
const label=v=>Object.hasOwn(labels,v)?labels[v]:'Default';
// Earlier builds recorded the shortcut as a level. Only an explicit speed
// field can describe a native Fast request.
export const paceLabel=p=>{
  const level=label(p?.level);
  const reasoning=['On','Off'].includes(level)?'Thinking '+level.toLowerCase():level+' reasoning';
  return reasoning+' · '+(p?.speed==='fast'?'Fast':'Standard')+' speed';
};
export function localCheckText(turns){
  const items=turns.filter(t=>t.provider==='local');
  if(!items.length)return '';
  const fingerprinted=items.filter(t=>t.localVersion?.digest).length;
  return fingerprinted===items.length?
    'Before each local turn, Flux checks the model name, size and version reported by Ollama.':
    items.every(t=>t.localVersion?.size)?
    'Flux checks names and sizes. A version is unavailable for at least one local model. A same-size replacement may go undetected.':
    'This earlier plan may identify local models by name alone. Preview a new request to check the version.';
}
function create(tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  return el;
}

// Both previews use the same independent, native selects. Read the actual
// controls again on approval. No choice is copied into the next round.
export function intelligence(host,turns,controls,{sample=false,onSpeedChange=()=>{}}={}){
  const section=create('details','intel');
  const summary=create('summary',null,'Intelligence & speed');
  const count=create('span');
  count.setAttribute('aria-live','polite');
  summary.append(count);section.append(summary);
  const note=t=>section.append(create('p','intel-help',t));
  if(sample)note('Practice only. These example settings use no credits and do not change the sample replies.');
  note('Reasoning sets how much the model thinks. Speed sets how quickly it replies. Each new round starts at Standard.');
  const hasFast=controls.some(c=>c.speeds.includes('fast'));
  if(hasFast)note('Fast can use more of your plan or credits. It keeps your reasoning level.');
  const fields=turns.map((turn,i)=>{
    const c=controls[i],row=create('div','intel-row');
    const name=(i+1)+'. '+turn.role;
    const person=create('div','intel-person',name);
    const model=turn.name||c.model||turn.model||({claude:'Claude',local:'Local',codex:'Codex'})[turn.provider];
    person.append(create('small',null,model));row.append(person);
    function field(cls,text,values){
      const caption=create('label','intel-field',text);
      const select=create('select',cls);
      select.setAttribute('aria-label',text+' for '+name+' · '+model);
      for(const [value,display] of values)select.add(new Option(display,value));
      select.disabled=values.length===1;
      caption.append(select);row.append(caption);
      return select;
    }
    const local=turn.provider==='local';
    const start=local&&c.efforts.includes('off')?'Default · Off':
      local&&c.efforts.includes('low')?'Default · Low':'Default';
    const effort=field('intel-level','Reasoning',[['default',start],...c.efforts.map(v=>[v,label(v)])]);
    const speed=field('intel-speed','Speed',c.speeds.map(v=>[v,v==='fast'?'Fast':'Standard']));
    section.append(row);
    return {effort,speed};
  });
  if(turns.some(t=>t.provider==='claude'))note('Claude reports its model after a request starts. Flux stops a changed model’s reply, though the request may count toward usage. Claude may limit reasoning by model. Its paid Fast mode is unavailable on this connection.');
  if(turns.some(t=>t.provider==='local'))note('Local speed depends on your computer. Thinking controls vary by model.');
  if(turns.some((t,i)=>t.provider==='codex'&&controls[i].speeds.length===1))
    note('Fast uses more of your plan. Flux offers it only when the model supports it and Codex reports no credits available.');
  const read=()=>fields.map(({effort,speed})=>({level:effort.value,speed:speed.value}));
  function update(){
    const selected=read();
    const fast=selected.filter(c=>c.speed==='fast').length;
    const custom=selected.filter(c=>c.level!=='default').length;
    count.textContent=fast?fast+' Fast · '+(selected.length-fast)+' Standard':(custom?custom+(custom===1?' level set · ':' levels set · '):'')+'Standard';
    onSpeedChange(fast);
  }
  for(const f of fields)f.effort.onchange=f.speed.onchange=update;
  update();host.append(section);
  return read;
}


// Only the server's positions are adjustable. A fresh preview always opens
// at Standard, with each role's prior level selected.
export function resumeControls(host,turns,{fastEligible=[],levelOptions=[]},onChange=()=>{}){
  const fields=turns.map((turn,i)=>{
    const mount=host.querySelector('[data-resume-speed="'+i+'"]');
    const options=levelOptions[i]||[];
    const group=create('span','resume-controls');
    function select(name,kind,values){
      const caption=create('label','resume-field',name);
      const control=create('select',kind);
      const model=turn.pace?.model||turn.name||turn.model||turn.provider;
      control.setAttribute('aria-label',name+' for remaining turn '+(i+1)+' · '+turn.role+' · '+model);
      for(const [key,text] of values)control.add(new Option(text,key));
      caption.append(control);group.append(caption);
      control.onchange=update;
      return control;
    }
    const level=options.length>1?select('Reasoning','resume-level',options.map(v=>[v,label(v)])):null;
    const speed=fastEligible.includes(i)?select('Speed','resume-speed',[['standard','Standard'],['fast','Fast']]):null;
    if(speed||level){
      const row=mount.closest('.team-stages li');
      if(row){row.classList.add('adjustable');row.append(group)}
      else mount.after(group);
    }
    return {i,level,speed,mount};
  });
  const read=()=>({
    resumeFast:fields.filter(f=>f.speed?.value==='fast').map(f=>f.i),
    resumeLevels:fields.filter(f=>f.level&&f.level.value!==turns[f.i].pace.level)
      .map(f=>({position:f.i,level:f.level.value}))
  });
  function update(event){
    for(const {i,level,speed,mount} of fields){
      if(!speed&&!level)continue;
      const pace=turns[i].pace;
      mount.textContent=paceLabel({level:level?.value??pace.level,speed:speed?.value??'standard'});
    }
    onChange(read().resumeFast.length);
    const row=event?.currentTarget?.closest('.adjustable');
    if(row)requestAnimationFrame(()=>row.scrollIntoView({block:'nearest'}));
  }
  update();
  return read;
}
