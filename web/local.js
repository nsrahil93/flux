// No browser storage, remote assets or HTML from model replies. Only an
// approved plan token can start a turn. Reloading never repeats a request.
const $=id=>document.getElementById(id);
const option=(label,value)=>new Option(label,String(value));
const show=(id,visible)=>{$(id).hidden=!visible};
const say=(id,value)=>{$(id).textContent=value};
const error=message=>{say('notice',message);show('notice',!!message)};
const fields=Array.from($('brief').querySelectorAll('textarea'));
for(const f of fields)f.maxLength=600;
const drafts=new Map();
let state,brief,thread,plan,setup,working=false,poll,expiry;
const draftKey=()=>brief?.project_id+'/'+(thread?.id||'new');
const dirty=()=>!!brief&&fields.some(f=>f.value!==brief[f.name]);
const enabled=()=>state?.settings.localEnabled===true;
const active=()=>!!thread?.active;
const taskKey=()=>String(brief?.project_id);
const available=()=>setup?.models||[];
const roomPath=id=>'room/thread/'+encodeURIComponent(id);
const briefPath=id=>'projects/'+id+'/brief';
const roles={orchestrator:'local',builder:'local',auditor:'local',specialist:'local'};

async function api(path,body,method=body===undefined?'GET':'POST'){
  const response=await fetch('/api/'+path,{method,cache:'no-store',redirect:'error',
    headers:{'X-Flux':'workspace',...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body)});
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value)throw new Error(value?.error||'Flux could not read this workspace. Reopen the page.');
  return value;
}
function block(node,title,body){
  const section=document.createElement('section');
  const label=document.createElement('strong'),copy=document.createElement('pre');
  label.textContent=title;copy.textContent=body;
  section.append(label,copy);node.append(section);
  return section;
}
function controls(){
  const locked=working||active()||!!plan;
  for(const id of ['projects','add','threads','fresh','refresh','connect','pick','mode','include','prior','task','name','cancelCreate'])
    $(id).disabled=locked;
  $('create').querySelector('button').disabled=locked;
  $('projects').disabled=locked||dirty()||!state?.projects.length;
  $('add').disabled=locked||dirty();
  $('connect').disabled=locked||!state;
  $('refresh').disabled=locked||!enabled();
  $('start').disabled=working||!plan;
  $('cancel').disabled=working;
  $('stop').disabled=working||!active();
  for(const f of fields)f.disabled=locked;
  $('save').disabled=$('revert').disabled=locked||!dirty();
  $('prior').disabled=locked||!thread?.messages?.length;
  $('include').disabled=locked||!brief?.text;
  $('mode').querySelector('[value="adaptive"]').disabled=!!$('pick').value;
  const reason=!enabled()?'Enable local access above.':!available().length?'Refresh setup to find a model that fits.':
    $('pick').value&&!available().includes($('pick').value)?'Choose an available model or switch to Auto.':
    dirty()?'Save or discard the brief edits first.':!$('task').value.trim()?'Describe your task above.':'';
  $('plan').disabled=locked||!!reason;
  say('hint',reason||'Review before anything runs.');
  show('review',!!plan);
  show('running',active());
  show('compose',!plan&&!active());
  say('connect',enabled()?'Turn off access':'Enable local access');
  show('refresh',enabled());
  if(brief)say('saved',dirty()?'Unsaved changes · 600 characters per field':
    brief.text?'Saved on this Mac · '+brief.text.length+' / 2,400 including labels':'Your brief is empty.');
}
async function action(fn){
  if(working)return;
  working=true;error('');controls();
  try{await fn()}catch(e){error(e.message||'Check this workspace and try again.')}
  finally{working=false;controls()}
}
function updateModels(){
  $('pick').replaceChildren(option('Auto for each step',''),...available().map(n=>option(n,n)));
  const pin=state.settings.localModel;
  if(enabled()&&!state.settings.dynamic&&pin){
    if(!available().includes(pin))$('pick').add(option(pin+' (unavailable)',pin));
    $('pick').value=pin;
  }
  if($('pick').value&&$('mode').value==='adaptive')$('mode').value='solo';
}
async function discover(){
  setup=null;show('hardware',false);updateModels();
  say('setupTitle','Set up LM Studio');
  say('connection','Turn on local access to find models and check memory. No downloads or sample prompts.');
  if(!enabled())return;
  say('connection','Looking for models on this Mac…');
  try{setup=await api('room/setup')}
  catch(e){say('setupTitle','LM Studio needs attention');say('connection',e.message);return}
  const m=setup.memory;
  say('setupTitle',available().length?'LM Studio · '+available().length+' available':'No model ready');
  say('connection',setup.notice||'One model at a time. Flux leaves models used by other apps in place.');
  say('memory',m.total+' GiB RAM · '+m.available+' GiB available · '+m.free+' GiB free · '+m.budget+' GiB model limit'+
    (m.resident==null?' · Model usage unavailable':' · '+m.resident+' GiB estimated in use by models'));
  $('used').parentElement.hidden=m.resident==null;
  $('used').style.width=Math.min(100,100*(m.resident||0)/m.budget)+'%';
  $('models').replaceChildren();
  for(const row of setup.choices){
    const line=document.createElement('div'),name=document.createElement('b'),note=document.createElement('span');
    name.textContent=row.model;
    note.textContent=(row.loaded?'Loaded':'Installed')+' · about '+row.estimate+' GiB · '+(row.hold||'Fits');
    if(row.hold)note.className='hold';
    line.append(name,note);$('models').append(line);
  }
  show('hardware',true);updateModels();
}
async function configure(access,model=''){
  const settings={dark:!!state.settings.dark,localEnabled:access,dynamic:access&&!model,
    dynamicScope:'local',internet:'offline',autonomy:'supervised',localModel:model,assignments:roles};
  const result=await api('room/settings',{...settings,settingsStamp:state.settingsStamp});
  state.settings=settings;state.settingsStamp=result.settingsStamp;
}
$('connect').onclick=()=>action(async()=>{await configure(!enabled());await discover()});
$('refresh').onclick=()=>action(discover);
$('pick').onchange=()=>action(async()=>{
  try{await configure(true,$('pick').value)}finally{updateModels()}
});

