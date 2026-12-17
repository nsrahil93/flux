// Use the checks supplied by the server. A number in a task title alone is
// not evidence that Flux will enforce it.
const numericFields=items=>Array.isArray(items)?items.filter(c=>typeof c?.field==='string'&&
 /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(c.field)&&Number.isSafeInteger(c.value)):[];
export function exactCheckText(items) {
 const rules=numericFields(items).map(c=>c.field+' must be exactly '+c.value+'.');
 return rules.length?rules.join(' ')+' Flux blocks saving if a value differs.':'';
}

// Threads can outlive the task, its permission and the checks on its file.
// Describe what was recorded without presenting it as a current instruction.
export function revisionCheckText(task){
 if(task?.savedReviewIssue)return 'Check Undo in the saved receipt first.';
 if(task?.needsRevision){
   if(task.receipt||task.status==='stale')return 'See Work for the current file and its history.';
   return 'Review only. Nothing will be saved.';
 }
 const checks=numericFields(task?.exactChecks).map(c=>c.field+' = '+c.value);
 return checks.length?'Recorded check for this revision · '+checks.join(', ')+'. See Work for the current result.':'';
}

// Distinguish a plain answer already in the conversation from a draft
// that still needs the reader's attention. Never apply this to history.
export function chatAnswerReady(task){
 return !!(task?.answeredQuestion&&task.needsRevision&&task.room&&task.status==='draft'&&
   !task.receipt&&!task.proposal&&!task.savedReviewIssue&&!task.localDraftIssue);
}
export function previewIssueTitle(task){
 if(chatAnswerReady(task))return 'Answered';
 if(task?.answeredQuestion)return 'Review only';
 if(task?.savedReviewIssue)return task.filePermissionIssue?'Check the saved file':'Check the saved number';
 switch(task?.localDraftIssue){
  case 'unbound':return 'Check this older draft';
  case 'expired':return 'Preview expired';
  case 'changed':return 'Review changed';
  case 'missing':return 'Preview unavailable';
  default:return '';
 }
}

