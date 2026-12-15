
'use strict';
import {intelligence,paceLabel,resumeControls,localCheckText} from './pace.js';
import {createWorkbench,previewIssueTitle,changeText,teamText,undoQuestion,exactCheckText,revisionCheckText,originLabel,comparisonText,needsReview,reviewLabel,reviewRationale,differenceView} from './workbench.js';
import {installGuide} from './guide.js';
import {audience} from './audience.js';
import {isRecoveredReply,recoverySummary,canShowUndo,stoppedProgress} from './recovery.js';
import {tabDrafts,draftOwner,currentOwner,projectLabel} from './drafts.js';
import {localMemoryDetails} from './localMemory.js';
(()=>{
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&#39;','"':'&quot;'}[c]));
const title=s=>s[0].toUpperCase()+s.slice(1);
const time=n=>new Date(n).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const mode=()=>$('mode').value;
let workflowChoice=0;
const roles={orchestrator:'Plans the work',builder:'Creates the draft',specialist:'Checks another angle',auditor:'Reviews the result'};
const defaults={orchestrator:'codex',builder:'claude',specialist:'claude',auditor:'codex'};
const pages={
 home:['Conversation','M3 4h18v13H9l-6 4z M7 9h10 M7 13h6'],
 work:['Work','M4 3h12l4 4v14H4z M8 12l3 3 5-6'],
 projects:['Projects','M2 6V4h7l3 3h10v13H2z M2 10h20'],
 brief:['Brief','M4 3h16v18H4z M8 8h8 M8 12h8 M8 16h4'],
 agents:['Agents','M2 20v-2a6 6 0 0 1 12 0v2 M8 4a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M16 5a3 3 0 1 1 0 6 M16 13q6 0 6 7'],
 map:['Memory','M12 2 2 8l10 6 10-6z M2 13l10 6 10-6 M2 17l10 6 10-6'],
 tools:['Jobs & tools','M4 7h16v13H4z M9 7V4h6v3 M4 12h16 M12 11v3'],
 receipts:['Receipts','M5 3h14v18l-3-2-4 2-4-2-3 2z M9 8h6 M9 12h6'],
 activity:['Activity','M2 12h5l3-8 4 16 3-8h5'],
 models:['Models','M5 5h14v14H5z M9 9h6v6H9z M9 2v3 M15 2v3 M9 19v3 M15 19v3 M2 9h3 M2 15h3 M19 9h3 M19 15h3']
};
const studio=['brief','agents','projects','receipts','map','setup','preferences','catalog'];
const names={settings:'Settings',preferences:'Team settings',catalog:'Model tools',practice:'Practice examples',setup:'Set up a team'};
const samples=[
 ['Plan a launch','Plan a 2-week launch for a new podcast. Give me a day-by-day checklist for a team of two.'],
 ['Write an invitation','Draft a friendly invitation to a neighborhood book swap. Keep it under 60 words and mark anything I still need to fill in.'],
 ['Build a feature','Write a JavaScript function that removes duplicate tasks by ID. Include an example and three tests.']
];
let state={threads:[],projects:[],decisions:[],agents:[],activity:[]}, opts={dark:false,dynamic:false,autonomy:'autonomous',internet:'approved',assignments:{...defaults}}, room=null;
let page='',project=null,agent=null,stream=null,version=0,plan=null,busy=false,write=Promise.resolve(),navigation={},owner=null,directTool=null;
// The browser decides whether it can warn before leaving. Unsent
// messages stay in this tab and never enter browser storage.
const warnUnsent=event=>{event.preventDefault();event.returnValue=true};
const drafts=tabDrafts(pending=>{
 if(pending)window.addEventListener('beforeunload',warnUnsent);
 else window.removeEventListener('beforeunload',warnUnsent);
});
async function api(path,body){
 const r=await fetch('/api/'+path,{cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Flux':'workspace'},body:JSON.stringify(body)})});
 const data=await r.json().catch(()=>null);
 if(!r.ok||!data)throw Object.assign(new Error(data?.error||'Flux could not reach the workspace. Try reopening it.'),{status:r.status,localPause:path==='room/preview'&&r.status===409&&data?.localPause===true});
 return data;
}
// Return to the exact task without retrying, discarding edits or starting a run.
function returnToWork(node,task,err){
 if(!task||err.status!==409)return;
 const link=document.createElement('a');
 link.className='view-latest';link.href='#work';link.textContent='Open the latest task →';
 const target={projectId:project,key:task.key};
 link.onclick=e=>{
  e.preventDefault();
  if($('preview').open)$('preview').close();
  go('work',target);
 };
 node.append(link);
}
function stoppedPreview(node,err){
 const heading=document.createElement('b'),description=document.createElement('p');
 const choices=document.createElement('div');
 heading.textContent=err.message;
 description.textContent='No AI ran. Nothing went online. '+(assignment?'Your task is still in Work.':'Your draft is in this tab. Keep it open to come back later.');
 const keep=document.createElement('button'),setup=document.createElement('button');
 keep.type=setup.type='button';keep.className='btn';setup.className='btn';
 keep.textContent=assignment?'Back to request':'Keep editing';setup.textContent='View setup options';
 keep.onclick=()=>{notice('');$('request').focus()};
 setup.onclick=()=>openGuide();
 choices.className='pause-options';choices.append(keep,setup);
 node.replaceChildren(heading,description,choices);
}
function notice(err){
 const node=$('notice');node.hidden=!err;
 node.classList.toggle('local-pause',err?.localPause===true);
 if(err?.localPause)stoppedPreview(node,err);
 else node.textContent=err?.message||err||'';
 // Offer a separate, account-free exercise while the original request stays here.
 if(/^(?:Codex reported [0-9]+% used[.] )?Flux paused Codex to protect included usage[.]/.test($('notice').textContent)){
   const practice=document.createElement('a');
   practice.id='paused-practice';practice.href='/team-practice.html';practice.target='_blank';
   practice.rel='noopener noreferrer';practice.textContent='Practice offline in a new tab ↗';
   $('notice').append(practice);
 }
 if(err)$('notice').scrollIntoView({block:'nearest'});
}
function apply(){
 const theme=opts.dark?'dark':'light';
 document.body.dataset.theme=theme;$('studio-mount').dataset.theme=theme;
 for(const key of ['dynamic','dark'])for(const el of document.querySelectorAll('#'+key+',[data-pref="'+key+'"]'))el.setAttribute('aria-checked',String(opts[key]));
 try{localStorage.setItem('fluxTheme',theme)}catch{}
}

let settingsStamp,choices=[],checkedChoices=false,memoryLimited=false,localMsg='',checking=false,savingLocal=false,saveError='';
function save(previousScope=opts.dynamicScope){
 const data=JSON.parse(JSON.stringify(opts));data.previousScope=previousScope;apply();
 const result=write.then(()=>{
  if(!settingsStamp)throw Error('Wait until Flux has loaded your saved settings.');
  return api('room/settings',{...data,settingsStamp});
 }).then(x=>{settingsStamp=x.settingsStamp;saveError='';return x});
 write=result.catch(e=>{saveError=e.message;notice(e)});
 return result;
}
let assignment=null;
const work=createWorkbench({api,esc,go,notice,getSettings:()=>opts});
const openGuide=installGuide({api,getSettings:()=>opts,saveSettings:patch=>localChange(patch,true),notice});
const autonomyLabels={autonomous:'Autonomous',supervised:'Supervised',custom:'Custom'};
const internetLabels={approved:'Ask before access',offline:'Offline',trusted:'Trusted sources'};
const autonomyHelp={
 autonomous:'After you start a Work task, Flux can save a private copy automatically after file checks. These checks do not prove the project works.',
 supervised:'Review each proposed update before it changes the private working copy.',
 custom:'Choose on each Work task whether the builder can update the private working copy after checks. Other agents can only propose changes.'
};
function paintPolicies(){
 $('policy-link').textContent=autonomyLabels[opts.autonomy]+' · '+internetLabels[opts.internet]+' →';
 for(const el of document.querySelectorAll('[data-policies]')){
  const select=(key,label,options)=>'<label class="pick-local">'+label+'<select data-policy="'+key+'" '+(savingLocal?'disabled':'')+'>'+Object.entries(options).map(([k,v])=>'<option value="'+k+'" '+(opts[key]===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label>';
  el.innerHTML=select('autonomy','Work approvals',autonomyLabels)+'<p class="note">'+esc(autonomyHelp[opts.autonomy])+' Changes flagged as sensitive need your approval.</p>'+
   select('internet','Internet access',internetLabels)+'<p class="note">Offline blocks hosted AI. Ask before access and Trusted sources are saved for future web tools. Model turns cannot browse. Hosted AI exchanges need approval. Manual downloads happen outside Flux.</p>';
 }
}
function reviewDetails(p){
 const r=p.review;
 if(!r?.label||!r.complexity||!r.risk)return '';
 const items=[r.task&&title(r.task),reviewLabel(r,null,false,p.assignment),title(r.risk)+' risk'].filter(Boolean);
 return '<div class="review-details"><strong>'+items.map(esc).join(' · ')+'</strong>'+
  '<p>'+esc(reviewRationale(r,p.assignment))+'</p><small>'+[title(r.complexity)+' task',p.assignment?.needsRevision?'Chat only':p.draftOnly?'You decide before saving':autonomyLabels[p.autonomy],internetLabels[p.internet]].filter(Boolean).map(esc).join(' · ')+'</small></div>';
}
function countTurns(turns) {
 const local=turns.filter(t=>t.provider==='local').length;
 return {local,online:turns.length-local};
}
function recipient(t){
 return t.provider==='local'?'Local · '+esc(t.model||'Ollama'):esc(title(t.provider));
}
function fileEffect(p){
 if(!p.assignment)return '';
 if(p.assignment.needsRevision)return '<p class="team-effect">Review only. Nothing will be saved. The team will answer in chat.</p>';
 const pending=p.review?.requiresHuman||p.assignment.reviewRequired||p.autonomy==='supervised';
 const what=p.review?.accessChange?'This may change who can view or edit data. Review the permissions before saving.':pending?'You review the edit before Flux can save a private copy.':
   p.autonomy==='custom'?'Only a builder with task permission can save a checked private copy.':
   'Flux can save a private copy automatically if the file checks pass. Sensitive edits wait for you.';
 const hasReviewer=['self','independent'].includes(p.review?.kind);
 const agreement=hasReviewer&&!pending&&!p.review?.accessChange?' If the draft and review don’t match or can’t be compared, you decide.':'';
 const exact=exactCheckText(p.assignment.exactChecks);
 return '<p class="team-effect">'+what+agreement+' Your original stays unchanged.</p>'+
   (exact?'<p class="team-effect"><b>'+esc(exact)+'</b></p>':'');
}
function plannedRoles(p,view) {
 const rows=p.turns.map((turn,i)=>{
   const together=p.turns.some((t,j)=>j!==i&&turn.stage===t.stage);
   const savedPeer=p.resume?.stages.includes(turn.stage);
   const sources=view.rows[i].map(s=>s.role+(view.repeated.has(s.role)?' (step '+s.stage+')':'')+(s.saved?' (saved)':''));
   const gets=sources.length?'<small class="team-from">Reads replies from '+esc(sources.join(', '))+'</small>':'';
   return '<li><span aria-label="Step '+turn.stage+'">'+turn.stage+'</span><b>'+esc(turn.role)+
    (together?' <small>Parallel</small>':savedPeer?' <small>Same step as a saved reply</small>':'')+gets+'</b><strong>'+recipient(turn)+(p.resume?'<br><small data-resume-speed="'+i+'">'+esc(paceLabel(turn.pace))+'</small>':'')+'</strong></li>';
 }).join('');
 const {online,local}=countTurns(p.turns);
 return '<div class="team-cost"><b>'+(p.dynamic?'Automatic':'Manual')+' team</b><span>'+online+' online · '+local+' local</span></div>'+
   '<ol class="team-stages" aria-label="Planned turns">'+rows+'</ol>';
}

function rosterKeys(){
 if(mode()==='tools')return [];
 if(mode()==='solo')return ['orchestrator'];
 if(mode()==='pair')return ['builder','auditor'];
 return Object.keys(roles).filter(k=>mode()==='parallel'||k!=='specialist')
}
// Access scope remains binding even when the user assigns roles by hand.
// Keep their old manual choices intact for an explicit future scope change.
const localScope=()=>['local','first'].includes(opts.dynamicScope);
const manualAssignments=()=>localScope()?Object.fromEntries(Object.keys(roles).map(k=>[k,'local'])):opts.assignments;
function manualPicker(role){
 const chosen=manualAssignments()[role];
 const providers=localScope()?['local']:['codex','claude',...(chosen==='local'||(opts.localEnabled&&opts.localModel)?['local']:[])];
 return '<select data-role="'+role+'" aria-label="'+title(role)+' provider" '+(localScope()||savingLocal||busy?'disabled':'')+'>'+
   providers.map(p=>'<option value="'+p+'" '+(chosen===p?'selected':'')+'>'+title(p)+'</option>').join('')+'</select>';
}
function needsHosted(){
 if(mode()==='tools'||localScope())return false;
 if(opts.dynamic)return opts.dynamicScope==='hosted'||(opts.dynamicScope==='mixed'&&mode()!=='solo');
 return rosterKeys().some(k=>opts.assignments[k]!=='local');
}
function routeSummary(){
 const manual=rosterKeys().map(k=>manualAssignments()[k]);
 if(page==='work')return;
 $('team-status').textContent=mode()==='tools'&&page==='home'?'Tools · No AI':localScope()&&!opts.localEnabled?'Local paused':opts.internet==='offline'?'Offline':localScope()?(opts.dynamicScope==='local'?'Local only':'Local first'):opts.dynamic?({first:'Local first',local:'Local only',hosted:'Online team',mixed:'Hybrid'})[opts.dynamicScope]:manual.length&&manual.every(x=>x==='local')?'Local team':manual.includes('local')?'Hybrid':'Online team';
 if(opts.internet==='offline'&&needsHosted()){
   $('privacy').textContent='Offline blocks this team. Choose Set up on this computer in model setup or select Built-in tools.';
   return;
 }
 if($('paused-practice')&&needsHosted()&&(opts.dynamic||manual.includes('codex'))){
   $('team-status').textContent='Codex paused';
   $('privacy').textContent='Your draft is still here. Review again to check your plan. Nothing starts automatically.';
   return;
 }
 const keys=rosterKeys();const local=opts.dynamic?0:manual.filter(provider=>provider==='local').length;
 if(keys.length&&!opts.dynamic&&(localScope()||local>0)&&(!opts.localEnabled||!opts.localModel)){
   $('privacy').textContent=opts.localEnabled?'Pick an installed model or turn on automatic selection. No online fallback.':'Local access is off. Re-enable it or explicitly change provider access before a new preview.';
   return;
 }
 if(!keys.length)return;
 if(!opts.dynamic&&local>0&&opts.localModel&&!choices.includes(opts.localModel)){
   $('privacy').textContent=local===keys.length?'All roles stay on this computer. Flux checks memory before each turn.':
     'A mixed team can share your request and local replies online. Review each role before starting.';
   return;
 }
 if(opts.dynamic&&opts.dynamicScope==='local'){
   $('privacy').textContent='Local only. Flux selects installed models. No hosted fallback.';return;
 }
 if(opts.dynamic&&opts.dynamicScope==='first'){
   $('privacy').textContent='Local first. A hosted run needs a new preview and approval.';return;
 }
 if(opts.dynamic&&opts.dynamicScope==='mixed'){
   $('privacy').textContent=mode()==='solo'?'Hybrid in Solo uses only one installed model.':'Hybrid team. Hosted providers can receive your text, selected history and local replies.';return;
 }
 $('privacy').textContent=local===keys.length?'All roles use '+opts.localModel+' through Ollama on this computer.':
 local?'Hybrid team. Your request goes online. Review which local replies go with it.':
 opts.dynamic?'Dynamic selection uses Codex and Claude. Review the team before sending.':
 'Review the exact text and selected providers before sending.';
}
function paintLocal(){
 paintPolicies();
 const scopeLabel=opts.dynamic?'Choose agents from':'Manual provider access';
 const scope='<label class="pick-local">'+scopeLabel+'<select data-scope aria-label="'+scopeLabel+'" '+(savingLocal||busy?'disabled':'')+'>'+
   [['hosted',opts.dynamic?'Codex and Claude':'Online allowed'],['local','Local only'],['first','Local first (ask to switch)'],['mixed','Hybrid']].map(([k,v])=>
      '<option value="'+k+'" '+(opts.dynamicScope===k?'selected ':'')+(k!=='hosted'&&!opts.localEnabled&&opts.dynamicScope!==k?'disabled':'')+'>'+v+'</option>').join('')+'</select></label>';
 const block='<label class="flip">Local models <button class="switch" data-local-power role="switch" aria-label="Local models" aria-checked="'+!!opts.localEnabled+'" '+(savingLocal?'disabled':'')+'></button></label>';
 const models=[...new Set([opts.localModel,...choices].filter(Boolean))];
 const unavailable=m=>!!m&&!choices.includes(m);
 const savedState=memoryLimited?'Needs more memory':checkedChoices?'Saved model unavailable':'Refresh to check this model';
 const explainFit=unavailable(opts.localModel)?'<span class="model-fit" role="status">'+savedState+'</span>':'';
 const using=opts.localEnabled&&opts.localModel&&!opts.dynamic&&rosterKeys().length&&rosterKeys().every(k=>manualAssignments()[k]==='local');
 const picker='<label class="pick-local">Installed Ollama model<select data-choose-local aria-label="Installed Ollama model" '+(checking||savingLocal||!models.length?'disabled':'')+'><option value="">Choose a model</option>'+models.map(m=>'<option '+(opts.localModel===m?'selected ':'')+(unavailable(m)?'disabled ':'')+'value="'+esc(m)+'">'+esc(m)+'</option>').join('')+'</select>'+explainFit+'</label>';
 const actions='<div class="local-actions"><button class="btn" data-local-refresh '+(checking||savingLocal?'disabled':'')+'>'+(checking?'Looking…':'Refresh list')+'</button>'+(opts.localModel&&!opts.dynamic?'<button class="btn primary" data-all-local '+(checking||savingLocal||unavailable(opts.localModel)?'disabled':'')+'>'+(using&&!unavailable(opts.localModel)?'All roles local ✓':'Use for all roles')+'</button>':'')+'</div>';
 const help=localScope()&&!opts.localEnabled?'Local models are paused. Online models are still blocked. Turn Local models back on to resume, or select Online allowed under Manual provider access and review a new run.':
 localScope()&&!opts.dynamic?(opts.localModel?'Every role stays local. ':'Choose an installed model or use dynamic selection. ')+'Online help requires changing provider access and approving a new preview.':
 !opts.localEnabled?'Enable installed Ollama models to use local or mixed teams.':
 opts.dynamic?({hosted:'Only Codex and Claude are selected. Choose Local only to keep the team on this computer.',first:'Start on this computer. For online help, change provider access and approve a new preview.',local:'Flux checks available memory before each turn. A preferred model can break ties. No automatic online backup.',mixed:'Local and hosted agents can share replies. Solo uses a local model. Review the lineup before sending.'})[opts.dynamicScope]:
 using?'All roles use the selected local model.':opts.localModel?'Choose Local for individual roles or assign the model to everyone.':'Choose an installed chat model or enable Dynamic agent selection.';
 for(const el of document.querySelectorAll('[data-local-panel]')){
   el.hidden=el.closest('#slip')&&(!!room?.active||mode()==='tools');
   el.innerHTML=block+scope+(opts.localEnabled?picker.replace('Installed Ollama model<select',opts.dynamic?'Preferred model (optional)<select':'Installed Ollama model<select').replace('Choose a model',opts.dynamic?'Automatic':'Choose a model')+actions:'')+'<div class="note">'+esc(help)+'</div><div class="local-message" role="status">'+esc(localMsg)+'</div>';
 }
}
async function refreshLocal(){
 if(!opts.localEnabled||checking)return;
 checking=true;localMsg='';notice('');paintLocal();
 try{
  const {models,notice:hint,savedNeedsMemory}=await api('room/local-models');
  if(!opts.localEnabled)return;
  choices=models;checkedChoices=true;memoryLimited=!!savedNeedsMemory;
  if(memoryLimited)localMsg=opts.dynamic&&choices.length?'Flux can use a smaller model.':'Close unused apps or choose a smaller model.';
  else if(hint)localMsg=hint;
  else if(!models.length)localMsg='No eligible models found. Install a compatible chat model in Ollama and refresh.';
  else if(opts.localModel&&!choices.includes(opts.localModel))localMsg='The saved model is unavailable. Choose another one.';
 }catch(e){choices=[];checkedChoices=false;memoryLimited=false;if(opts.localEnabled)localMsg=e.message}
 finally{checking=false;paintLocal();routeSummary()}
}
async function localChange(patch,fromGuide=false){
 if(savingLocal||busy){
   if(fromGuide)throw new Error('Wait for the current change to finish, then try again.');
   return;
 }
 const previous=copySettings(),previousMode=mode(),choice=workflowChoice,screen=version;
 if(patch.localEnabled===true&&!Object.hasOwn(opts,'localEnabled')){localMsg='Reopen Flux to load local model support.';paintLocal();if(fromGuide)throw new Error(localMsg);return}
 savingLocal=true;localMsg='';
 if(Object.hasOwn(patch,'localModel')){memoryLimited=false;notice('')}
 Object.assign(opts,patch);
 if(!opts.localEnabled&&localScope()){
   opts.dynamic=false;
   if(patch.dynamic===true)localMsg='Turn Local models back on to resume automatic selection.';
 }else if(!opts.localEnabled&&opts.dynamicScope==='mixed'){
   opts.dynamic=false;opts.dynamicScope='hosted';
   localMsg='Hybrid is paused. Review provider access and the roles before another preview.';
 }
 if(['local','first'].includes(previous.dynamicScope)&&!localScope())
   localMsg='Online providers are allowed. Review your team and approve a new preview before sharing anything.';
 // Choose a default immediately. Completion of this write must never
 // override a later workflow choice or a different conversation.
 if(!opts.dynamic&&mode()==='adaptive')$('mode').value='round';
 if(opts.dynamic&&!previous.dynamic&&!room&&mode()==='round'&&!workflowChoice)$('mode').value='adaptive';
 apply();composer();
 try{
   await save(previous.dynamicScope);
 }catch(e){
   opts=previous;
   if(choice===workflowChoice&&screen===version)$('mode').value=previousMode;
   if(!opts.dynamic&&mode()==='adaptive')$('mode').value=screen===version?previousMode:'round';
   localMsg=e.message;saveError='';
   if(fromGuide)throw e;
 }finally{savingLocal=false;apply();composer()}
}
function copySettings(){return JSON.parse(JSON.stringify(opts))}
document.addEventListener('click',e=>{
 const target=e.target;
 if(target.matches('[data-team-guide]'))openGuide();
 else if(target.matches('[data-local-power]')) {
   choices=[];checkedChoices=false;memoryLimited=false;localChange({localEnabled:!opts.localEnabled})
 }else if(target.matches('[data-local-refresh]'))refreshLocal();
 else if(target.matches('[data-all-local]')&&!checking&&choices.includes(opts.localModel)&&opts.localEnabled){
   localChange({dynamic:false,dynamicScope:localScope()?opts.dynamicScope:'local'});
 }
});
document.addEventListener('change',e=>{
 if(e.target.matches('[data-policy]'))localChange({[e.target.dataset.policy]:e.target.value});
 if(e.target.matches('[data-scope]'))localChange({dynamicScope:e.target.value});
 if(e.target.matches('[data-choose-local]'))localChange({localModel:e.target.value});
});
function previewScope(p,view){
 const names=providers=>esc(providers.map(title).join(' and '));
 const online=view.online.length;
 const destination=online?'Online with '+names(view.online)+(p.turns.some(t=>t.provider==='local')?' · Also on this Mac':''):'On this Mac only';
 const history=p.history.length;
 const extra=[p.assignment?(p.hasSource===false?'the new file instructions':'the full working file'):'',p.assignment?.hasDraft?'the checked draft':'',
   history?history+(history===1?' earlier message':' earlier messages'):''].filter(Boolean);
 const shared=['your request',...extra].join(', ')+' and role instructions.';
 const local=[];
 if(online&&view.historyOnline)local.push('Earlier local messages go to '+names(view.online)+'.');
 for(const {source,recipients} of view.routes){
   const which=source.saved?'saved local':'local';
   const step=view.repeated.has(source.role)?' from step '+source.stage:'';
   local.push('The '+which+' '+esc(source.role)+' reply'+step+' goes to '+names(recipients)+'.');
 }
 if(online&&view.hasLocal&&!view.routes.length)local.push('No local replies from this run go online.');
 const info=history&&p.historyInfo?.length===history?p.historyInfo:[];
 const file=info.some(m=>m.file);
 const alert=history&&!info.length?'Earlier messages may contain file contents.':
   file?'An earlier file request is included. Check it for file contents.':'';
 const recovered=info.some(m=>m.recovered===true)?'Includes a reply saved separately from the team run.':'';
 const clip=info.some(m=>m.excerpt)?'Only the excerpts shown below are shared for shortened messages.':'';
 const privacy=online?'Online turns count toward your plan.':'No subscription turns or online fallback.';
 return '<section class="team-scope" aria-label="Who sees what"><p><b>Who sees what</b> · '+destination+'</p>'+
   '<p>Each teammate gets '+shared+'</p>'+
   (alert||clip||recovered?'<p class="team-history-note">'+(alert?'<b>'+alert+'</b> ':'')+[recovered,clip].filter(Boolean).join(' ')+'</p>':'')+
   (local.length?'<p class="team-local">'+local.join(' ')+'</p>':'')+
   (view.parallel?'<p>Teammates on the same step cannot see each other’s replies.</p>':'')+
   '<p>'+privacy+'</p></section>';
}
function earlierMessages(p){
 const n=p.history.length;
 if(!n)return '';
 const messages=p.history.map((m,i)=>{
   const data=p.historyInfo?.length===n?p.historyInfo[i]:null;
   const label=[m.role,m.author==='you'?'':title(m.author),data?.file?'File request':'',data?.recovered===true?'Recovered reply':'',data?.excerpt?'Excerpt':''].filter(Boolean).join(' · ');
   return '<div class="msgbody"><b>'+esc(label)+'</b><br>'+esc(m.text)+'</div>';
 });
 return '<details class="team-history"><summary>Inspect '+n+(n===1?' earlier message':' earlier messages')+'</summary>'+messages.join('')+'</details>';
}
function startupHelp(m){
 const i=m.meta?.inventory;
 if(!i||!Number.isInteger(i.extra)||i.extra<1||i.extra>64||!Number.isInteger(i.missing)||i.missing<0||i.missing>64)return '';
 const known=Number.isInteger(i.expected)&&i.expected>0&&i.expected<=64&&i.expected>=i.missing;
 const count=known?' of the '+i.expected:'';
 const status=i.missing?i.missing+count+' known '+(!known&&i.missing===1?'component':'components')+(i.missing===1?' was':' were')+' absent.':
   known&&i.expected===1?'The known component was present.':known?'All '+i.expected+' known components were present.':'No known components were missing.';
 const prior=i.prior==='same'?'This list matched the last blocked start in this chat.':
   i.prior==='different'?'This list differed from the last blocked start in this chat.':'';
 return '<p class="startup-help">'+i.extra+' unfamiliar '+(i.extra===1?'component':'components')+'. '+status+
   (prior?' '+prior:'')+' Flux compares lists on this device for up to an hour. Names stay out of chat and receipts.</p>';
}
function claudeStartIssue(m){
 if(m.provider!=='system'||m.state!=='failed')return '';
 const prefix=['Claude · Claude returned an unexpected response. The run stopped. ',
   'Claude · Claude startup stopped. '].find(x=>m.body?.startsWith(x));
 if(!prefix)return '';
 const cause=m.body.slice(prefix.length);
 const old='Claude startup differed from the verified Mac configuration. ';
 if(cause.startsWith(old)){
   const why=cause.slice(old.length);
   if(why==='No reply was shared.')return 'Claude’s startup check failed. This copy of Flux did not record which detail differed. No reply was shared.';
   if(Array.isArray(m.meta?.startupChecks)&&m.meta.startupChecks.length)return why;
 }
 if(!/extension|built-in/i.test(cause))return '';
 return cause.startsWith('Unrecognized extensions.')?'Flux could not verify a Claude extension. No reply was shared.':cause;
}
function claudeRecoveryDetail(issue){
 // A verified explanation may include a count or the product name. Never
 // cut a sentence in two or repeat the no-reply notice.
 if(issue.endsWith('No reply was shared.'))return esc(issue)+' Flux will wait for you.';
 return esc(issue.split(' Flux ')[0])+' No reply was shared. If this repeats, check Claude Code. Flux will wait for you.';
}
function prose(body){
 if(body.includes('```')||body.includes('~~~'))return esc(body);
 const code=text=>esc(text).replace(/`([^`\r\n]{1,150})`/g,'<code>$1</code>');
 let out='',offset=0;
 for(const m of body.matchAll(/\*\*([^*\r\n]{1,200})\*\*/g)){
   out+=code(body.slice(offset,m.index))+'<b>'+code(m[1])+'</b>';
   offset=m.index+m[0].length;
 }
 return out+code(body.slice(offset));
}
function readableMessage(m) {
 const body=m.body||(m.state==='running'?(m.meta.queued?'Waiting for the other local reply…':'Working…'):m.meta.file||'');
 const issue=claudeStartIssue(m);
 if(issue)return '<details><summary>Why Claude stopped</summary><div class="msgbody">'+esc(issue)+'</div>'+startupHelp(m)+'</details>';
 if(m.provider==='you'&&m.meta.draftOnly){
   const x=m.meta.draftOnly;
   return '<div class="continued"><b>Switched to Codex</b> · Claude could not start</div>'+
     '<p class="draft-disclosure">One draft · No separate review · No automatic save</p>'+
     '<details><summary>What you approved</summary><div class="msgbody">'+esc(x.model)+' · Standard · '+esc(x.highestUsed)+'% used at preview<br>'+esc(body)+'</div></details>';
 }
 if(m.provider==='you'&&m.meta.retry){
   return '<div class="continued"><b>New attempt</b> · Same request and team</div>'+
     '<details><summary>Original request'+(m.meta.assignment?' · Revision '+m.meta.assignment.version:'')+'</summary><div class="msgbody">'+esc(body)+'</div></details>';
 }
 if(m.provider==='you'&&m.meta.resume){
   const kept=m.meta.resume.completed;
   return '<div class="continued"><b>Continued after review</b> · '+kept+' of '+m.meta.resume.total+' earlier replies kept</div>'+
     '<details><summary>Original request'+(m.meta.assignment?' · Revision '+m.meta.assignment.version:'')+'</summary><div class="msgbody">'+esc(body)+'</div></details>';
 }
 if(m.provider==='you'&&m.meta.assignment) {
  const t=m.meta.assignment,exact=revisionCheckText(t);
  return '<div class="msgbody">'+esc(t.title)+'</div>'+(exact?'<small>'+esc(exact)+'</small>':'')+
    '<details><summary>Full request · revision '+t.version+
    '</summary><div class="msgbody">'+esc(body)+'</div></details>';
 }
 const code=m.state==='done'&&['codex','claude','local'].includes(m.provider)&&body.match(/^\x60{3}([\w+.#-]*)[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/);
 if(code&&!code[2].includes('\x60\x60\x60'))return '<pre class="team-code"><code>'+esc(code[2])+'</code></pre>';
 const reply=m.state==='done'&&['codex','claude','local'].includes(m.provider);
 return '<div class="msgbody">'+(reply?prose(body):esc(body))+'</div>';
}
const assignmentChanged=m=>m.provider==='system'&&m.meta?.assignmentChanged===true;
// A completed reply does not prove a write. Read the current revision, file
// hash, receipt and checks before reporting that a private copy was saved.
let resultRev=0;
function atConversationEnd(){
 const box=$('scroll').getBoundingClientRect();
 const tail=$('feed').getBoundingClientRect().bottom;
 return tail<=box.bottom+115 && tail>=box.top-80;
}
function followConversation(){
 if(!room||page!=='home')return;
 const end=!room.active&&!$('run-outcome').hidden?$('run-outcome'):$('feed');
 const box=$('scroll').getBoundingClientRect(),edge=end.getBoundingClientRect();
 const pad=room.active?$('running').offsetHeight+50:Math.min(200,box.height*.23);
 $('scroll').scrollTop+=edge.bottom-box.bottom+pad;
}
function recoveryCard(first,lines,done,canResume){
 const checkpoint=first.meta.checkpoint;
 const kept=first.meta.resume?.completed||0,total=kept+first.meta.turns.length;
 const count=kept+done.length;
 if(!checkpoint||count>=total||!canResume||first.meta.draftOnly)return '';
 const agents=lines.filter(m=>['codex','claude','local'].includes(m.provider));
 if(!count){
   if(!agents.length||agents.some(m=>!['failed','stopped','interrupted'].includes(m.state)))return '';
   const draft=lines.some(m=>m.provider==='system'&&m.state==='failed'&&m.meta?.draftAvailable===true);
   return '<div class="carry retry"><b>No complete replies yet</b>'+
     (draft?'<p>Retry the same team, or ask Codex alone for one draft. You review it. Nothing saves automatically.</p>':
       '<p>Retry starts at the first turn with the same request and team. Incomplete text stays out.</p>')+
     '<button type="button" class="btn primary" data-retry="yes" data-resume-run="'+esc(first.run)+'">Review retry</button>'+
     (draft?'<button type="button" class="btn draft-choice" data-draft-only="yes" data-resume-run="'+esc(first.run)+'">Preview Codex draft</button>':'')+
     '<p class="resume-error" role="alert"></p></div>';
 }
 const next=first.meta.turns.filter((_,i)=>agents[i]?.state!=='done');
 if(!next.length)return '';
 const left=next.length;
 const following=next.map(t=>esc(t.role)+' · '+recipient(t)).join('<span aria-hidden="true"> / </span>');
 return '<div class="carry"><b>'+count+' of '+total+' replies saved</b>'+
   '<div class="meter" aria-hidden="true">'+Array.from({length:total},(_,i)=>'<i class="'+(i<count?'has-reply':'')+'"></i>').join('')+'</div>'+
   '<p><b>Still needed</b> &nbsp;'+following+'</p>'+
   '<button type="button" class="btn primary" data-resume-run="'+esc(first.run)+'">Review remaining turns</button>'+
   '<small>Check '+left+(left===1?' turn':' turns')+' before starting. Finished replies stay saved. Partial text is excluded.</small>'+
   '<p class="resume-error" role="alert"></p></div>';
}
function recoveryPreview(p){
 if(p.draftOnly)return '<div class="carry-review draft-terms"><b>Codex only · '+esc(p.draftOnly.model)+'</b>'+
    '<p>Claude stopped at startup. Codex gets the same request once, without earlier attempts. No other agent will check it.</p>'+
    '<strong>Standard speed · You review the draft</strong></div>';
 if(p.retry)return '<div class="carry-review retry"><b>Same request and team</b>'+
   '<p>Speed resets to Standard. Review each turn before starting. No unfinished replies will be sent.</p></div>';
 if(!p.resume)return '';
 const count=p.resume.completed;
 const rows=p.carried.map((m,i)=>{
   const downstream=p.turns.filter(t=>t.stage>p.resume.stages[i]);
   const received=downstream.map(t=>t.role+' · '+(t.provider==='local'?t.model:title(t.provider)));
   return '<details><summary>'+esc(m.role)+' · '+esc(title(m.author))+'</summary>'+
    '<p class="carry-destination">'+(received.length?'Will go to '+esc(received.join(', ')):'Kept in this chat only')+'</p>'+
    '<div class="msgbody">'+esc(m.text)+'</div></details>';
 }).join('');
 return '<div class="carry-review"><b>'+count+(count===1?' saved reply':' saved replies')+' · Finished turns stay complete</b>'+
  '<p>Open each reply to see its text and who gets it. Unfinished text stays out.</p>'+rows+(p.resume.speedReset?
     '<p><b>Speed reset to Standard.</b> '+(p.resume.fastEligible?.length?'Fast is optional.':'Fast is unavailable.')+'</p>':'')+
     (p.resume.levelOptions?.some(list=>list.length>1)?'<p>Keep or lower reasoning. To increase it, start a new request.</p>':'')+'</div>';
}
function showProgress(r,completed){
 const active=r.messages.filter(m=>m.run===r.active);
 const first=active.find(m=>m.provider==='you');
 if(!first?.meta.turns)return;
 const kept=first.meta.resume?.completed||0;
 const names=active.filter(m=>m.state==='running'&&!m.meta.queued)
   .map(m=>m.role+' · '+(m.provider==='local'?(m.model||'Local'):title(m.provider)));
 const label=(kept+completed)+' of '+(kept+first.meta.turns.length)+' replies'+
   (kept?' · '+kept+' reused':'');
 const content=(names.length?names.join(' + '):'Checking progress')+'\n'+label;
 if(!stopTicket&&$('progress').textContent!==content)$('progress').textContent=content;
}
function resultProof(r,sampleProject,summary){
 const checked=r.checks.map(c=>'<li>'+esc(c.label)+'</li>').join('');
 const note=r.checks.some(c=>c.kind==='sample')?'Flux tested the sample rule. It did not run a real registration site.':
   'Only these file checks ran. Flux did not run the whole project.';
 const credit=teamText(r);
 const size=r.change.kind==='created'?'':'File size · '+r.change.beforeSize+' → '+r.size+' bytes. ';
 return '<div class="saved-proof"><div class="proof-facts">'+
  '<span class="proof-file">'+esc(r.path)+'</span><span>'+esc(originLabel(r.origin,sampleProject))+'</span></div>'+
  '<p class="proof-change">'+esc(changeText(r))+'</p>'+
  (credit?'<p class="proof-people">'+esc(credit)+'</p>':'')+
  '<details class="proof-checks"><summary>'+r.checks.length+' of '+r.checks.length+' file checks passed'+
  '</summary><ul>'+checked+'</ul><p>'+size+summary+'</p></details>'+
  '<p class="proof-note">'+note+'</p></div>';
}
function bindResultUndo(panel,thread,row,record){
 const button=panel.querySelector('[data-undo-result]');
 if(!button)return;
 const v=version,id=thread.id;
 const visible=()=>version===v&&page==='home'&&room?.id===id&&!room.active&&room.messages.at(-1)?.run===row.run;
 button.onclick=async()=>{
  if(busy||savingLocal||!visible()||!button.isConnected||button.disabled)return;
  if(!confirm(undoQuestion(record))||!visible())return;
  busy=true;button.disabled=true;button.textContent='Restoring…';composer();
  let error='';
  try{
   const saved=await api('room/work/undo-result',{project:thread.project,room:id,run:row.run,key:row.key,
    version:row.version,expectedAttempt:row.attempt,id:record.id,confirm:true});
   if(saved.action!=='undo'||saved.undoOf!==record.id||saved.after!==record.before||!saved.ok)
    error='The restore could not be confirmed. Open Work to check the latest file.';
  }catch(e){error=e.status===409?e.message:'The restore could not be confirmed. Review the receipt in Work.'}
  finally{
   busy=false;composer();
   if(visible()){
    await outcome(room,true);
    if(visible()){
     const heading=panel.querySelector('strong');
     if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
     if(error)notice(error);
    }
   }
  }
 };
}

$('run-outcome').addEventListener('click',async e=>{
 const button=e.target.closest('[data-resume-run]');
 if(!button||busy||savingLocal||room?.active)return;
 const id=room.id,run=button.dataset.resumeRun,v=version;
 const retry=button.dataset.retry==='yes',draft=button.dataset.draftOnly==='yes',label=button.textContent;
 const error=button.parentElement.querySelector('.resume-error');
 const current=()=>v===version&&room?.id===id&&!room?.active&&room.messages.at(-1)?.run===run;
 error.textContent='';
 busy=true;button.disabled=true;button.textContent='Checking team…';composer();
 try{
   await write;
   if(!current())return;
   if(saveError)throw new Error('Save your settings before reviewing a continuation.');
   const p=await api(draft?'room/draft-preview':retry?'room/retry-preview':'room/continue-preview',{room:id,run,settingsStamp});
   if(current())confirmPreview(p);
 }catch(err){
   if(current())error.textContent=err.message;
 }finally{
   busy=false;button.disabled=false;button.textContent=label;composer();
 }
});

async function outcome(thread,stay=false){
 const current=++resultRev, panel=$('run-outcome');
 panel.hidden=true;panel.replaceChildren();
 if(!thread||thread.active)return;
 const last=thread.messages.at(-1);
 if(!last)return;
 const lines=thread.messages.filter(m=>m.run===last.run);
 const first=lines.find(l=>l.provider==='you');
 const recovery=recoverySummary(lines);
 // Keep a real file receipt and Undo accessible, even on an inconsistent
 // record. A recovered reply cannot certify the automatic team sequence.
 if(recovery&&!first?.meta.assignment){
   panel.innerHTML='<div class="result-slip recovery-result"><strong>'+esc(recovery.title)+'</strong><p>'+esc(recovery.detail)+'</p></div>';
   panel.hidden=false;
   if(stay)followConversation();
   return;
 }
 if(!first?.meta.turns?.length)return;
 const done=lines.filter(l=>['local','codex','claude'].includes(l.provider)&&l.state==='done');
 const {online,local}=countTurns(done);
 const allRecorded=done.length===first.meta.turns.length&&lines.every(l=>l.state==='done');
 const complete=allRecorded&&!recovery;
 const elapsed=Math.max(...done.map(l=>l.finished||0))-first.created;
 const stopped=lines.some(l=>l.state==='stopped'||l.state==='interrupted');
 let heading=complete?'Team replies complete':stopped?'Run stopped':'Run incomplete', detail='',style='',link='',staleStop=false;
 let canResume=!recovery&&!complete&&!lines.some(assignmentChanged);
 if(!complete&&!first.meta.assignment)detail=stopped?'No more turns will start automatically.':'A teammate could not finish. No further turns will start automatically.';
 let disagreement='',slip=null,openBuilder=null,localDraft=null;
 const task=first.meta.assignment;
 if(task){
  link='<a href="#work">View task and checks →</a>';
  try{
   const view=await api('room/work/view',{project:thread.project});
   const row=view.tasks.find(t=>t.key===task.key);
   canResume=canResume&&row?.run===last.run&&row.version===task.version&&['stopped','failed'].includes(row.status);
   const receipt=row&&view.receipts.find(r=>r.id===row.receipt&&r.action==='apply'&&!r.undone);
   const file=row&&view.files.find(f=>f.path===row.path);
   const checks=receipt?.checks||[];
   if(!row||row.run!==last.run||row.version!==task.version){
    heading='Earlier revision';detail='The task has changed since these replies.';
   }else if(row.status==='open'&&row.note?.startsWith('Undone.')&&!row.receipt){
    heading='Change undone';
    detail='Flux reversed this save. Open Work to see the current private copy.';
    canResume=false;
   }else if(row.status==='stale'){
    heading='File changed';
    staleStop=!row.receipt&&!row.after&&lines.some(assignmentChanged);
    const reason=row.receipt||row.after?'The private file changed after the earlier save. ':
      staleStop?'Flux stopped before saving this reply. ':'';
    detail=reason+'Open Work, review the current file and choose Save revision.';
    link='<a href="#work">Review in Work →</a>';
   }else if(row.savedReviewIssue||receipt?.comparison?.numberUnverified||receipt?.comparison?.filePermissionIssue){
    heading=row.filePermissionIssue||receipt?.comparison?.filePermissionIssue?'Check the saved file':'Check the saved number';
    detail=esc(row.comparison?.label||receipt?.comparison?.label||'The original calculation needs review.')+
      (receipt?.undoState==='available'?' The saved copy is still here. Open Work for a new review or check the receipt for Undo.':
       ' Open Work to review this file. Undo is unavailable for this copy.');
    link='<a href="#work">Review in Work →</a>';
    canResume=false;
   }else if(row.status==='checked'&&receipt?.ok&&receipt.path===row.path&&receipt.after===file?.hash&&
        checks.length&&checks.every(c=>c.ok)){
    const same=receipt.undoState==='available';
    heading=same?'Private copy saved':'Saved content matches';
    if(same)style='result-good';
    detail=originLabel(receipt.origin,view.sampleProject)+' · '+esc(row.path)+' · '+checks.length+' of '+checks.length+' file checks passed at save time. '+
      (same?(row.note?.startsWith('Flux checked and saved only')?'Only the file contents inside the reply were saved. ':'')+(receipt.origin==='import'?'Your original stays unchanged.':'Only the file in Flux was updated.'):
       receipt.undoState==='different-copy'?'Undo is off. Flux sees a different file at this path. The text matches. Open Work to review it.':
       receipt.undoState==='saved-again'?'Undo is off. The text matches, but the file changed after Flux saved it. Open Work to review it.':
       'Undo is off. Open Work to review the latest receipt for this file.');
    if(receipt.comparison){
      detail+=' '+esc(comparisonText(receipt.comparison,receipt));
      if(receipt.manualDifference){style='';heading=needsReview(receipt.comparison)?'You saved this version':'You saved a different version'}
      else if(same&&receipt.savedBy==='you')heading=receipt.comparison.edited?'You corrected and saved this file':'You approved this file';
    }
    if(canShowUndo(receipt,row,allRecorded,lines,thread.id))
      slip={record:receipt,row,body:resultProof(receipt,view.sampleProject,detail)};
   }else{
    heading=({draft:'Review the draft',failed:'Run incomplete',blocked:'Needs a fix',stopped:'Run stopped',open:'Task still open'})[row.status]||'Check the task';
    if(row.difference&&['draft','blocked'].includes(row.status)){
      disagreement=differenceView(row.difference,row.comparison,esc);
      link='<a href="#work">Compare files in Work →</a>';
    }
    if(row.localDraftIssue)heading=previewIssueTitle(row)||heading;
    if(!row.localDraftIssue&&row.status==='blocked'&&row.review?.priorBuilder&&!row.proposal){
      heading='Review needed';
      openBuilder={projectId:thread.project,key:row.key,openBuilder:{run:row.run,version:row.version,attempt:row.attempt}};
      link='<div class="proof-actions"><button type="button" class="btn" data-open-builder>Review draft in Work</button>'+link+'</div>';
    }
    if(row.localDraft){
      heading='Check this local draft';
      localDraft={projectId:thread.project,key:row.key,localDraft:{run:row.run,version:row.version,attempt:row.attempt,id:row.proposal}};
      link='<div class="proof-actions"><button type="button" class="btn" data-review-local>Review change in Work</button></div>';
    }
    if(row.status==='draft'&&row.comparison&&!row.comparison.matches){
      heading=needsReview(row.comparison)?'Review needed':'The draft differs from the review';
    }
    if(row.needsRevision&&!row.receipt&&row.status==='draft'&&!row.localDraftIssue)heading='Review only';
    detail=row.needsRevision&&!row.receipt&&row.status==='draft'&&!row.localDraftIssue?'Nothing will be saved.':row.status==='checked'?'The saved copy could not be verified.':esc(row.note||'No verified save for this run.');
   }
  }catch{canResume=false;heading='Save unconfirmed';detail='Open Work to check the private file.'}
 }
 if(current!==resultRev||room?.id!==thread.id||room.active||page!=='home')return;
 const follow=stay||atConversationEnd();
 const replies=recovery?'<small>'+esc(recovery.title)+'. '+esc(recovery.detail)+'</small>':
    !done.length&&(staleStop||canResume)?'':'<small>Completed replies · '+online+' online · '+local+' local'+
    (complete&&elapsed>0?' · '+(elapsed/1000).toFixed(1)+' s':'')+'</small>';
 if(first.meta.draftOnly&&!task){
   heading=complete?'Codex draft ready':stopped?'Draft stopped':'Draft incomplete';
   detail=complete?'Codex worked alone. Review the draft before using it.':'No more turns will start. You can open a new request.';
 }
 const resume=recoveryCard(first,lines,done,canResume);
 const noClaudeTask=lines.filter(m=>m.provider==='claude'&&m.state!=='done').length===1&&lines.some(m=>m.provider==='system'&&m.state==='failed'&&
    m.body==='Claude · Claude startup stopped. Flux could not verify Claude’s built-in features. No task was sent to Claude.');
 if(resume&&!done.length&&!first.meta.resume?.completed){
   const cause=lines.find(m=>m.provider==='system'&&m.state==='failed');
   const issue=cause&&claudeStartIssue(cause);
   if(issue){
     heading='Claude could not start';
     const inventory=cause.meta?.inventory;
     const count=inventory?.expected;
     const matches=Number.isSafeInteger(count)&&count>0&&count<=64&&Number.isSafeInteger(inventory.missing)&&
       inventory.missing>=0&&inventory.missing<=count&&Number.isSafeInteger(inventory.extra)&&inventory.extra>0&&
       count-inventory.missing+inventory.extra<=64;
     detail=noClaudeTask?'Flux could not verify Claude’s built-in features. No task was sent to Claude.':
       matches&&issue.startsWith('Unrecognized built-in component.')?
       'Flux recognized '+(count-inventory.missing)+' of '+(count-inventory.missing+inventory.extra)+
       ' Claude components. No reply was shared or saved. Check Claude Code before another attempt.':
       claudeRecoveryDetail(issue);
   }else if(task&&!stopped)detail='Your task is still open. No changes were saved.';
 }
 if(resume&&lines.some(m=>m.provider==='system'&&m.state==='failed'&&
     /included usage|credit availability changed|Claude reported a limit or extra usage warning/.test(m.body))){
   heading='Check your subscription';
   detail='Check your plan or wait for a reset. No follow-up started. You can also start a new task in Local only or try the offline sample.';
 }
 const reused=first.meta.resume?.completed||0;
 const kept=reused?'<small>'+reused+(reused===1?' earlier reply':' earlier replies')+' reused · '+(reused+done.length)+' of '+first.meta.resume.total+' complete</small>':'';
 const interruptedOnline=!complete&&lines.some(l=>(l.provider==='codex'||(l.provider==='claude'&&!noClaudeTask))&&l.state!=='done');
 panel.innerHTML='<div class="result-slip '+style+'"><strong>'+heading+'</strong>'+
    (detail?'<p>'+detail+'</p>':'')+disagreement+resume+replies+kept+
    (interruptedOnline?'<small>A stopped online turn may still count toward your subscription.</small>':'')+link+'</div>';
 if(slip){
   panel.innerHTML='<div class="result-slip saved-result '+style+'">'+
    '<strong>'+esc(heading)+'</strong>'+slip.body+
    '<div class="proof-actions">'+link+'<button type="button" class="btn" data-undo-result>Undo this change</button></div>'+
    '<div class="proof-meta">'+replies+kept+'</div></div>';
   bindResultUndo(panel,thread,slip.row,slip.record);
 }
 if(localDraft)panel.querySelector('[data-review-local]').onclick=()=>go('work',localDraft);
 if(openBuilder)panel.querySelector('[data-open-builder]').onclick=()=>go('work',openBuilder);
 panel.hidden=false;
 if(!stopCard.hidden){stopSummary.disabled=false;summaryVisible()}
 if(follow)followConversation();
}

function toggle(key){
 if(savingLocal)return;
 if(key==='dynamic'){
  const dynamic=!opts.dynamic;
  const preferLocal=!localScope()&&opts.localEnabled&&dynamic&&opts.dynamicScope==='hosted'&&(opts.internet==='offline'||Object.values(opts.assignments).some(p=>p==='local'));
  return localChange({dynamic,dynamicScope:preferLocal?'local':opts.dynamicScope||'hosted'});
 }
 opts[key]=!opts[key];save().catch(()=>{});lineup()
}
function nav(){
 $('nav').innerHTML=Object.entries(pages).map(([id,[name,icon]])=>'<a href="#'+id+'" '+(id===page?'aria-current="page"':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icon+'"/></svg><span class="lbl">'+name+'</span>'+(id==='brief'&&state.decisions.length?'<span class="count">'+state.decisions.length+'</span>':'')+'</a>').join('');
 $('convs').innerHTML=state.threads.map(t=>'<a class="conv" title="'+esc(t.title)+'" href="#thread/'+esc(t.id)+'" aria-current="'+(room?.id===t.id)+'">'+(t.active?'● ':'')+esc(t.title)+'</a>').join('')||'<small>Your chats will appear here.</small>';
 $('waiting').innerHTML=state.decisions.length?'<a href="#brief">'+state.decisions.length+' waiting for your review →</a>':'';
 const active=state.threads.find(t=>t.active);
 $('live').innerHTML=room?.active?'● Live':active?'<a href="#thread/'+esc(active.id)+'">View live run</a>':'';
}
function lineup(){
 paintLocal();routeSummary();
 const live=room?.active;
 const run=live&&room.messages.find(m=>m.run===live&&m.provider==='you');
 const current=run?.meta.turns;
 const tools=mode()==='tools',auto=opts.dynamic;
 $('mode').querySelector('[value="adaptive"]').disabled=!auto;
 $('teamlabel').textContent=live?'Live team':tools?'Built-in tools':'Your team';
 $('auto').hidden=!!live||tools;$('why').textContent=live?run.meta.reason:tools?'These tools use fixed steps on this computer. No AI or account required.':auto?({local:'The team uses installed models only.',first:'Stay local unless you switch to a hosted team.',mixed:'Review local and hosted roles before sending.',hosted:'Flux matches the task to Codex and Claude.'})[opts.dynamicScope]:'Turn this on to let Flux choose who does what for each request.';
 if(live){
   const replies=room.messages.filter(m=>m.run===live&&m.provider!=='you');
   $('lineup').innerHTML=current.map((t,i)=>'<div class="member"><i>'+t.stage+'</i><b>'+t.role+'<small>'+(t.provider==='local'?'Local · '+esc(t.model||'Ollama'):title(t.provider))+'</small></b><span>'+(replies[i]?.meta.queued?'Queued':({done:'✓ Done',running:'Live'}[replies[i]?.state]||'Next'))+'</span></div>').join('');
   $('turns').textContent=run.meta.dynamic?'Dynamic selection':'Manual selection';
   return;
 }
 const selected=rosterKeys();
 $('lineup').innerHTML=tools?'':mode()==='adaptive'?'<div class="adaptive-team"><b>Builder</b><small>Creates the first answer</small><b>Additional roles as needed</b><small>Plan, review or check another angle</small></div>':selected.map((k,i)=>'<div class="member"><i>'+(i+1)+'</i><b>'+title(k)+'<small>'+(mode()==='solo'?'Answers directly':roles[k])+'</small></b>'+(auto?'<span>Auto</span>':manualPicker(k))+'</div>').join('');
 $('turns').textContent=({adaptive:'1 to 4 turns · Flux weighs complexity, risk and earlier checks. Preview the exact team before starting.',round:'4 turns · The builder revises the draft after review.',parallel:'4 turns · The builder and specialist work independently. Local models take turns. The auditor combines both answers.',pair:'2 turns · The builder drafts and the auditor returns the revised result.',solo:'1 turn · One agent answers directly.',tools:agent?'Using the '+(state.agents.find(a=>a.id===agent)?.name||'selected')+' template.':'Plan a project, review notes, check progress or propose a memory.'})[mode()];
}
function composer(){
 const tools=mode()==='tools';
 $('composer').hidden=!!room?.active;
 $('running').hidden=!room?.active;
 $('include').hidden=tools||!room||!room.messages.some(m=>m.state==='done'&&['codex','claude','local','you'].includes(m.provider));
 $('toolbox').hidden=!tools;
 $('privacy').textContent=tools?'Runs on this computer. Plans update Projects. Memory changes wait for review.':'Review your lineup before sending.';
 for(const button of document.querySelectorAll('#dynamic,#dark,[data-pref="dynamic"],[data-pref="dark"]'))button.disabled=savingLocal;
 $('review').textContent=savingLocal?'Saving settings…':busy?'Please wait…':tools?'Run tool':'Review run ↗';
 $('mode').querySelector('[value="tools"]').disabled=!!assignment;
 $('request').readOnly=busy||!!assignment;$('project').disabled=busy||!!room||!!assignment;$('add').disabled=busy||!!assignment;$('review').disabled=busy||savingLocal||!currentOwner(owner,state.projects);$('mode').disabled=busy;
 $('open-project').disabled=busy;
 $('request').placeholder=tools?'Try “Plan a workshop” or attach notes to review…':room?'Add a follow-up for the team…':'Describe the task, who it’s for and what you want back…';
 $('starters').hidden=!!room||tools||!!assignment;
 $('welcome').hidden=!!room||!!assignment;
 $('welcome').querySelector('p').textContent=tools?'Use a built-in tool to organize a project or review a text file on this computer.':'Give your team a goal. Watch the plan, draft and review come together in one conversation.';
 lineup();
}
function projectCaption(id){
 return id===null?'No project':projectLabel(state.projects,state.projects.find(p=>p.id===id))||'Project';
}
function projectHint(message=''){
 const line=$('project-hint');
 line.textContent=message;line.hidden=!message;
}
function clearAttachment(){
 $('file').value='';$('removeFile').hidden=true;
}
// An unavailable project's draft never moves into a different message.
// Show a separate read-only copy only after an explicit request in this tab.
let shownDrafts=[];
function unavailableDrafts(){
 const area=$('lost-drafts');
 const visible=page==='home'&&!room&&!assignment&&owner?.ordinary;
 const missing=visible?drafts.unavailable(state.projects).filter(item=>item.owner.key!==owner.key):[];
 // A focus refresh must not collapse a panel while someone copies a note.
 if(visible&&missing.length===shownDrafts.length&&missing.every((t,i)=>t===shownDrafts[i]))return;
 shownDrafts=missing;
 area.replaceChildren();area.hidden=true;
 if(!missing.length)return;
 const title=document.createElement('b');
 title.textContent=missing.length===1?'Recover an unsent draft':'Recover '+missing.length+' unsent drafts';
 const copy=document.createElement('p');
 copy.textContent='The project is unavailable. Copy your text before closing or reloading this tab.';
 area.append(title,copy);
 missing.forEach(({owner:source,text},index)=>{
   const detail=document.createElement('details'),summary=document.createElement('summary');
   summary.textContent=source.label+' · Draft '+(index+1);
   detail.append(summary);
   detail.ontoggle=()=>{
     if(!detail.open){detail.replaceChildren(summary);return}
     const field=document.createElement('textarea'),select=document.createElement('button');
     field.readOnly=true;field.rows=3;field.value=text;
     field.setAttribute('aria-label',summary.textContent+' (read only)');
     select.textContent='Select text';select.type='button';select.className='btn';
     select.onclick=()=>{field.focus();field.select()};
     detail.append(field,select);
   };
   area.append(detail);
 });
 area.hidden=false;
}

// Once the workspace acknowledges a request, remove precisely the snapshot
// that it accepted. A slow response cannot redirect a newer view.
function submitted(ticket,v,id,continuing=false){
 if(typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)){
   notice('Flux could not confirm the request. Check your conversations before trying again.');
   return;
 }
 const finished=ticket&&drafts.complete(ticket);
 const exact=finished&&owner?.key===ticket.owner.key&&$('request').value===ticket.text;
 if(!continuing&&(exact||(!ticket&&v===version)))clearDraft();
 if(v===version){go('thread/'+id);return}
 if(page==='home')unavailableDrafts();
 notice('Request received. ');
 const link=document.createElement('a');
 link.href='#thread/'+id;link.textContent='Open conversation';
 $('notice').append(link);
}

function showProjects(){
 unavailableDrafts();
 const valid=currentOwner(owner,state.projects);
 const list=state.projects;
 const empty=!project&&list.length>1?'No project · '+list.length+' available':'No project';
 $('project').innerHTML='<option value="">'+empty+'</option>'+list.map(p=>
   '<option value="'+esc(p.id)+'">'+esc(projectLabel(list,p))+'</option>').join('');
 if(!valid&&project){
   $('project').add(new Option('Project unavailable','missing',false,true));
   projectHint('This project is unavailable. Copy your text here or choose another project to review its own draft.');
 }else $('project').value=project||'';
 $('project').disabled=busy||!!room||!!assignment;
 $('add').hidden=!!room||!!assignment;$('export').hidden=!room;
 $('edition').textContent=project?valid?projectCaption(project):'Project unavailable':room?'Conversation':'New conversation';
 // A new window never decides where a request belongs. With a single
 // available project, offer an explicit return without sending anything.
 const item=list.length===1?list[0]:null;
 const offer=valid&&!project&&owner.ordinary&&item?.status==='active'&&draftOwner(list,item.id);
 const pick=$('open-project');
 pick.hidden=!offer;pick.disabled=busy;
 pick.textContent=offer?'Use '+projectLabel(list,item):'';
 pick.onclick=offer?()=>{
   if(!currentOwner(offer,state.projects)||state.projects.length!==1)return;
   selectProject(offer.id);
 }:null;
 $('review').disabled=busy||savingLocal||!valid;
}
function selectProject(id){
 if(page!=='home'||room||assignment||busy||$('preview').open){showProjects();return}
 const next=draftOwner(state.projects,id,{agent,tool:directTool});
 if(!next){showProjects();projectHint('Choose an available project.');return}
 if(next.key===owner?.key){showProjects();return}
 const text=$('request').value;
 const prior=currentOwner(owner,state.projects)?projectCaption(project):null;
 const attached=!!$('file').files.length;
 drafts.keep(owner,text);
 project=id;owner=next;
 clearAttachment();
 $('request').value=drafts.read(owner);
 if($('notice').classList.contains('local-pause'))notice('');
 showProjects();composer();
 const hint=[];
 if(text&&prior)hint.push('Your draft stayed in '+prior+' in this tab.');
 if($('request').value)hint.push('Restored the draft for '+projectCaption(id)+'.');
 if(attached)hint.push('Reattach any file you need.');
 projectHint(hint.join(' '));
 if(!text&&!$('request').value)$('request').focus();
}
function message(m,final,assigned,changed){
 const hosted=['claude','codex','local'].includes(m.provider),ok=m.state==='done';
 const stopped=changed&&['failed','stopped'].includes(m.state);
 let content='<article class="post '+(m.meta.recovered?'recovered ':'')+(m.state==='running'?'busy':final?(assigned?'finish proposal':'finish'):'')+'" data-from="'+esc(m.provider)+'"><header><b>'+esc(m.role)+'</b>';
 if(hosted)content+='<strong>'+title(m.provider)+'</strong>';
 if(final)content+='<span>'+(assigned?'Proposed result':'Team reply')+'</span>';
 content+='<time>'+time(m.created)+'</time></header>';
 if(isRecoveredReply(m))content+='<div class="recovery-note"><b>Recovered reply</b>Saved separately from the team run.</div>';
 content+=readableMessage(m);
 if(hosted&&!ok&&m.body&&m.state!=='running')content+='<small>Partial reply · Excluded from further handoffs</small>';
 if(hosted&&m.state==='failed'&&['changed','unverified'].includes(m.meta.modelIssue))
   content+='<small>Reply withheld. '+(m.meta.modelIssue==='changed'?'The model changed.':'Flux could not verify the selected model.')+'</small>';
 else if(!m.body&&!ok&&m.state!=='running'&&!stopped)content+='<small>No public reply was received.</small>';
 if(hosted&&m.meta.pace)content+='<small>Requested · '+esc(paceLabel(m.meta.pace))+'</small>';
 if(m.model||!ok)content+='<small>'+esc([m.model,stopped?'Stopped':!ok&&title(m.state)].filter(Boolean).join(' · '))+'</small>';
 if(m.meta.turns)content+=reviewDetails(m.meta)+'<details><summary>'+(m.meta.dynamic?'Dynamic':'Manual')+' team · '+m.meta.turns.length+(m.meta.turns.length===1?' turn · ':' turns · ')+m.meta.history+' prior messages</summary>'+esc(m.meta.reason)+'<p>'+m.meta.turns.map(t=>t.stage+'. '+esc(t.role)+' · '+(t.provider==='local'?'Local · '+esc(t.model||'Ollama'):title(t.provider))+(t.pace?' · '+esc(paceLabel(t.pace))+' requested':'')).join('<br>')+'</p></details>';
 if(ok&&m.provider==='local'&&m.meta.localMemory)content+=localMemoryDetails(m.meta.localMemory);
 if(m.meta.log)content+='<small>'+esc(m.meta.log.join(' · '))+'</small>';
 if(ok&&(hosted||m.meta.artifact||m.meta.decisionId)){
  content+='<footer>';
  if(hosted)content+='<button class="link" data-pin="'+m.id+'">'+(room.project?'Propose project note':'Suggest for memory')+'</button>';
  if(hosted||m.meta.artifact)content+='<button class="link" data-save="'+m.id+'">Save text ↓</button>';
  if(m.meta.decisionId)content+='<a class="link" href="#brief">Review in Brief →</a>';
  content+='</footer>';
 }
 return content+'</article>';
}
function render(r){
 const was=room?.active,prior=room?.updated;
 const follow=!prior||atConversationEnd();
 room=r;
 if(!r){clearStop();$('feed').replaceChildren();return}
 const runs=new Map(),assigned=new Set(),posts=$('feed'),completed=new Map();
 const changed=new Set(r.messages.filter(assignmentChanged).map(m=>m.run));
 const separate=new Set(r.messages.filter(isRecoveredReply).map(m=>m.run));
 for(const m of r.messages){
  if(m.meta.assignment)assigned.add(m.run);
  if(m.meta.turns)runs.set(m.run,m.meta.turns.length);
  else if(m.state==='done'&&['codex','claude','local'].includes(m.provider))completed.set(m.run,(completed.get(m.run)||0)+1);
  const final=!separate.has(m.run)&&['codex','claude','local'].includes(m.provider)&&runs.has(m.run)&&completed.get(m.run)===runs.get(m.run);
  let row=$('post'+m.id);
  if(!row){row=document.createElement('div');row.id='post'+m.id;posts.appendChild(row)}
  const saved=separate.has(m.run)?'separate':'normal';
  if(row.dataset.done!==saved){
   row.innerHTML=message(m,final,assigned.has(m.run),changed.has(m.run));
   if(m.state!=='running')row.dataset.done=saved;
  }
 }
 if(!prior||was!==r.active||prior!==r.updated||$('run-outcome').hidden&&!r.active)void outcome(r,follow);
 if(r.active&&stopTicket&&(stopTicket.run!==r.active||stopTicket.id!==r.id))clearStop();
 if(r.active)showProgress(r,completed.get(r.active)||0);
 if(was!==r.active){composer();nav()}else if(r.active)lineup();
 stopUpdate(r);
 if(follow&&(was||r.active))followConversation();
 if(!stopCard.hidden)summaryVisible();
}
function watch(id){
 stream?.close();const source=stream=new EventSource('/api/room/events/'+id);
 source.onmessage=e=>{
  if(stream!==source||room?.id!==id)return;
  const r=JSON.parse(e.data),ended=room?.active&&!r.active;render(r);
  if(r.active)$('live').textContent='● Live';else nav();
  if(ended)refresh().catch(notice)
 };
 source.onerror=()=>{if(stream===source)$('live').textContent='Reconnecting…'};
}
function download(name,text){
 const a=document.createElement('a');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
 a.href=url;a.download=name;a.hidden=true;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function extra(){
 const items={
  tools:'<p>Use a built-in tool without sending anything to an AI provider.</p>'+[['plan','Create a project plan'],['review','Review a text file'],['status','Check project progress'],['memory','Propose a memory']].map(([k,t])=>'<article><button class="link" data-tool="'+k+'">'+t+' →</button></article>').join('')+'<p><a href="#practice">Explore practice examples →</a></p>',
  models:'<article class="local-panel" data-local-panel></article><p>Codex uses your signed-in ChatGPT subscription. Claude uses your Claude.ai subscription through Claude Code. Flux checks the selected accounts when you review a run.</p><p>Local roles use your selected installed model. API keys and automatic downloads are disabled. Agent profiles in Studio are templates for built-in tasks.</p><p><a href="#home">Assign agents →</a></p><p><a href="#catalog">View model tools →</a></p>',
  activity:state.activity.map(t=>'<article><small>'+esc(new Date(t.created).toLocaleString())+'</small>'+esc(t.text)+'</article>').join('')||'<p>Activity will appear here after your first task.</p>',
  settings:'<article><button type="button" data-team-guide class="btn">Set up models →</button></article><article class="local-panel policy-choices" data-policies></article>'+['dark','dynamic'].map(k=>'<article><label class="flip">'+(k==='dark'?'Dark mode':'Dynamic agent selection')+'<button class="switch" role="switch" aria-label="'+(k==='dark'?'Dark mode':'Dynamic agent selection')+'" data-pref="'+k+'"></button></label></article>').join('')+'<article class="local-panel" data-local-panel></article><article><a href="#preferences">Team settings →</a></article><article><a href="#setup">Set up a team →</a></article><article><a href="#models">Model connections →</a></article>',
  practice:'<article><h3>Practice with a sample team</h3><p>Watch a sample team catch a mistake, check the correction and undo it. Simulated replies stay in a new tab. No account or AI needed.</p><a href="/team-practice.html" target="_blank" rel="noopener noreferrer">Practice with a sample team ↗</a></article>'+
    '<article><h3>Make a private copy</h3><p>Open Work and choose <b>Try a sample project</b> to save and undo a change on this computer.</p><a href="#work">Open Work →</a></article>'+
    '<article><details><summary>Original paperwork examples</summary><p>These older examples use a separate Flux installation for sample paperwork, approvals, jobs and receipts. That installation is not included here. Use this link only if you already have the original Flux examples running on this computer.</p><a href="http://127.0.0.1:4891/" target="_blank" rel="noopener noreferrer">Open original examples ↗</a></details></article>'
 };
 $('extra').innerHTML='<h2>'+esc(pages[page]?.[0]||names[page])+'</h2>'+(Object.hasOwn(items,page)?items[page]:'');
 apply();paintLocal();
}
async function refresh(){
 const v=version;const data=await api('room');if(v!==version)return;
 state=data;nav();if(page==='home')showProjects();
}
function go(key,values={}){
 navigation=values;
 if(location.hash==='#'+key)route().catch(notice);else location.hash=key;
}
window.yesGo=go;
async function route(){
 const v=++version;const values=navigation;navigation={};notice('');
 const raw=location.hash.slice(1),id=/^thread\/[0-9a-f-]{36}$/.test(raw)?raw.slice(7):'';
 // Bind the draft before changing views. A slow or failed load must
 // never leave an old request under another project's controls.
 if(page==='home')drafts.keep(owner,$('request').value);
 owner=null;directTool=null;
 unavailableDrafts();
 $('request').value='';clearAttachment();projectHint();
 if($('preview').open&&!$('cancel').disabled)$('preview').close();
 clearStop();assignment=null;stream?.close();stream=null;room=null;$('feed').replaceChildren();void outcome(null);
 page=Object.hasOwn(pages,raw)||Object.hasOwn(names,raw)||studio.includes(raw)?raw:'home';
 $('sidebar').classList.remove('open');$('menu').setAttribute('aria-expanded','false');
 // A prior task may still be mounted in this hidden pane. Clear it before
 // it can be exposed, including during a slow or failed workspace fetch.
 if(page==='work')$('extra').replaceChildren();
 $('v-home').hidden=true;$('extra').hidden=page==='home'||studio.includes(page);
 $('studio-mount').hidden=!studio.includes(page);$('crumb').textContent=pages[page]?.[0]||names[page]||'Workspace';
 $('scroll').scrollTop=0;
 window.showStudio?.(studio.includes(page)?page:null,values);
 routeSummary();
 const [data,thread]=await Promise.all([api('room'),id?api('room/thread/'+id):null]);
 if(v!==version)return;
 state=data;
 if(page==='home'){
  workflowChoice=0;
  agent=values.agentId||null;directTool=values.tool||null;
  assignment=values.assignment||null;
  const resume=!thread&&!assignment&&!values.fresh&&!agent&&!directTool&&
      !Object.hasOwn(values,'projectId')&&!Object.hasOwn(values,'text');
  project=thread?thread.project??null:resume?drafts.previous(state.projects):values.projectId??null;
  owner=draftOwner(state.projects,project,{room:thread?.id??null,agent,tool:directTool,assignment:!!assignment});
  const task=assignment||thread?.messages.findLast(m=>m.meta.assignment)?.meta.assignment;
  $('task-context').hidden=!task;
  if(task){
   work.remember(project,task.key);
   $('task-context').innerHTML='Revision '+task.version+' · '+esc(task.path||task.title)+' · <a href="#work">View task and checks →</a>';
  }
  $('request').value=owner?(values.text??drafts.read(owner)):'';
  $('v-home').hidden=false;
  $('history').checked=!thread?.messages.some(m=>m.provider==='local'||m.meta?.assignment);
  if(values.tool||agent||thread?.messages.at(-1)?.provider==='tool'){$('mode').value='tools';$('tool').value=values.tool||'auto'}
  else if(values.fresh||values.projectId||thread||!id){
    const format=thread?.messages.findLast?.(m=>m.meta.mode)?.meta.mode;
    $('mode').value=(format==='adaptive'&&!opts.dynamic?'round':format)||(opts.dynamic?'adaptive':'round');
  }
  if(thread){$('crumb').textContent=thread.title;render(thread)}
  showProjects();composer();
  if(thread)watch(id);
  if(thread)requestAnimationFrame(()=>{if(v===version)followConversation()});
 }else if(page==='work'){
  $('team-status').textContent='Private files';
  nav();await work.show($('extra'),state.projects,values);
 }else if(!studio.includes(page))extra();
 nav();
}
function clearDraft(){
 drafts.clear(owner);$('request').value='';clearAttachment();projectHint();
}
let expiryTimer=null;
let readChoices;
// A review belongs to one displayed team. It never changes an account or
// grants permission to spend credits, even if a provider reports a balance.
function subscriptionReview(p){
 const has=k=>p.turns.some(t=>t.provider===k);
 const codex=has('codex'),claude=has('claude');
 const section=$('allowance'),box=$('usage-review'),help=$('usage-title'),steps=$('usage-steps');
 section.hidden=!(codex||claude);
 box.checked=false;box.disabled=section.hidden;
 steps.hidden=true;$('plan').hidden=false;section.scrollTop=0;
 const pct=p.connections?.codex?.allowance?.highestUsed;
 const available=p.connections?.codex?.allowance?.creditsAvailable;
 const hint=codex&&Number.isFinite(pct)?' · Codex up to '+pct+'% used':'';
 const buttonTitle='Where to check usage'+hint;
 help.textContent=buttonTitle;help.setAttribute('aria-expanded','false');
 help.onclick=()=>{
   const showing=steps.hidden;
   $('plan').hidden=showing;steps.hidden=!showing;
   help.setAttribute('aria-expanded',String(showing));
   help.textContent=showing?'← Back to team review':buttonTitle;
   if(showing)steps.scrollTop=0;
   update();
 };
 steps.replaceChildren();
 const line=(title,text)=>{
   const node=document.createElement('p'),name=document.createElement('strong');
   name.textContent=title;node.append(name,document.createTextNode(text));steps.append(node)
 };
 if(codex){
   line('Flux safety margin',available===false?'Flux pauses at 95% reported use. Fast also requires model support and a fresh choice.':
     'Flux keeps Codex at Standard and pauses it at 80% reported use while credits are available or unconfirmed.');
   line('Codex → Settings → Usage & billing','Check your remaining usage and credit balance. Turning off auto-reload stops new purchases. Existing credits can still be used.');
   if(Number.isFinite(pct))line('Codex reported up to '+pct+'% used','This is the highest usage across reported limits, rounded up. It can change while your team works.');
 }
 if(claude)line('Claude → Settings → Usage','Check remaining usage. Turn off Usage credits and auto-reload if available.');
 line('Unsure about your plan?','Cancel and try the offline sample, or choose Local only with a model on this computer. Flux cannot guarantee a stop before credits are used.');
 $('usage-caution').textContent=!codex?'Turn off usage credits in Claude. Flux may receive a warning too late.':
  available===true?'Codex reports available credits. It may use them if a warning arrives late.':
  available===false?'Codex reports no credits available. Usage can change.':
  'Codex credit status unknown. Warnings can arrive late.';
 const update=()=>{$('start').disabled=plan!==p||Date.now()>=until||!steps.hidden||(!section.hidden&&!box.checked)};
 const until=Date.now()+180000;
 box.onchange=()=>{if(!steps.hidden&&box.checked)help.click();else update()};
 $('plan').onchange=event=>{
   if(event.target.matches('select, input')){box.checked=false;update()}
 };
 update();
 return until;
}
// If an explanation opens just above the approval bar, reveal its text
// within this dialog. Preserve the summary's keyboard focus and scroll only
// as far as needed. Very long details start at their heading.
$('plan').addEventListener('toggle',event=>{
 const section=event.target;
 if(!section.matches('details[open]'))return;
 requestAnimationFrame(()=>{
   const pane=$('plan'),dialog=$('preview');
   if(!dialog.open||!section.open||!pane.contains(section))return;
   const panel=getComputedStyle(pane).overflowY==='visible'?dialog:pane;
   const viewport=panel.getBoundingClientRect(),bar=dialog.querySelector('.buttons').getBoundingClientRect();
   const top=viewport.top+8,bottom=Math.min(bar.top,viewport.bottom)-8;
   if(top>=bottom)return;
   const rect=section.getBoundingClientRect();
   if(rect.top<top||rect.bottom>bottom){
     const offset=rect.height>bottom-top||rect.top<top?rect.top-top:rect.bottom-bottom;
     panel.scrollTop+=Math.ceil(offset);
   }
 });
},true);
function confirmPreview(p){
 plan=p;
 $('confirmTitle').textContent=p.draftOnly?'One Codex draft':p.retry?'Review retry':p.resume?'Review remaining turns':'Review this run';
 const a=p.assignment;
 const titleLine=a?'<div class="team-file">Private copy · '+esc(a.path)+' · Revision '+a.version+(a.hasDraft?' · Includes the last checked draft':'')+'</div>':'';
 const request='<p class="team-request">'+esc(a?.title||p.text)+'</p>';
 const full=a?'<details class="team-input"><summary>Inspect the exact request'+(p.hasSource===false?'':' and file')+'</summary><div class="msgbody">'+esc(p.text)+'</div></details>':'';
 const view=audience(p);
 const note=localCheckText(p.turns);
 const localVersion=note?'<p class="local-version">'+esc(note)+'</p>':'';
 const why='<details class="team-why"><summary>Why this team?</summary>'+reviewDetails(p)+
   '<p>'+esc(p.reason)+'</p>'+p.turns.map(t=>'<p><b>'+esc(t.role)+'</b> · '+esc(t.task)+'</p>').join('')+'</details>';
 const memoryNote=p.turns.some(t=>t.provider==='local')?
  '<details class="team-why"><summary>Local memory checks</summary><p>Flux saves the model count and combined size reported by Ollama before and after each local reply. Only totals are kept with the reply. They stay out of agent prompts. Flux waits up to 0.2 seconds for each reading.</p></details>':'';
 const label=p.review?.task?title(p.review.task):'General';
 const online=p.turns.filter(t=>t.provider!=='local').length;
 const usesCodex=p.turns.some(t=>t.provider==='codex');
 const credit=p.connections?.codex?.allowance?.creditsAvailable;
 const cost=usesCodex?(credit===false?'Flux pauses Codex at 95%':'Codex at Standard only · Pause at 80%'):'Check Claude usage credits';
 const count=online?(online+(online===1?' online turn':' online turns')+' · '+cost):'Local only · No online turns';
 const paused=p.connections?.codex?.usagePaused?'<small class="budget-pause">Codex paused to protect your included usage. Review the proposed team.</small>':'';
 const overview='<div class="team-budget">'+count+paused+'</div>';
 const destination=p.project?'<div class="team-file">Project · '+esc(projectCaption(p.project))+'</div>':'';
 $('plan').innerHTML=overview+destination+previewScope(p,view)+titleLine+request+full+earlierMessages(p)+recoveryPreview(p)+plannedRoles(p,view)+'<div class="team-judgment">'+
    [label,reviewLabel(p.review,null,false,p.assignment),p.assignment?.needsRevision?'Chat only':p.draftOnly?'Draft only':p.autonomy&&autonomyLabels[p.autonomy]].filter(Boolean).map(esc).join(' · ')+'</div>'+
    fileEffect(p)+'<div id="intelligence"></div>'+localVersion+why+memoryNote;
 const showSpeed=n=>{
   $('speed-note').textContent=n?'Fast speed on '+n+(n===1?' turn.':' turns.')+' ChatGPT Pro uses 2.5× Standard allowance (Dec 2026). Check credits in Codex → Settings → Usage & billing.':'';
 };
 if(p.resume){
   readChoices=resumeControls($('plan'),p.turns,p.resume,showSpeed);
 }else readChoices=intelligence($('intelligence'),p.turns,p.controls,{onSpeedChange:showSpeed});
 $('planerror').textContent='';$('start').textContent=p.draftOnly?'Start 1 draft':'Start '+p.turns.length+(p.turns.length===1?' turn':' turns');$('start').disabled=false;
 clearInterval(expiryTimer);
 const until=subscriptionReview(p);
 const tick=()=>{
   const left=Math.max(0,Math.ceil((until-Date.now())/1000));
   $('valid-for').textContent=left?'Expires in '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):'Expired';
   if(!left){clearInterval(expiryTimer);$('start').disabled=true;$('planerror').textContent='This preview expired. Cancel and review the team again.'}
 };
 tick();expiryTimer=setInterval(tick,1000);
 $('preview').showModal();$('preview').scrollTop=0;$('plan').scrollTop=0;
}

async function submit(e){
 e.preventDefault();if(busy||room?.active||savingLocal)return;
 if(page!=='home'||!currentOwner(owner,state.projects)||owner.id!==project){
   projectHint('The project changed. Choose a project again before reviewing the request.');return;
 }
 notice('');const body={room:room?.id||null,projectId:project,...(assignment?{assignment}:{}),text:$('request').value.trim()};
 const v=version,tools=mode()==='tools',file=$('file').files[0];
 if(!body.text&&!(tools&&(file||$('tool').value==='status'))){$('request').focus();notice('Add a request first.');return}
 busy=true;composer();
 try{
  if(tools){
   if(file&&(file.size>256*1024||!/\.(txt|md|csv|json)$/i.test(file.name)))throw new Error('Choose a text, Markdown, CSV or JSON file up to 256 KB.');
   const attachment=file?{name:file.name,text:await file.text()}:null;
   if(v!==version)return;
   const ticket=drafts.keep(owner,$('request').value);
   const r=await api('room/tool',{...body,tool:$('tool').value,agentId:agent,attachment});
   submitted(ticket,v,r.id);
  }else{
   await write;
   if(!opts.dynamic&&rosterKeys().some(k=>manualAssignments()[k]==='local')&&(!opts.localEnabled||!opts.localModel))
     throw Object.assign(new Error(opts.localEnabled?'Choose an installed local model or turn on automatic selection.':'Local model access is off.'),{localPause:true});
   if(opts.internet==='offline'&&needsHosted())throw new Error('Offline blocks hosted AI. Choose a local team or Built-in tools.');
   if(saveError)throw new Error('The latest settings could not be saved. Check the switches and try again.');
   const p=await api('room/preview',{...body,settingsStamp,dynamicScope:opts.dynamicScope||'hosted',localModel:opts.localModel||'',mode:mode(),dynamic:opts.dynamic,assignments:manualAssignments(),history:!$('include').hidden&&$('history').checked});
   if(v===version)confirmPreview(p);
  }
 }catch(e){
   if(v!==version){
     if(tools)notice('Flux could not confirm the tool result. Check your conversations before trying again.');
     return;
   }
   if(/memory|model is unavailable/i.test(e.message))localMsg='';
   notice(e);
   returnToWork($('notice'),body.assignment,e);
 }finally{busy=false;composer()}
}
$('start').onclick=async()=>{
 if(!plan||$('start').disabled)return;
 if(page!=='home'||!currentOwner(owner,state.projects)||(plan.project??null)!==project){
   $('planerror').textContent='The project changed. Cancel and review the current project.';return;
 }
 const retryOrResume=plan.draftOnly||plan.retry||plan.resume;
 if(retryOrResume&&(room?.id!==plan.id||room.active||room.messages.at(-1)?.run!==retryOrResume.from)){
   $('planerror').textContent='The conversation changed. Cancel and review the latest messages.';return;
 }
 const online=plan.turns.some(t=>t.provider!=='local');
 if(online&&!$('usage-review').checked)return;
 const settings=plan.resume?readChoices():{choices:readChoices?.(),...(plan.draftOnly?{draftOnly:true}:{})};
 const v=version,ticket=retryOrResume?null:drafts.keep(owner,$('request').value);
 const token=plan.token,task=plan.assignment,continuing=!!retryOrResume;clearInterval(expiryTimer);plan=null;$('start').disabled=true;$('cancel').disabled=true;
 try{
  const r=await api('room/start',{token,confirm:true,...(online?{includedUsageOnly:true}:{}),...settings});
  $('preview').close();submitted(ticket,v,r.id,continuing);
 }catch(e){
   $('valid-for').textContent=e.status&&e.status<500?'Not started':'Check conversations before retrying';
   $('usage-review').checked=false;$('usage-review').disabled=true;
   $('planerror').textContent=e.message;
   returnToWork($('planerror'),task,e);
   $('planerror').scrollTop=0;
 }
 finally{$('cancel').disabled=false}
};
$('cancel').onclick=()=>$('preview').close();
$('preview').oncancel=e=>{if($('cancel').disabled)e.preventDefault()};
$('preview').onclose=()=>{
 const token=plan?.token;
 clearInterval(expiryTimer);plan=null;$('usage-review').checked=false;$('usage-review').onchange=null;$('plan').onchange=null;$('usage-title').onclick=null;
 if(token)api('room/cancel-preview',{token}).catch(()=>notice('Nothing started. Flux could not confirm cancellation. The preview expires in three minutes.'));
};
// Keep the acknowledgement by the Stop control for someone reading
// earlier messages. The normal summary stays in the conversation.
let stopTicket=null;
const stopCard=$('stop-result'),stopSummary=$('stop-summary'),stopText=$('stop-text');
function clearStop(){
 clearTimeout(stopTicket?.timer);
 stopTicket=null;
 $('stop').disabled=false;
 stopCard.hidden=true;
 stopText.textContent='';
}
function stopPending(ticket,problem=false){
 if(stopTicket!==ticket||ticket.id!==room?.id||ticket.run!==room.active)return;
 ticket.problem=problem;
 $('stop').disabled=!problem;
 const message=problem?'Stop not confirmed.\nTry Stop run again.':'Stopping…\nWaiting for confirmation.';
 if($('progress').textContent!==message)$('progress').textContent=message;
}
function stopUpdate(thread){
 const ticket=stopTicket;
 if(!ticket)return;
 if(thread?.id!==ticket.id||(thread.active&&thread.active!==ticket.run))return clearStop();
 if(thread.active)return stopPending(ticket,ticket.problem);
 if(thread.messages.at(-1)?.run!==ticket.run)return clearStop();
 clearTimeout(ticket.timer);
 const result=stoppedProgress(ticket,thread);
 const status=result?'Run stopped\n'+result.done+' of '+result.total+(result.total===1?' reply saved':' replies saved'):
   'Stop not confirmed.\nCheck the result.';
 stopSummary.disabled=$('run-outcome').hidden;
 stopCard.hidden=false;
 if(stopText.textContent!==status)stopText.textContent=status;
}
function summaryVisible(){
 if(stopCard.hidden||$('run-outcome').hidden)return;
 const heading=$('run-outcome').querySelector('strong');
 if(heading&&heading.getBoundingClientRect().bottom<=$('scroll').getBoundingClientRect().bottom)clearStop();
}
$('scroll').addEventListener('scroll',summaryVisible,{passive:true});
stopSummary.onclick=()=>{
 if(stopCard.hidden||!stopTicket||room?.id!==stopTicket.id||room.active||$('run-outcome').hidden)return;
 clearStop();
 const panel=$('run-outcome');
 panel.focus({preventScroll:true});
 panel.scrollIntoView({block:'start'});
};
$('stop').onclick=async()=>{
 if(!room?.active||$('stop').disabled)return;
 clearStop();
 const ticket=stopTicket={id:room.id,run:room.active};
 stopPending(ticket);
 // A stalled response is not proof of cancellation. Keep a retry local
 // to the same run. No timer sends another request.
 ticket.timer=setTimeout(()=>stopPending(ticket,true),5000);
 try{await api('room/stop',{id:ticket.id,run:ticket.run})}
 catch{stopPending(ticket,true)}
};
$('dark').onclick=()=>toggle('dark');$('dynamic').onclick=()=>toggle('dynamic');
$('lineup').onchange=e=>{
 const role=e.target.dataset.role;
 if(!role||localScope()||!Object.hasOwn(roles,role)||opts.dynamic)return;
 localChange({assignments:{...opts.assignments,[role]:e.target.value}});
};
$('mode').onchange=()=>{workflowChoice++;composer()};$('project').onchange=()=>selectProject($('project').value===''?null:Number($('project').value));
$('file').onchange=()=>{$('removeFile').hidden=!$('file').files.length};
$('removeFile').onclick=()=>{$('file').value='';$('removeFile').hidden=true};
$('newchat').onclick=()=>{
 const blank=draftOwner(state.projects,null);
 const unsent=owner?.key===blank.key?$('request').value:drafts.read(blank);
 if(unsent&&!confirm('Clear the unsent draft under No project and start a new conversation? Project drafts stay in this tab.'))return;
 if(owner?.key===blank.key)$('request').value='';
 drafts.clear(blank);
 go('home',{fresh:true,text:''});
};
$('menu').onclick=()=>$('menu').setAttribute('aria-expanded',String($('sidebar').classList.toggle('open')));
$('examples').innerHTML=samples.map(([label],i)=>'<button data-example="'+i+'">'+label+' ↗</button>').join('');
$('request').oninput=()=>{
 if(page==='home'&&owner?.key)drafts.keep(owner,$('request').value);
};
$('examples').onclick=e=>{
 const sample=samples[Number(e.target.dataset.example)];
 const field=$('request');
 if(!sample||page!=='home'||room||assignment||busy||field.readOnly||$('starters').hidden||
    $('preview').open||!currentOwner(owner,state.projects))return;
 const [name,text]=sample;
 if(field.value&&field.value!==text&&!confirm('Replace your unsent message with “'+name+'”? Cancel keeps your message.')){
   field.focus();return;
 }
 field.value=text;
 drafts.keep(owner,text);
 field.focus();
};
$('composer').onsubmit=submit;
$('request').onkeydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();$('composer').requestSubmit()}};
$('extra').onclick=e=>{
 const {pref,tool}=e.target.dataset;
 if(pref)toggle(pref);if(tool)go('home',{tool});
};
$('feed').onclick=async e=>{
 const {pin,save}=e.target.dataset;
 if(pin){
  e.target.disabled=true;
  try{await api('room/pin',{room:room.id,line:Number(pin)});go('brief')}catch(err){e.target.disabled=false;notice(err)}
 }
 if(save){
  const m=room.messages.find(m=>m.id===Number(save));
  download(m.meta.artifact?.name||'Flux '+m.role+'.txt',m.meta.artifact?.text||m.body);
 }
};
$('export').onclick=()=>download('Flux conversation.txt',room.messages.map(m=>[m.role,m.provider,m.model,m.state,new Date(m.created).toLocaleString()].filter(Boolean).join(' · ')+'\n'+m.body).join('\n\n'));
$('add').onclick=()=>{$('name').value='';$('createerror').textContent='';$('creation').showModal();$('name').focus()};
$('dismiss').onclick=()=>$('creation').close();
$('create').onsubmit=async e=>{
 e.preventDefault();const name=$('name').value.trim();if(!name)return;
 const btn=e.target.querySelector('.primary');btn.disabled=true;
 const v=version;
 try{
   const r=await api('projects',{name});
   await refresh();$('creation').close();
   if(v===version&&page==='home')selectProject(r.id);
 }
 catch(e){$('createerror').textContent=e.message}finally{btn.disabled=false}
};
window.addEventListener('hashchange',()=>route().catch(notice));
window.addEventListener('studio-ready',()=>{if(studio.includes(page))window.showStudio(page)});
window.addEventListener('studio-decisions',()=>refresh().catch(notice));
// New rounds from a second window show up in the sidebar without disturbing a draft.
let watchingIndex=false;
setInterval(async()=>{
 if(watchingIndex||!page||document.hidden||busy||room?.active)return;
 watchingIndex=true;
 try{
   const before=state.threads,changed=await api('room/index');
   if(before===state.threads&&JSON.stringify(before)!==JSON.stringify(changed)){
     state.threads=changed;nav();
     const opened=room?.id;
     if(opened&&!room.active&&changed.some(t=>t.id===opened&&t.updated>room.updated)){
       const updated=await api('room/thread/'+opened);
       if(opened===room?.id&&!room.active)render(updated);
     }
   }
 }catch{}finally{watchingIndex=false}
},3500);
window.addEventListener('focus',()=>{if(page&&!busy)refresh().catch(notice);if(room&&!room.active)void outcome(room)});
$('date').textContent=new Date().toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'});
try{opts.dark=localStorage.getItem('fluxTheme')==='dark'}catch{}
apply();
api('room').then(data=>{
 settingsStamp=data.settingsStamp;state=data;opts={dynamicScope:'hosted',...opts,...data.settings,assignments:{...defaults,...data.settings.assignments}};
 apply();
 return route().then(()=>{
   if(page==='home'&&!room&&!data.threads.length&&!data.projects.length&&!data.settings.assignments&&
      !data.settings.dynamic&&!data.settings.dark&&!data.settings.localEnabled&&!location.hash)openGuide({firstRun:true});
 });
}).catch(notice);
})();