function displayBrief(value){
  brief=value;
  for(const f of fields)f.value=value[f.name]||'';
  say('saved',value.text?'Saved on this Mac · '+value.text.length+' / 2,400 including labels':'Your brief is empty.');
  $('include').checked=false;
}
function projectOptions(){
  $('projects').replaceChildren(...state.projects.map(p=>option(p.name,p.id)));
  if(brief)$('projects').value=taskKey();
}
function threadOptions(){
  const mine=state.threads.filter(t=>t.project===brief.project_id);
  $('threads').replaceChildren(option('New conversation',''),...mine.map(t=>option((t.active?'Working · ':'')+t.title,t.id)));
  $('threads').value=thread?.id||'';
}
function displayThread(row){
  thread=row;
  const box=$('messages'),nearEnd=box.scrollHeight-box.scrollTop-box.clientHeight<60;
  box.replaceChildren();
  for(const m of row?.messages||[]){
    const title=(m.provider==='you'?'You':m.role)+(m.model?' · '+m.model:'')+(m.state==='done'?'':' · '+m.state);
    const part=block(box,title,m.body||(m.state==='running'?'Working locally…':'No completed reply.'));
    if(m.provider==='local'&&m.state==='done'&&!row.active&&m.body&&m.body.length<=600){
      const save=document.createElement('button');
      save.type='button';save.className='link';save.textContent='Use as progress draft';
      save.onclick=()=>{
        if(working||active()||plan||dirty())return error('Finish your current edits or task first.');
        $('brief').elements.namedItem('progress').value=m.body;
        controls();$('brief').elements.namedItem('progress').focus();
      };
      part.append(save);
    }
  }
  show('messages',!!row?.messages.length);
  if(nearEnd)box.scrollTop=box.scrollHeight;
  const current=row?.messages.findLast(m=>m.state==='running');
  say('step',current?current.role+' · '+(current.model||'Preparing local model'):'Working locally…');
}
function chooseThread(row){
  clearTimeout(poll);
  displayThread(row);threadOptions();
  $('task').value=drafts.get(draftKey())||'';
  $('include').checked=$('prior').checked=false;
  $('messages').scrollTop=$('messages').scrollHeight;
  if(active())watch(row.id,row.active);
}
async function readThread(id,project){
  const row=await api(roomPath(id));
  if(row.id!==id||row.project!==project)throw new Error('This conversation no longer belongs to this project.');
  return row;
}
function watch(id,run){
  clearTimeout(poll);
  poll=setTimeout(async()=>{
    if(thread?.id!==id||thread.active!==run)return;
    if(working)return watch(id,run);
    try{
      const row=await readThread(id,brief.project_id);
      if(thread?.id!==id||thread.active!==run)return;
      displayThread(row);
      if(row.active)watch(id,row.active);
      else{
        controls();
        await action(async()=>{
          state=await api('room');threadOptions();
          await discover();
        });
      }
    }catch(e){error('Lost contact with this task. Reopen the page to see its status before trying again.')}
    controls();
  },1200);
}
async function openProject(id){
  if(!id){show('create',true);show('cancelCreate',false);show('projects',false);return}
  const current=await api(briefPath(id));
  if(current.project_id!==id)throw new Error('Reopen this project.');
  const last=state.threads.find(t=>t.project===id&&t.active)||state.threads.find(t=>t.project===id);
  const row=last?await readThread(last.id,id):null;
  displayBrief(current);projectOptions();show('projects',true);chooseThread(row);
  say('title',current.name);say('intro','Write a task below. Choose what follows it from one local model to the next.');
  show('project',true);show('brief',true);show('create',false);show('cancelCreate',true);
  $('more').open=!!(current.corrections||current.scope||current.decisions);
}
$('projects').onchange=()=>action(async()=>{
  const id=Number($('projects').value);
  try{await openProject(id)}finally{projectOptions()}
});
$('threads').onchange=()=>action(async()=>{
  const id=$('threads').value;
  try{chooseThread(id?await readThread(id,brief.project_id):null)}finally{threadOptions()}
});
$('fresh').onclick=()=>{chooseThread(null);controls();$('task').focus()};
$('add').onclick=()=>{show('create',true);$('name').focus()};
$('cancelCreate').onclick=()=>{show('create',false);$('name').value=''};
$('create').onsubmit=e=>{
  e.preventDefault();
  const name=$('name').value.trim();
  if(!name)return error('Give your project a name.');
  action(async()=>{
    if(dirty())throw new Error('Save your brief changes first.');
    if(state.projects.some(p=>p.name.trim().toLowerCase()===name.toLowerCase()))throw new Error('That name is already in use. Pick a different one.');
    const {id}=await api('projects',{name});
    state=await api('room');$('name').value='';projectOptions();await openProject(id);
  });
};
$('brief').oninput=controls;
$('revert').onclick=()=>{displayBrief(brief);controls()};
$('brief').onsubmit=e=>{
  e.preventDefault();
  const body=Object.fromEntries(fields.map(f=>[f.name,f.value]));
  action(async()=>{
    const saved=await api(briefPath(brief.project_id),{...body,revision:brief.revision},'PUT');
    displayBrief(saved);
  });
};
$('task').oninput=()=>{if($('task').value)drafts.set(draftKey(),$('task').value);else drafts.delete(draftKey());controls()};
window.addEventListener('beforeunload',e=>{
  if(dirty()||drafts.size){e.preventDefault();e.returnValue=true}
});