export function originLabel(origin,sampleProject=false){
 if(origin==='created'&&sampleProject)return 'Sample project · Created in Flux';
 return origin==='sample'?'Sample file':origin==='import'?'Your file · Private copy':
   origin==='created'?'Your file · Created in Flux':'Private file · Origin unknown';
}
// Use receipt facts, never the current editor or a chat message, for past saves.
// A receipt describes the write at the time it happened. Do not substitute
// the current editor, a later team selection or a model's claims about itself.
export function changeText(r){
 const ch=r?.change;
 if(!ch||typeof ch!=='object')return '';
 if(ch.kind==='created')return Number.isSafeInteger(r.size)&&r.size>=0?'Created · '+r.size+' bytes':'Created a file';
 if(ch.kind==='same')return 'The file contents stayed the same';
 if(ch.kind==='updated'&&ch.time&&typeof ch.time.field==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,50}(?:Ms|_ms|Milliseconds)$/.test(ch.time.field)&&
   [ch.time.before,ch.time.after].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=86400000)){
   const label=ch.time.field==='doubleClickMs'?'Double-click delay':ch.time.field;
   return label+' · '+ch.time.before+' → '+ch.time.after+' ms';
 }
 return Number.isSafeInteger(ch.line)&&ch.line>0?'First change on line '+ch.line:'';
}
// Round 79 r7: a saved file that no longer parses, or that Flux cannot
// confirm, is not a permission problem. Only what is certain is called not
// valid; YAML that Flux cannot check and a record it cannot verify are
// "not confirmed".
const savedFileLabel=kind=>['json-invalid','yaml-broken'].includes(kind)?'Saved file not valid':'Saved file not confirmed';
export function teamText(r){
 const t=r?.team,c=r?.comparison,manual=r?.savedBy==='you';
 if(!t||!r.after||t.after!==r.after)return '';
 if(t.filePermissionIssue)return (t.savedStructure?savedFileLabel(t.savedStructure):'Permission unconfirmed')+' · This save does not guide team selection.';
 if(t.numberUnverified)return 'Calculation unverified · This result does not guide team selection.';
 if(t.unconfirmed)return 'Earlier author unverified · This result does not guide team selection.';
 const name=a=>a?.provider==='codex'?'Codex':a?.provider==='claude'?'Claude':
   a?.provider==='local'?(typeof a.model==='string'&&a.model||'Local model'):'';
 if(t.earlier){
   const author=name(t.earlier);
   if(!manual||!author||t.earlier.role!=='Builder'||!needsReview(c))return '';
   return author+' supplied the earlier draft · No verified comparison · '+
     (t.matchesEarlier===true?'You saved that draft':'You saved your own version');
 }
 const last=name(t.final);
 if(!last||typeof t.matchesFinal!=='boolean')return '';
 const prepared=t.matchesFinal?(t.final.role==='Auditor'?last+' proposed the final file':last+' drafted it'):
   manual?'You changed '+last+'’s draft':'A different version was saved';
 const saved=manual&&t.matchesFinal?'You approved it':null;
 let review='No separate review';
 if(r.manualDifference||needsReview(c))review=needsReview(c)?'No verified comparison':'Your choice differed from the review';
 else if(c?.matches){
  const scope=c.whole?'file':'number',peer=name(t.compared);
  if(!t.matchesFinal&&manual)review=peer?'Your '+scope+' matches '+peer+'’s proposal':'Your '+scope+' matches the earlier proposal';
  else if(c.self)review='Self-check only';
  else if(peer)review=c.role==='Builder'?peer+' proposed the same file':peer+' proposed the same '+scope;
  else review='Comparison matched · reviewer unknown';
 }
 if(c?.identityNote){
   const who=c.identityNote==='same'?'Self-check only · Two names for one model':'Second reviewer unverified';
   review=who+(r.manualDifference||needsReview(c)?' · '+review:'');
 }
 return [prepared,review,saved].filter(Boolean).join(' · ');
}
export function undoQuestion(record){
 const what=record.origin==='sample'?'the sample file ':record.origin==='import'?'the private copy of ':'the file ';
 const action=record.before?'Restore the previous version of '+what+record.path+' in Flux?':
   'Remove '+what+record.path+' from Flux?';
 return action+(record.origin==='import'?' Your original file stays untouched.':'')+' Flux stops if the private file changed.';
}
export function comparisonText(c,receipt){
 if(!c)return '';
 if(c.identityNote){
   const same=c.identityNote==='same';
   const scope=c.whole?'file contents':'number';
   const note=c.identityNote==='missing'?'Flux could not find the original team for this task.':
     same?'Both passes used the same local version.':'Flux cannot confirm two different local versions.';
   const text=c.matches?'The '+scope+' matched.':needsReview(c)?'The comparison was incomplete.':'The proposals differed.';
   if(receipt?.manualDifference)return note+' '+comparisonText({...c,identityNote:null},receipt);
   return note+' '+text;
 }
 if(!receipt)return c.label;
 if(receipt.manualDifference){
   if(c.extra)return 'You saved more fields than the reviewer checked.';
   if(c.whole)return c.available?'You saved a file that differs from the '+(c.role==='Builder'?'builder’s draft.':'reviewer’s file.'):
     'You saved this version without a verified file comparison.';
   if(c.expected===null)return 'You saved this version without a verified number from the reviewer.';
   return 'The reviewer recommended '+c.expected+' for '+c.field+'. '+(c.actual===null?'You saved a different version.':'You saved '+c.actual+'.');
 }
 return c.label;
}
// Two replies can agree on the same wrong value. Use the checks for
// this draft only. Earlier saved receipts retain their own evidence.
function failedRequirement(task){
 return !!task?.checks?.some(check=>check?.ok===false);
}
export function reviewTitle(c,receipt,task){
 if(!receipt&&!task?.receipt&&task?.needsRevision)return 'Review only';
 if(!receipt&&failedRequirement(task)&&c.matches)return 'This draft needs a fix';
 if(c.filePermissionIssue)return 'Check the saved file';
 if(c.numberUnverified)return 'Saved number needs review';
 if(c.identityNote==='unknown'||c.identityNote==='missing')return 'Second reviewer unverified';
 const personal=receipt?.savedBy==='you'||receipt?.manualDifference;
 if(c.matches){
   if(personal)return c.edited?'You corrected and saved this file':'You approved this file';
   return c.self?'Self-check matched':'Review matched';
 }
 if(personal)return needsReview(c)?'Saved by you · Unverified review':'Saved by you · Review differed';
 if(needsReview(c))return 'Review needed';
 if(c.whole)return c.self?'One model produced two versions':'Which version do you want?';
 return c.self?'The model gave two numbers':'Check this number';
}
export function needsReview(c){
 return !!c&&!c.matches&&(c.whole?!c.available:c.expected===null);
}
// A role describes a plan. It is not evidence that the result was checked.
export function reviewRationale(review,task){
 if(task?.needsRevision&&!task.receipt){
   return task.answeredQuestion?'The team answered in chat.': 'The team can answer in chat. Revise the task to request a file change.';
 }
 return review?.reason||'';
}
export function reviewLabel(review,comparison,completed=false,task){
 if(!completed&&!task?.receipt&&task?.needsRevision)return 'Review only';
 if(!completed&&!task?.receipt&&failedRequirement(task)&&comparison?.matches)return 'Request check failed';
 if(!review)return '';
 if(review.filePermissionIssue)return review.savedStructure?savedFileLabel(review.savedStructure):'Permission unconfirmed';
 if(review.numberUnverified)return 'Calculation unverified';
 if(review.changed)return 'Review changed';
 if(review.personalOnly)return 'Personal review only';
 if(review.kind==='unverified')return 'Second reviewer unverified';
 if(review.kind==='self'&&review.reviewerUnverified)return 'Second reviewer unverified · One model checks its work';
 if(review.kind==='none')return 'No separate review';
 if(review.priorBuilder||needsReview(comparison))return 'No verified comparison';
 if(review.kind==='self')return 'One model · Self-check';
 if(comparison?.edited)return comparison.matches?'Your edit matches the review':'Personal draft';
 if(comparison)return comparison.matches?'Two matching proposals':'Two proposals to check';
 return completed?'Comparison unavailable':'Reviewer assigned';
}
export function versionLabels(c){
 const earlier=c.role==='Builder'?'Builder':'Reviewer';
 return [earlier,c.edited?'Your draft':earlier==='Builder'?'Reviewer':'Builder'];
}
// Expose invisible differences. Model text is never HTML or a link.
const visible=s=>s.replace(/[\r\t\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu,
 c=>c==='\r'?'␍':c==='\t'?'⇥':'[U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')+']');
export function differenceView(d,c,esc,choose=null){
 if(!d||!c)return '';
 const piece=p=>{
   if(p.missing)return '<i>End of file</i>';
   if(!(p.before+p.change+p.after))return '<i>Empty line</i>';
   const change=p.change?visible(p.change):'∅';
   return esc(visible(p.before))+'<mark>'+esc(change.replace(/^ +$|^ +| +$/g,s=>'·'.repeat(s.length)))+'</mark>'+esc(visible(p.after));
 };
 const labels=versionLabels(c);
 return `<section class="wb-difference" aria-label="First difference">
   <small>First difference · Line ${d.line}</small>
   <div class="wb-versions">${[d.left,d.right].map((p,i)=>`<div><b>${labels[i]}</b><pre>${piece(p)}</pre>${choose?choose(i,labels[i]):''}</div>`).join('')}</div>
   ${[d.left,d.right].some(p=>p.change===''&&(p.before||p.after))?'<small>∅ means no text at this position.</small>':''}
 </section>`;
}

// Unchecked text belongs to this tab. It never enters a task, approval,
// file, model request or browser storage on its own. The server increments
// attempt for each new proposal, including a change in a different tab.
export function editScope(project,t,fileHash){
 return JSON.stringify([project,t.key,t.version,t.path,fileHash,t.attempt,t.run,t.proposal,t.status]);
}
export function tabEdits(onChange){
 const edits=new Map();
 return {
   get:key=>edits.get(key),
   has:(project,key)=>Array.from(edits.values()).some(v=>v.project===project&&v.task===key),
   others:(project,key,current)=>Array.from(edits.values()).filter(v=>
     v.project===project&&v.task===key&&v.scope!==current),
   set(key,entry){
     const active=edits.size>0;
     if(entry)edits.set(key,{...entry,scope:key});
     else edits.delete(key);
     if(active!==(edits.size>0))onChange(edits.size>0);
   }
 };
}

// The editor always displays a private copy. Each approval belongs to one preview.
export function createWorkbench({api,esc,go,notice,getSettings}) {
 let remembered=0,selected='',serial=0;
 const warn=event=>{event.preventDefault();event.returnValue=true;};
 const edits=tabEdits(active=>{
   if(active)window.addEventListener('beforeunload',warn);
   else window.removeEventListener('beforeunload',warn);
 });
 const button=(action,label,main=false)=>`<button type="button" data-action="${action}" class="btn${main?' primary':''}">${label}</button>`;
 const checks=items=>`<ul class="wb-tests">${items.map(c=>`<li class="${c.ok?'pass':'fail'}"><b>${c.ok?'✓ Passed':'× Failed'}</b><span>${esc(c.label)}</span></li>`).join('')}</ul>`;
 const unavailable={
   newer:'A newer change comes first. Review the latest receipt for this file.',
   'different-copy':'Flux sees a different file at this path. The text matches, but the file may have been copied or replaced. Review it before editing.',
   'saved-again':'The text matches, but this file changed after Flux saved it. Review the current copy before making another change.',
   changed:'This file has changed. Undo would replace newer work.',
   missing:'This file is no longer here.',
   unverified:'Flux cannot verify the earlier version. Undo is unavailable.'
 };
 const undoControl=r=>{
   if(r.action==='undo'||r.undone)return '';
   if(r.undoState==='available'){
     const action=r.before?(r.origin==='sample'?'Restore the previous sample in Flux.':'Restore the previous version of this private file.'):
       r.origin==='sample'?'Remove this sample from Flux.':r.origin==='created'?'Remove the file created in Flux.':'Remove this private copy from Flux.';
     const note=r.origin==='import'?' Your original file stays untouched.':'';
     return '<div class="wb-undo">'+button('undo','Undo this change').replace('data-action','data-id="'+esc(r.id)+'" data-action')+
       '<small>'+action+note+'</small></div>';
   }
   return '<div class="wb-undo"><button type="button" class="btn" disabled>Undo unavailable</button><small>'+esc(unavailable[r.undoState]||unavailable.unverified)+'</small></div>';
 };
 const status={checked:'Private copy saved',blocked:'Needs a fix',running:'In progress',draft:'Review draft',open:'Open',stale:'File changed',stopped:'Stopped',failed:'Incomplete'};
 function remember(project,key){remembered=project;selected=key}
 async function show(target,projects,settings={}){
  const turn=++serial;
  const project=Number(settings.projectId??remembered);
  const p=projects.find(x=>x.id===project)||projects[0];
  const id=p?.id;
  const endpoint=(kind,body={})=>api('room/work/'+kind,{project:id,...body});
  const data=id?await endpoint('view'):{tasks:[],files:[],receipts:[]};
  if(turn!==serial||location.hash!=='#work')return;
  const t=settings.newTask?null:data.tasks.find(a=>a.key===(settings.key??selected))||data.tasks[0];
  remember(id,t?.key);
  const file=t?await endpoint('file',{path:t.path}):null;
  if(turn!==serial||location.hash!=='#work')return;
  document.getElementById('team-status').textContent=t?.baseline?'Sample · Private copy':'Private files';
  const stale=t?.status==='stale';
  const revising=t&&(settings.edit||stale);
  const exact=t?.needsRevision||t?.savedReviewIssue?'':exactCheckText(t?.exactChecks);
  const suggestion=t?.comparison?.field==='doubleClickMs'?t.comparison.expected:null;
 const sampleDelay=numericFields(t?.exactChecks).find(c=>c.field==='doubleClickMs')?.value??
   (Number.isSafeInteger(suggestion)&&suggestion>180&&suggestion<=2000?suggestion:600);
  const form=!t||revising;
  const locked=!!t?.savedReviewIssue||['running','checked'].includes(t?.status);
  const pairs={key:t?.key,version:t?.version};
  let attempt=t?.attempt;
  let scope=t?editScope(id,t,file.hash):null;
  const otherEdits=t?edits.others(id,t.key,scope):[];
  const hasEarlier=!!(t?.review?.priorBuilder&&['draft','blocked'].includes(t.status));
  const recorded=t?.receipt&&data.receipts.find(r=>r.id===t.receipt);
  const limited=(t?.savedReviewIssue||t?.status==='checked')&&recorded?.undoState!=='available';
  const actionLabel=r=>r.action==='import'&&r.origin==='sample'?'Sample added':
    ({undo:'Undid change',apply:'Saved copy',import:'Copied in'})[r.action];
  const reviewCard=(c,receipt=null,subject=t)=>{
    const readOnly=!receipt&&!subject?.receipt&&subject?.needsRevision;
    const failed=!receipt&&failedRequirement(subject)&&c?.matches;
    if(!c)return '';
    const choosing=!receipt&&!readOnly&&c.whole&&c.available&&!c.matches;
    const self=!readOnly&&!failed&&c.self&&c.matches&&!c.edited;
    const message=readOnly?'This is a suggestion. Nothing will be saved.':
      failed?'The replies agree, but the draft failed a required check. Nothing was saved.':
      choosing?'Choose a version for the editor or write your own. Nothing saved yet.':comparisonText(c,receipt);
    return `<div class="wb-compare ${c.matches&&!failed&&!readOnly?'is-match':''}${choosing?' wb-decide':''}" role="status">
      <b>${esc(reviewTitle(c,receipt,subject))}</b><span>${esc(message)}</span>
      ${self?'<small>A self-check cannot improve the model’s ranking.</small>':''}</div>`;
  };
  const comparePanel=(difference,c)=>{
   if(!difference||!c||c.matches)return '';
   const choose=(i,label)=>{
     const action=i?'load-proposal':'load-earlier';
     const text=label==='Your draft'?'Use my draft':'Use '+label.toLowerCase()+'’s version';
     return `<button type="button" class="btn" data-action="${action}" data-picker="${i}" aria-label="${text}" aria-pressed="false">${text}</button>`;
   };
   return differenceView(difference,c,esc,choose)+`<div class="wb-row wb-options">
     <button type="button" data-action="compare" class="btn" aria-expanded="false" aria-controls="wb-both">Compare full files</button>
   </div><div id="wb-both" hidden></div>`;
  };
  const choosing=!!t?.difference&&t?.status==='draft';
  const answerReady=chatAnswerReady(t);
  const reviewInfo=t?.review?`<p class="wb-hint"><span data-review-label>${esc(answerReady?'File unchanged':reviewLabel(t.review,recorded?.comparison||t.comparison,t.status==='checked',t))}</span> · ${esc(answerReady?'Choose Revise task to request an edit.':reviewRationale(t.review,t))}</p>`:'';
  const team=locked?'':`<div class="wb-row">${button('team','Choose a team →')}<small>Review the file and recipients before sending.</small></div>`;
 const actions=data.receipts.map(r=>`<details><summary>${actionLabel(r)} · ${esc(r.path)} · ${originLabel(r.origin,data.sampleProject)}${r.undone?' · Undone':''}</summary>
   <small>${new Date(r.created).toLocaleString()} · ${r.after?esc(r.after.slice(0,12)):'File removed'}</small>
   ${r.change?'<p class="wb-change">'+esc(changeText(r))+'</p>':''}
   ${r.team?'<p class="wb-team-credit">'+esc(teamText(r))+'</p>':''}
   ${reviewCard(r.comparison,r)}${checks(r.checks)}${undoControl(r)}</details>`).join('');
  // Show a goal-sized title, keeping the complete task available verbatim.
  const fullGoal=t?.title||'';
  const longGoal=Array.from(fullGoal).length>160;
  const opening=fullGoal.split(/(?<=[?!\.])\s+|\n/)[0];
  const shortGoal=longGoal?(opening.length>=18&&opening.length<=144?
    opening:Array.from(fullGoal).slice(0,116).join('').trimEnd()+'…'):fullGoal;
  const html=`<section id="workbench">
    <header class="wb-head"><div><small>PROJECT FILES &nbsp; / &nbsp; PRIVATE COPY</small><h2>Work<span>.</span></h2></div>
    ${id?`<select aria-label="Choose a project" id="wb-project">${projects.map(x=>`<option value="${x.id}" ${id===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>`:''}</header>
    <div class="wb-row">${button('create','＋ New project',!id)}${button('sample','Try a sample project',!id)}
    ${id?button('new','＋ New task'):''}</div>
    <form id="wb-create" ${id?'hidden':''}><label>Project name<input name="name" required maxlength="100" placeholder="e.g. Launch notes"></label><button class="btn primary">Create project</button></form>
    ${!id?`<h3>Make a change you can check.</h3><p>Work on a private copy of one text or code file. Check the result and undo it here. Your original stays where it is.</p><p><b>Sample project</b> · Fix an event form that saves two entries for a double-click. No AI or account needed.</p>`:`
    ${data.tasks.length?`<div class="wb-list">${data.tasks.map(item=>`<button type="button" data-key="${esc(item.key)}" data-action="select" aria-pressed="${t?.key===item.key}"><span>${esc(item.title)}</span><small>${esc(item.owner)} · ${previewIssueTitle(item)||status[item.status]||'Open'}<span data-draft-flag>${edits.has(id,item.key)?' · Unsaved':''}</span></small></button>`).join('')}</div>`:''}
    ${otherEdits.map((item,i)=>`<details class="wb-older">
      <summary>Unsaved text from an earlier draft · ${esc(item.path)} · Revision ${item.version}</summary>
      <p>The task or file changed. Copy any text you want to keep. This version will stay separate until you close the tab.</p>
      <pre tabindex="0" aria-label="Earlier unsaved draft"></pre>
      <button type="button" class="btn" data-action="forget-edit" data-index="${i}">Discard this earlier text</button>
    </details>`).join('')}
    ${form?`<h3>${t?'Revise this task':'What should change?'}</h3>
    ${stale?`<div class="wb-case" role="status"><b>File changed</b>
      <p>${t.receipt||t.after?'The private file changed after the earlier save. ':''}${file.hash?'Review the current file, then choose Save revision to use it.':'The private file is missing. Check the filename or choose a file, then select Save revision.'}</p>
      ${file.hash?`<details><summary>Current private file · ${esc(t.path)}</summary><pre>${esc(file.content)}</pre></details>`:''}</div>`:''}
    <p class="wb-hint">${t?'Saving a revision invalidates earlier previews and stops old replies from changing this task.':'Type a new filename, choose a private file or copy in a text file. Your original stays untouched.'}</p>
    <form id="wb-task">
    <label>Goal<textarea required name="title" rows="2" maxlength="1200" placeholder="Update the help page to mention our Saturday hours.">${esc(t?.title)}</textarea></label>
    <div class="wb-grid"><label>Private filename<input name="path" list="wb-files" value="${esc(t?.path||settings.path||'')}" placeholder="help.md" maxlength="160" required></label>
    <datalist id="wb-files">${data.files.map(f=>`<option value="${esc(f.path)}"></option>`).join('')}</datalist>
    <label>Owner<input name="owner" value="${esc(t?.owner||'Builder')}" required maxlength="80"></label></div>
    <label>Optional · Copy in a file up to 256 KB<input type="file" id="wb-upload"></label>
    <div class="wb-grid"><label>Must include<input name="contains" value="${esc(t?.contains)}" placeholder="Saturday" maxlength="1024"></label>
    <label>Must avoid<input name="excludes" value="${esc(t?.excludes)}" placeholder="Closed on weekends" maxlength="1024"></label></div>
    <small>Give Flux at least one exact phrase to check. Uppercase and lowercase count.</small>
    <label class="wb-tick"><input type="checkbox" name="sensitive" ${t?.reviewRequired?'checked':''}> Always ask me before saving this change</label>
    <label ${getSettings().autonomy==='custom'?'':'hidden'}>In Custom mode<select name="custom"><option value="ask">Always ask me</option><option value="builder" ${t?.custom==='builder'?'selected':''}>Builder can save a private copy after file checks</option></select></label>
    <div class="wb-row"><button class="btn primary">${t?'Save revision':'Save task'}</button>${t&&t.status!=='stale'?button('back','Cancel'):''}</div></form>`:`
    <div class="wb-label">${esc(t.path)} · Revision ${t.version} · ${esc(t.owner)}</div>
    <h3>${esc(shortGoal)}</h3>
    ${longGoal?`<details class="wb-full-task"><summary>Full task instructions</summary><p>${esc(t.title)}</p></details>`:''}
    ${t.calculation?`<p class="wb-hint" data-calculation>${esc(t.calculation)}</p>`:''}
    ${exact?`<p class="wb-hint">${esc(exact)}</p>`:''}
    <div class="wb-row"><b>${previewIssueTitle(t)||(hasEarlier&&!t.proposal?'Review needed':status[t.status])}</b>${button('edit','Revise task')}${t.room?`<a href="#thread/${esc(t.room)}">View team chat →</a>`:''}${t.status==='running'?button('back','Refresh'):''}</div>
    ${choosing?'':reviewInfo}
    ${limited?`<p class="wb-hint" role="status">${esc(unavailable[recorded?.undoState]||unavailable.unverified)}</p>`:''}
    <div id="wb-judgment">${reviewCard(recorded?.comparison||t.comparison,recorded)}</div>
    <div id="wb-agreement">${comparePanel(t.difference,t.comparison)}</div>
    ${t.note&&!t.note.startsWith(t.comparison?.label||'\0')?`<p role="status">${esc(t.savedReviewIssue&&limited?'The saved file needs another review. Choose Revise task to check it again.':recorded?.origin==='sample'&&t.status==='checked'?'Sample file saved in Flux.':t.note)}</p>`:''}
    ${hasEarlier?`<div class="wb-row">${button('open-builder','Open earlier draft')}<small>Editor only. Check before saving.</small></div>`:''}
    ${t.baseline?`<div class="wb-case"><b>Sample · Current registration settings</b>${checks(t.baseline)}
    ${locked||t.needsRevision?'':`<small>Try a ${sampleDelay} millisecond pause. You can change the number yourself and see both tests run.</small>${button('fix','Try '+sampleDelay+' ms')}`}</div>`:''}
    ${!choosing&&!t.needsRevision&&!t.savedReviewIssue&&t.status!=='checked'&&t.comparison&&!t.comparison.matches?`<p class="wb-hint" data-comparison-hint>Nothing saved. Check the draft below before you decide.</p>`:''}
    ${choosing?`<details class="wb-context"><summary>How Flux checked these drafts</summary>
      ${reviewInfo}<p class="wb-hint">A difference alone does not affect either model’s ranking. A failed requirement still counts.</p>
      <div data-initial-checks><small>Checks on the last draft</small>${checks(t.checks)}</div></details>`:
      t.status!=='checked'&&t.checks.length?`<div data-initial-checks><small class="wb-before">Checks on the previous draft</small>${checks(t.checks)}</div>`:''}
    ${t.status==='checked'?`<div class="wb-case"><b>File checks passed</b>${checks(t.checks)}<small>Only the checks listed here ran. Flux did not run the project or test it end to end.</small></div>`:''}
    ${choosing?'':team}
    <label>${locked?'Private file':choosing?'Your draft':'Draft · Edit here or ask your team'}<textarea id="wb-text" rows="7" spellcheck="false" ${locked?'readonly':''}>${esc(t.savedReviewIssue||t.status==='checked'?file.content:(t.draft??file.content))}</textarea></label>
    <div id="wb-choice" role="status"></div>
    <div id="wb-dirty" class="wb-hint" hidden>
      <span role="status">Unsaved in this tab. Check changes to keep this draft in Flux.</span>
      ${button('discard-edit','Discard edit')}
    </div>
    <small>${t.contains?'Include “'+esc(t.contains)+'”. ':''}${t.excludes?'Avoid “'+esc(t.excludes)+'”. ':''}${t.reviewRequired?' Your approval is required.':''}</small>
    <div class="wb-row">${locked?'':button('check','Check changes',true)}${file.hash?button('download','Download saved file'):''}</div>
    <div id="wb-preview" aria-live="polite"></div>
    ${choosing?`<details class="wb-context"><summary>Ask the team again</summary>${team}</details>`:''}`}
    ${actions?`<section class="wb-log"><h4>Receipts</h4>${actions}</section>`:''}`}</section>`;
  target.innerHTML=html;
  const root=target.querySelector('#workbench'),get=sel=>root.querySelector(sel);
  root.querySelectorAll('.wb-older pre').forEach((el,i)=>{el.textContent=otherEdits[i].text;});
  const refresh=values=>show(target,projects,{projectId:id,...values});
  let preview=null,pending=false;
  async function act(job){
   if(pending||turn!==serial)return;
   pending=true;notice('');
   root.inert=true;
   try{await job()}catch(e){notice(e)}finally{pending=false;root.inert=false}
  }
  const editor=get('#wb-text');
  const initial=t?.draft??file?.content??'';
  // A textarea normalizes CRLF on display. Preserve untouched bytes when
  // checking either proposal, including trailing breaks and initial LF.
  let loaded=initial,previousText=null,offer=t?.proposal,proposed=t?.draft;
  const standardized=s=>s.replace(/\r\n?/g,'\n');
  if(editor)editor.value=t.savedReviewIssue||t.status==='checked'?file.content:initial;
  const contents=()=>loaded!==null&&standardized(loaded)===editor.value?loaded:editor.value;
  const reset=()=>{
    if(preview&&get('#wb-judgment'))
      get('#wb-judgment').innerHTML=reviewCard(preview.comparison);
    preview=null;get('#wb-preview').replaceChildren();
  };
  const cue=()=>get('#wb-choice');
  const markTask=()=>{
   const flag=get('.wb-list [aria-pressed="true"] [data-draft-flag]');
   if(flag&&t)flag.textContent=edits.has(id,t.key)?' · Unsaved':'';
  };
  let alternative=null;
  const selection=()=>{
    for(const el of root.querySelectorAll('[data-picker]')){
      const checked=contents()===(el.dataset.picker==='0'?alternative:proposed);
      el.disabled=checked;
      el.setAttribute('aria-pressed',String(checked));
      el.textContent=checked?'✓ In editor':el.getAttribute('aria-label');
    }
  };
  const trackEdit=()=>{
    if(!editor||locked)return;
    const text=contents(),dirty=text!==(proposed??initial);
    edits.set(scope,dirty?{project:id,task:t.key,path:t.path,version:t.version,text,previousText,
      earlier:alternative===text}:null);
    get('#wb-dirty').hidden=!dirty;
    root.classList.toggle('wb-dirty',dirty);
    markTask();selection();
  };
  const setDraft=(raw,message)=>{
    reset();loaded=raw;editor.value=raw;
    cue().textContent=message;
    if(previousText!==null)cue().insertAdjacentHTML('beforeend',button('restore-editor','Undo selection'));
    trackEdit();
    editor.scrollIntoView({block:'center'});
  };
  if(editor)editor.oninput=()=>{
    reset();loaded=null;
    if(cue())cue().textContent='';
    previousText=null;
    trackEdit();
  };
  const kept=edits.get(scope);
  if(editor&&!locked&&kept){
    loaded=kept.text;editor.value=loaded;previousText=kept.previousText;
    if(kept.earlier&&t.difference)alternative=loaded;
    cue().textContent='Your unsaved text is back.';
    if(previousText!==null)cue().insertAdjacentHTML('beforeend',button('restore-editor','Undo selection'));
    trackEdit();
  }
  selection();
  const openBuilder=async()=>{
    if(!editor||!hasEarlier||locked)return;
    const before=contents();
    const draft=await endpoint('earlier',{...pairs,run:t.run,expectedAttempt:attempt});
    if(turn!==serial||location.hash!=='#work')return;
    if(draft.run!==t.run||draft.attempt!==attempt||before!==contents())throw Error('The task changed. Open the latest draft.');
    if(before===draft.content){if(previousText===null)cue().textContent='This draft is already in the editor.';return}
    if(edits.get(scope)&&!confirm('Replace your unsaved edits in the editor? You can undo this selection before checking.'))return;
    previousText=before;
    setDraft(draft.content,draft.author+'’s earlier draft is in the editor. Nothing saved. Check changes when ready.');
  };
  const freshPair=async()=>{
    const values=await endpoint('compare',{...pairs,proposal:offer});
    if(turn!==serial||location.hash!=='#work'||values.draft!==proposed||values.proposal!==offer)
      throw Error('The comparison changed. Open the latest task and try again.');
    alternative=values.earlier;selection();
    return values;
  };
  if(id)get('#wb-project').onchange=e=>act(()=>refresh({projectId:+e.target.value}));
  get('#wb-create').onsubmit=e=>{
   e.preventDefault();const name=e.target.elements.name.value.trim();
   if(name)act(async()=>{const r=await api('projects',{name});go('work',{projectId:r.id,newTask:true})})
  };
  if(get('#wb-task')){
   const task=get('#wb-task'),upload=get('#wb-upload');
   upload.onchange=()=>{if(upload.files[0])task.elements.path.value=upload.files[0].name};
   task.onsubmit=e=>{
    e.preventDefault();
    act(async()=>{
     const values=Object.fromEntries(new FormData(task)),input=upload.files[0];
     const path=values.path.trim();
     if(!values.contains.trim()&&!values.excludes.trim())throw new Error('Choose at least one phrase to include or avoid.');
     let sourceHash=data.files.find(f=>f.path===path)?.hash??null;
     if(input){
      if(input.size>262144)throw new Error('Choose a text file up to 256 KB.');
      const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await input.arrayBuffer());
      const receipt=await endpoint('import',{path,content});sourceHash=receipt.after;upload.value='';
      data.files.push({path,hash:sourceHash});
     }
     const row=await endpoint('task',{...pairs,...values,sourceHash,expectedAttempt:attempt,reviewRequired:!!values.sensitive});
     await refresh({key:row.key})
    })
   };
  }
  root.onclick=e=>{
   const el=e.target.closest('button[data-action]');if(!el)return;
   if(el.dataset.action==='check'&&t?.localDraftIssue==='changed'&&!pending&&turn===serial){
     notice(t.note);
     get('[data-action="edit"]').focus();return;
   }
   if(el.dataset.action==='edit-recovered'&&editor&&!pending&&turn===serial){
     reset();editor.focus();editor.scrollIntoView({block:'center'});return;
   }
   act(async()=>{
    switch(el.dataset.action){
     case 'forget-edit':{
       const other=otherEdits[Number(el.dataset.index)];
       if(other&&edits.get(other.scope)===other&&confirm('Discard this earlier text from the tab? The current draft stays unchanged.')){
         edits.set(other.scope,null);el.closest('details').remove();markTask();
       }
       break;
     }
     case 'discard-edit':{
       if(!edits.get(scope)||!confirm('Discard just this unsaved edit and return to the last draft?'))break;
       previousText=null;setDraft(proposed??initial,'The last draft is back. Nothing saved.');
       break;
     }
     case 'sample': {const r=await endpoint('sample');go('work',{projectId:r.project,key:r.key});break}
     case 'create':get('#wb-create').hidden=false;break;
     case 'new':await refresh({newTask:true});break;
     case 'edit':await refresh({edit:true});break;
     case 'select':await refresh({key:el.dataset.key});break;
     case 'back':await refresh({key:t.key});break;
     case 'open-builder':await openBuilder();break;
     case 'compare':{
       const panel=get('#wb-both');
       if(!panel.hidden){
         panel.replaceChildren();panel.hidden=true;el.setAttribute('aria-expanded','false');el.textContent='Compare full files';break;
       }
       const files=await freshPair(),labels=versionLabels(files);
       panel.innerHTML='<div class="wb-versions wb-full">'+[files.earlier,files.draft].map((value,i)=>
         `<div><b>${labels[i]}</b><pre tabindex="0" aria-label="${labels[i]} file"><span>${esc(visible(value))}</span></pre></div>`).join('')+'</div>';
       panel.hidden=false;el.setAttribute('aria-expanded','true');el.textContent='Close comparison';
       panel.scrollIntoView({block:'nearest'});break;
     }
     case 'load-earlier':
     case 'load-proposal':{
       const prior=contents();
       const files=await freshPair(),which=el.dataset.action==='load-earlier'?0:1;
       const value=which?files.draft:files.earlier;
       if(prior===value)break;
       if(prior!==files.draft&&prior!==files.earlier&&!confirm('Replace your unsaved edits in the editor? You can undo this selection before you check the file.'))break;
       previousText=prior;
       const label=versionLabels(files)[which];
       setDraft(value,(label==='Your draft'?label:label+'’s version')+' in the editor. Nothing saved. Check changes when ready.');
       break;
     }
     case 'restore-editor':{
       if(previousText===null)break;
       const previous=previousText;previousText=null;
       setDraft(previous,'Your previous draft is back in the editor. Nothing saved.');break;
     }
     case 'team':
      if(edits.get(scope)&&!confirm('Keep your edit in this tab and use the saved file and last checked draft for the team? Your unsaved text stays out of the request.'))break;
      go('home',{projectId:id,text:t.title,assignment:{...pairs,path:t.path,expectedAttempt:attempt}});break;
     case 'fix':{
       if(edits.get(scope)&&!confirm('Replace your unsaved edits with the sample? You can undo the selection.'))break;
       previousText=contents();setDraft(JSON.stringify({doubleClickMs:sampleDelay},null,2),'Sample in the editor. Nothing saved.');break;
     }
     case 'check':{
      reset();
      const pendingEdit=edits.get(scope);
      preview=await endpoint('preview',{...pairs,content:contents(),expectedAttempt:attempt});
      if(pendingEdit&&edits.get(scope)===pendingEdit&&pendingEdit.text===preview.content)edits.set(scope,null);
      if(turn!==serial||location.hash!=='#work')break;
      previousText=null;cue().textContent='';
      offer=preview.id;proposed=preview.content;attempt=preview.attempt;
      scope=editScope(id,{...t,proposal:offer,attempt,status:preview.ok?'draft':'blocked'},file.hash);
      trackEdit();
      alternative=null;
      get('#wb-agreement').innerHTML=comparePanel(preview.difference,preview.comparison);
      selection();
      if(get('[data-initial-checks]'))get('[data-initial-checks]').hidden=true;
      get('#wb-judgment').replaceChildren();
      const oldHint=get('[data-comparison-hint]');
      if(oldHint)oldHint.hidden=true;
      const label=get('[data-review-label]');
      if(label)label.textContent=reviewLabel(t.review,preview.comparison,false,{...t,checks:preview.checks});
      const out=get('#wb-preview');
      const differs=preview.comparison&&!preview.comparison.matches;
      const missing=needsReview(preview.comparison);
      const save=t.needsRevision?'':differs?`<label class="wb-tick"><input id="wb-own" type="checkbox"> I reviewed ${missing?'this draft myself':'this difference'} and want to save my version.</label><button class="btn" type="button" data-action="save-own" disabled>Save my version</button>`:button('apply','Approve & save private copy',true);
      out.innerHTML=`<h4>${t.needsRevision?'Review only':preview.ok?(missing?'Check before saving':differs?'Choose what to save':'Ready to review'):'This draft needs a fix'}</h4>${t.needsRevision?'<p role="status">Nothing will be saved. These checks describe the proposed changes only.</p>':reviewCard(preview.comparison,null,{...t,checks:preview.checks})}${checks(preview.checks)}<pre>${esc(preview.diff)}</pre>${preview.ok||t.needsRevision?save:'<p>No file changed. Edit the draft and check again.</p>'}`;
      const own=out.querySelector('#wb-own');
      if(own)own.onchange=()=>{out.querySelector('[data-action="save-own"]').disabled=!own.checked};
      out.scrollIntoView({block:'nearest'});break;
     }
     case 'save-own':
     case 'apply':if(!t.needsRevision&&preview?.ok&&preview.content===contents()){
       const own=el.dataset.action==='save-own';
       if(own&&!get('#wb-own')?.checked)break;
       try{
         await endpoint('apply',{...pairs,id:preview.id,confirm:true,...(own?{acceptDifference:true}:{})});
       }catch(error){
         if(error.status!==409)throw error;
         // Discard the stale approval for every kind of draft. Keep the
         // editor and unsaved text available while the user reads the error.
         preview=null;
         const label=get('[data-review-label]');
         if(label)label.textContent='Review changed';
         const message=error.message?.replace(/^The review changed\. /,'')
           .replace('Choose Revise task and save a new revision.','Open the latest task, then choose Revise task.');
         get('#wb-preview').innerHTML='<div class="wb-case" role="alert"><b>This review is out of date.</b>'+
           '<p>'+esc(message||'Nothing was saved. Open the latest task to see what changed.')+'</p>'+
           button('back','Open latest task',true)+'</div>';
         const latest=get('#wb-preview [data-action=back]');
         latest.parentElement.scrollIntoView({block:'center'});
         requestAnimationFrame(()=>{
           if(latest.isConnected&&document.activeElement===document.body)latest.focus({preventScroll:true});
         });
         break;
       }
       await refresh({key:t.key});target.scrollIntoView({block:'start'})}break;
     case 'undo':{
      const record=data.receipts.find(r=>r.id===el.dataset.id);
      if(record?.undoState!=='available')break;
      if(confirm(undoQuestion(record))){
        await endpoint('undo',{id:record.id,confirm:true});await refresh()
      }
      break;
     }
     case 'download':{
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([file.content],{type:'text/plain'}));
      a.download=t.path.split('/').pop();a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2500);break;
     }
    }
   });
  };
  // Opening a reviewed local suggestion must never submit a new proposal,
  // overwrite a tab edit, or reuse the approval for a different revision.
  if(settings.localDraft&&!t?.needsRevision){
    const wanted=settings.localDraft;
    const same=id===settings.projectId&&t&&settings.key===t.key&&t.run===wanted.run&&
      t.version===wanted.version&&attempt===wanted.attempt&&t.proposal===wanted.id;
    if(!same||!t.localDraft||!editor||locked||file.hash!==t.base)
      notice(t?.localDraftIssue?t.note:'The draft changed. Review the latest task in Work.');
    else if(kept||contents()!==t.draft)
      notice('Your unsaved edit is still here. Check changes before you decide.');
    else{
      // Reuse the same private preview validated by the server. Any input
      // clears it and a successful save must still pass a fresh readback.
      preview={ok:true,content:t.draft,id:t.proposal,comparison:t.comparison};
      const review=get('#wb-preview');
      const pair=[file.content,t.draft].map((text,i)=>
        '<div><b>'+(i?'Proposed':'Current')+'</b><pre tabindex="0"><span>'+esc(visible(text))+'</span></pre></div>').join('');
      review.innerHTML='<section class="wb-local-review" aria-labelledby="wb-local-title">'+
        '<small>'+esc(t.path)+' · Revision '+t.version+'</small>'+
        '<h4 id="wb-local-title" tabindex="-1">Review the change</h4>'+
        '<p>'+(t.baseline&&t.comparison.field==='doubleClickMs'?
          'Wait <b>'+t.comparison.actual+' milliseconds</b> before accepting a second sign-up. ':
          'The team agreed on <b>'+esc(t.comparison.field)+' = '+t.comparison.actual+'</b>. ')+
        (t.review.localRecord.layoutChanged?'The file layout also changed. ':'')+'Nothing saved yet.</p>'+
        '<div class="wb-versions">'+pair+'</div>'+
        '<details><summary>'+t.checks.length+' checks passed before saving</summary>'+checks(t.checks)+'</details>'+
        '<div class="wb-row">'+button('apply','Approve & save private copy',true)+
        button('edit-recovered','Edit draft')+'</div><small>Only the file in Flux will change. You can undo this save.</small>'+
        (Number.isSafeInteger(t.localDraftExpires)?'<small data-preview-expiry>Review by '+
          esc(new Date(t.localDraftExpires).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}))+
          '. This draft stays here if you close Flux.</small>':'')+'</section>';
      get('#wb-local-title').focus({preventScroll:true});
      review.scrollIntoView({block:'center'});
    }
  }
  if(settings.openBuilder){
    if(hasEarlier&&settings.key===t.key&&settings.openBuilder.run===t.run&&
       settings.openBuilder.version===t.version&&settings.openBuilder.attempt===attempt)await act(openBuilder);
    else notice('The earlier draft changed. Review the latest task in Work.');
  }
 }
 return {show,remember};
}