function closePlan(){
  clearTimeout(expiry);
  const old=plan;plan=null;controls();
  if(old)api('room/cancel-preview',{token:old.token}).catch(()=>{});
}
$('cancel').onclick=closePlan;
$('compose').onsubmit=e=>{
  e.preventDefault();
  if(plan||active()||dirty())return;
  action(async()=>{
    const shareBrief=$('include').checked,priorMessages=$('prior').checked;
    const model=$('pick').value;
    const value=await api('room/preview',{projectId:brief.project_id,room:thread?.id||null,text:$('task').value,
      mode:$('mode').value,dynamic:!model,dynamicScope:'local',assignments:roles,localModel:model,
      history:shareBrief||priorMessages,shareBrief,priorMessages,...(shareBrief?{briefRevision:brief.revision}:{}),
      settingsStamp:state.settingsStamp});
    if(value.project!==brief.project_id||value.turns.some(t=>t.provider!=='local')||
      (value.projectBrief||'')!==(shareBrief?brief.text:'')||(!priorMessages&&value.history.length))
      throw new Error('The preview changed. Reopen this project.');
    $('lineup').replaceChildren();$('context').replaceChildren();
    for(const [i,t] of value.turns.entries()){
      const modelInfo=value.macChoices?.find(m=>m.model===t.model)||setup.choices.find(m=>m.model===t.model);
      block($('lineup'),(i+1)+' · '+t.role+' · '+t.model,
        (value.selection[i]?.why||t.task)+(modelInfo?' Estimated '+modelInfo.estimate+' GiB.':''));
    }
    say('policy',value.reason+(value.review?.kind==='self'?' The author checks its own work.':'')+
      (value.review?.requiresHuman?' A person must review the result.':''));
    block($('context'),'Request',value.text);
    block($('context'),'Project brief',value.projectBrief||'Off');
    if(!value.history.length)block($('context'),'Earlier messages','Off or empty');
    for(const m of value.history)block($('context'),m.role,m.text);
    plan=value;controls();$('reviewTitle').focus();
    expiry=setTimeout(()=>{if(plan===value&&!working){closePlan();error('This preview expired. Review the task again.')}},180000);
  });
};
$('start').onclick=()=>action(async()=>{
  if(!plan||!brief||dirty())return;
  const {token}=plan;
  clearTimeout(expiry);plan=null;
  let started;
  try{started=await api('room/start',{token,confirm:true})}
  catch(e){
    if(e instanceof TypeError)throw new Error('Flux lost contact while starting. Reopen the project to see if the task started before trying again.');
    throw e;
  }
  const {id,run}=started;
  drafts.delete(draftKey());$('task').value='';
  $('include').checked=$('prior').checked=false;
  if(!state.threads.some(t=>t.id===id))state.threads.unshift({id,title:'Current task',project:brief.project_id,active:true});
  displayThread({id,active:run,project:brief.project_id,messages:thread?.messages||[]});threadOptions();
  watch(id,run);
});
$('stop').onclick=()=>action(async()=>{
  if(active()){await api('room/stop',{id:thread.id,run:thread.active});say('step','Stopping…')}
});
action(async()=>{
  state=await api('room');projectOptions();
  const running=state.threads.find(t=>t.active&&t.project);
  await openProject(running?.project||state.projects[0]?.id);
  await discover();
});
