import {capacityLabel,currentMemory,localMemoryDetails} from './localMemory.js';
// Optional, local-first onboarding. The simulation never calls the workspace.
import {requestDownload,fileSize,progressLabel} from './download.js';
const escape = value => String(value ?? '').replace(/[<>&"']/g,
  c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const button = (action, label, primary = false) =>
  '<button type="button" data-guide-action="' + action + '" class="fg-button' + (primary?' fg-main':'') + '">' + label + '</button>';
const gb = n => n == null ? 'Unknown' : escape(n) + ' GB';
const scenarios = {
  projects: 'Projects and planning',
  coding: 'Code and development',
  writing: 'Writing and notes'
};
const purpose = {
  projects:'Break work into steps and put them in order.',
  coding:'Suggest a small code change, then check it with tests.',
  writing:'Edit a paragraph or summarize a note.'
};
const challenge = {projects:'Order three tasks',coding:'Check a double click',writing:'Fix a spelling error'};
const devices = {
  unified:'Your Mac shares memory between apps and graphics.',
  gpu:'Flux considers graphics memory. Other apps may already be using some of it.',
  cpu:'Flux used a processor estimate. Replies can take longer on this computer.',
  unknown:'Flux could not confirm how this computer handles AI.'
};
// A tiny in-memory rehearsal mirrors the Event sign-up task on the Work page.
// The check really compares timings. No files are read, updated or created.
function timingExample(delay) {
  const check = (gap, expected, label) => {
    const accepted = gap >= delay;
    const pass = accepted === expected;
    return '<li><b class="' + (pass ? 'fg-pass' : 'fg-fail') + '">' + (pass ? 'Pass' : 'Fail') + '</b> ' + label + '</li>';
  };
  return '<section class="fg-pick"><strong>Event sign-up</strong><p>registration.json · doubleClickMs <b>' + delay +
    '</b></p><ul>' + check(180,false,'Ignore a second click after 180 milliseconds') +
    check(2000,true,'Allow another sign-up after 2 seconds') + '</ul></section>';
}
const reasons = {
  unknown:'Flux could not estimate available memory. Check again when this computer is idle.',
  memory:'There is too little spare memory for a suggested model. Close other apps and check again.',
  storage:'A new model would leave less than 5 GB free on the main drive. Check again when more space is available.',
  'storage-unknown':'Flux could not verify free space on the main drive. Check available storage before downloading a model.'
};
const icons = {
  sample:'M3 5h7l2 2h9v13H3z M3 10h18 M10 13l4 2-4 2z',
  computer:'M4 4h16v12H4z M2 20h20 M12 16v4',
  team:'M5 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0 M2 20v-2a6 6 0 0 1 12 0v2 M15 3a3 3 0 0 1 0 6 M17 12q5 1 5 7v1'
};
function choice(action, title, detail, icon) {
  return '<button type="button" class="fg-choice" data-guide-action="' + action + '">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[icon] + '"/></svg>' +
    '<span><strong>' + title + '</strong><span>' + detail + '</span></span><span aria-hidden="true">→</span></button>';
}
function facts(system) {
  return '<details><summary>How does this fit my computer?</summary><dl class="fg-facts">' +
    [['Memory available',system.availableGB],['Room for AI',system.usableGB],['Storage free',system.driveGB]]
    .map(([title,n]) => '<div><dt>' + title + '</dt><dd>' + capacityLabel(n) + '</dd></div>').join('') + '</dl>' +
    (Object.hasOwn(system,'loaded')?'<p>'+currentMemory(system.loaded)+'</p>':'')+
    '<p>' + (devices[system.kind] || devices.unknown) + ' Flux estimates room for one model at a time. It leaves at least 1 GB for other apps and asks for at least 5 GB of spare storage. Here 1 GB means 1 billion bytes.</p>' +
    '<p>Flux uses the larger of the installed size and its built-in estimate. Exact versions, longer tasks and other open apps can change the result. A smaller model uses less memory and may reply sooner. Try a sample to measure it here.</p></details>';
}
function modelCard(pick, system, goal, action='') {
  const remaining = pick.spareGB;
  const warning = remaining < 1;
  return '<section class="fg-pick fg-model"><small>' +
    (pick.installed?'Installed · No download':'About '+gb(pick.sizeGB)+' to download') +
    '</small><strong>'+escape(pick.name)+'</strong><p>' +
    (pick.matched?purpose[goal]:'A loose match for this task. Try a sample before using it on real work.') + '</p>' +
    '<p>Estimated memory <b>' + capacityLabel(pick.needGB) + '</b> of ' + capacityLabel(system.usableGB) + ' available for AI.</p>' +
    '<meter aria-label="Estimated share of memory for AI" min="0" max="'+escape(system.usableGB)+'" value="'+escape(pick.needGB)+'"></meter>' +
    (warning?'<p class="fg-tight">Little room for larger tasks. Close other apps or choose a smaller model.</p>':'') +
    action+'</section>';
}
function installation(pick, report, internet) {
  const {platform} = report.system;
  if (!['approved','trusted'].includes(internet)) return '<p>Internet access is off. Keep using installed models or change access in Settings before downloading.</p>';
  if (!/^[a-z0-9][a-z0-9._-]*(?::[a-z0-9][a-z0-9._-]*)?$/i.test(pick.tag))
    return '<p>Flux cannot provide a download command for this model.</p>';
  const openTerminal = platform === 'win32' ? 'open Start and search for PowerShell' :
    platform === 'darwin' ? 'press Command + Space and search for Terminal' : 'open your terminal';
  const available=report.connected&&report.downloads?.some(x=>x.tag===pick.tag);
  const setup=report.connected?'<p class="fg-muted">Ollama runs AI on this computer. Downloads use the internet. Nothing installs automatically.</p>':
    '<p>Open Ollama, then choose <b>Check again</b>. If you need the app, <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">get Ollama from its website</a>.</p>';
  if(report.downloadBlocked)return '<p class="fg-muted">Check installed models again before trying another download.</p>';
  return (available?'':setup)+

    '<details><summary>Manual download steps</summary><ol>' +
    '<li>Check your installed models first. A manual download can update an existing model with the same name.</li>' +
    '<li>To download about <b>' + gb(pick.sizeGB) + '</b> from Ollama, ' + openTerminal +
    '. Open the app, paste this line and press Enter.<code>ollama pull ' + escape(pick.tag) + '</code>' +
    button('copy','Copy command') + '<span role="status" class="fg-copy"></span></li>' +
    '<li>Once the download finishes, leave Ollama open and choose <b>Check again</b>.</li></ol>' +
    '</details>';
}
const key = 'flux.guide.dismissed.v1';
export function installGuide({api, getSettings, saveSettings, notice, transfer=requestDownload}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'flux-guide';
  dialog.setAttribute('aria-labelledby','fg-title');
  document.body.append(dialog);
  let sample, stage, goal, report, result, error, busy, revision = 0, initial, opener;
  let modelIndex=0, testType='quick',review,activeDownload,installed,latestPart='';
  const remaining=()=>latestPart?' Last update for one part · '+latestPart+'. Flux can’t tell how much space Ollama kept.':'';
  const allowed=()=>['approved','trusted'].includes(getSettings()?.internet);
  const proposed=pick=>report?.downloads?.find(x=>x.tag===pick?.tag);
  const clearReview=()=>{review=null;if(report){report.downloads=[];report.downloadBlocked=true}};
  // A cancelled client request cannot tell us what the model manager kept.
  // Discard the original inventory and its tickets until a fresh scan succeeds.
  const recheckDownload=()=>{
    activeDownload=null;review=null;installed=null;report=null;stage='recheck-download';
  };
  const progress=e=>{
    const bar=dialog.querySelector('.fg-progress'),label=dialog.querySelector('.fg-progress-label');
    if(!bar||!label)return;
    if(e.phase==='part'){bar.max=e.total;bar.value=e.bytes}
    else bar.removeAttribute('value');
    if(e.phase==='part')latestPart=fileSize(e.bytes)+' of '+fileSize(e.total);
    const text=progressLabel(e);
    if(label.textContent!==text)label.textContent=text;
  };
  const options = () => [report.suggestions[goal], ...(report.alternatives?.[goal] || [])];
  const isLocal = p => !!(p.localEnabled && p.dynamic && p.dynamicScope === 'local');
  function close() {
    activeDownload?.abort();activeDownload=null;
    revision++;
    if (initial && !sample) try { localStorage.setItem(key,'1'); } catch {}
    dialog.close();
    if (opener?.isConnected) opener.focus();
  }
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  function render() {
    const prefs = sample ? {} : getSettings();
    const restricted = ['local','first'].includes(prefs.dynamicScope);
    const status = sample ? 'Sample only' : restricted ? (prefs.dynamicScope === 'first' ? 'Local first' : 'Local only') : 'Team setup';
    let title, body, actions = '';
    const practiceLink = '<p class="fg-muted"><a href="/team-practice.html" target="_blank" rel="noopener noreferrer">Practice with a sample team ↗</a> · Offline, simulated replies</p>';
    if (sample) {
      const done = stage === 'complete';
      title = done ? 'The sample is complete.' : 'One click, one sign-up.';
      body = '<p class="fg-sample">Sample only · No AI, account or internet required. This example stays in the browser.</p>' +
        (done ? '<p>A 600 millisecond pause blocks a rapid double click. The next deliberate sign-up still works.</p>' :
         '<p>A double click signs someone up twice. Check what happens when the form briefly ignores extra clicks.</p>') +
        timingExample(done ? 600 : 0) +
        (done ? '<p>Want to try the file yourself? Open Work and choose <b>Try a sample project</b> to create a private practice copy.</p>' :
         '<p class="fg-muted">Try changing the wait from 0 to 600 milliseconds. No file will change here.</p>');
      if (done) body += practiceLink;
      actions = button('back','Back to setup') +
        (done ? '<a href="#work" class="fg-main" data-guide-action="close">Open Work →</a>' : button('test','Test the fix',true));
    } else if(activeDownload){
      title='Getting '+escape(review.name)+'.';
      body='<div class="fg-transfer"><small>Ollama · '+escape(review.tag)+'</small>'+
        '<progress class="fg-progress" aria-label="Current download part"></progress>'+
        '<p class="fg-progress-label" role="status">Preparing the download…</p></div>'+
        '<p>Keep this window open. Ollama may download several parts. Afterward, Flux will check that the model is available.</p>'+
        '<p class="fg-muted">Flux checks the main drive during download and stops below 5 GB free. Stop or close to cancel. Ollama may keep partial files. Time limits are 10 minutes without progress or 4 hours total.</p>';
      actions=button('stop-download','Stop download');
    } else if (busy) {
      title = busy;
      body = '<p role="status">' + (busy === 'Waiting for one local reply…' ?
        'Only the sample prompt goes to Ollama. Closing this guide does not stop a request already sent.' :
        'You can close this window. A settings change already started may still finish.') + '</p>';
    } else if (stage === 'welcome') {
      title = 'How would you like to start?';
      body = choice('sample','Try a sample project','Test a small fix without AI, an account or internet access.','sample') +
        choice('scan','Set up on this computer','Turn on Local only and automatic selection. Check free space, installed models and what Ollama has loaded. No AI runs or subscription use.','computer') +
        choice('hosted','Use my subscriptions','Review what goes online to Codex and Claude.','team') +
        '<details><summary>More choices</summary>' +
        choice('first','Local first','Start privately. Switching to an online team requires a new preview and approval.','computer') +
        choice('mixed','Hybrid','Use local and online agents together. Online reviewers can see local replies.','team') +
        '</details>';
      body += practiceLink;
      actions = '<span class="fg-muted">Change anytime in Settings.</span>' + button('close','Keep my settings');
    } else if (['hosted','first','mixed'].includes(stage)) {
      const first = stage === 'first';
      const mixed = stage === 'mixed';
      const blocked = !first && prefs.internet === 'offline';
      title = first ? 'Start on this computer.' : mixed ? 'Combine local and online AI.' : 'Use Codex and Claude.';
      body = first ? '<p>Flux selects from models installed in Ollama. It stops if none are available. To go online you must change the team, preview it and approve.</p>' :
        '<p>' + (mixed ? 'Flux combines installed Ollama models and signed-in subscriptions. Online reviewers can see local replies. Solo stays local.' :
          'Flux will automatically select from your signed-in subscriptions.') + '</p>' +
        '<p>Online providers can receive your request, selected history, role instructions and earlier public replies. Subscription limits apply.</p>';
      body += '<p class="fg-muted">This saves your choice without checking accounts, scanning models or sending a request to AI.</p>';
      if (restricted && !first && !blocked) body += '<p class="fg-alert">This changes provider access to allow online AI. You must approve a new preview before sharing anything.</p>';
      if (blocked) body += '<p>Internet access is off. Change it in Settings before using subscriptions.</p>';
      actions = button('back','Back') + (blocked ? '' : button('use-scope',first?'Use Local first':mixed?'Use Hybrid':'Use subscriptions',true));
    } else if(stage==='review-download'){
      title='Download '+escape(review.name)+'?';
      body='<section class="fg-pick fg-order"><small>One model · '+escape(review.tag)+'</small>'+
        '<strong>About '+gb(review.sizeGB)+'</strong><p>'+capacityLabel(review.driveGB)+' free on your main drive. The final size and storage location can vary.</p></section>'+
        '<p>Local only keeps AI on this computer. This download uses the internet to get one model from the Ollama library.</p>'+
        '<p class="fg-muted">Flux sends the model name to Ollama. No project files, chats or prompts go with it. Local only stays on. Running a test is a separate choice.</p>'+
        '<p class="fg-muted"><a target="_blank" rel="noopener noreferrer" href="https://ollama.com/library/'+encodeURIComponent(review.tag)+'">View model details and license on Ollama</a></p>';
      actions=button('cancel-download','Cancel')+button('download','Download model',true);
    } else if(stage==='recheck-download'){
      title='Check what’s installed.';
      body='<p><b>Check again</b> refreshes the model list and available space. It won’t download anything or run AI.</p>';
      actions=button('back','Back to setup')+button('close','Done')+button('scan','Check again',true);
    } else if(stage==='installed-check'){
      title='Check your storage.';
      body='<section class="fg-pick fg-order"><small>Installed in Ollama</small><strong>'+escape(installed.model)+'</strong></section>'+
        '<p>No AI ran. Once you have enough free space, choose <b>Check again</b> to use this copy.</p>';
      actions=button('close','Done')+button('scan','Check again',true);
    } else if(stage==='downloaded'){
      title='Your model is installed.';
      body='<section class="fg-pick fg-order"><small>Found in Ollama</small><strong>'+escape(installed.model)+'</strong>'+
        '<p>'+fileSize(installed.bytes)+' on this computer</p></section>'+
        '<p>Flux checked that Ollama lists the same model twice and that it supports chat. No AI has run in this step.</p>'+
        (installed.fits?'<p>Check this computer again to try a short example. You will see the exact prompt before running it.</p>':
        '<p class="fg-alert">There is too little spare memory to try this model now. Close other apps, then check again.</p>');
      actions=button('close','Done')+button('scan','Check again',true);
    } else if (stage === 'complete') {
      title = 'Your model replied.';
      body = '<p class="fg-success"><b>' + escape(result.model) + '</b> returned “' + escape(result.answer || 'READY') + '” in ' +
        (result.elapsedMs/1000).toFixed(1) + ' seconds.</p>' +
        '<p>One local reply. Zero Codex or Claude requests for this test. No project files were sent.</p>' +
        localMemoryDetails(result.localMemory)+
        '<p class="fg-muted">This time includes model startup and memory checks. Flux waits up to 0.2 seconds for each reading. A full project can take longer and still needs review. Local only is on. Flux can choose among installed models for each task. A preferred model breaks ties.</p>';
      actions = button('close','Keep automatic selection') + (prefs.localModel === result.model ? '' : button('prefer','Prefer this model',true));
    } else {
      const choices=options();
      const pick = choices[modelIndex];
      const offer=!pick.reason&&!pick.installed&&report.connected&&allowed()&&proposed(pick);
      const paused=!pick.installed||!report.ticket;
      const issue={memory:'Not enough free memory.',unknown:'Flux could not check memory.',
        storage:'Not enough storage space.','storage-unknown':'Flux could not check storage.'};
      title = pick.reason ? issue[pick.reason]||'Check the available space.' : pick.installed ? 'Try an installed model.' :
        !report.connected ? 'Ollama is unavailable.' : !report.count ? 'No local chat model was found.' : 'Choose a model.';
      body = '<label class="fg-goal">What do you do most?<select data-guide-goal>' +
        Object.entries(scenarios).map(([id,name]) => '<option value="'+id+'"'+(id===goal?' selected':'')+'>'+name+'</option>').join('') +
        '</select></label>';
      if(paused){
        const why=pick.reason?reasons[pick.reason]:!report.connected?'Ollama runs local models. Check that the app is open.':'';
        body='<div class="fg-pause"><p>'+(why?escape(why)+' ':'')+
          'You can stop here. Checking this Mac does not download a model or run AI. Local only stays on.</p>'+
          button('close','Stop here',true)+'</div>'+body;
      }
      if (!pick.reason) {
        body += modelCard(pick,report.system,goal,offer?
          '<div class="fg-download-action">'+button('review-download','Review download')+
            '<span>AI runs here. Downloads need your approval to use the internet.</span></div>':'');
        if(choices.length>1) body+='<label class="fg-goal fg-options">Compare options<select data-guide-model>'+
          choices.map((m,i)=>'<option value="'+i+'"'+(i===modelIndex?' selected':'')+'>'+escape(m.name)+' · '+
            (m.installed?'Installed':gb(m.sizeGB)+' download')+'</option>').join('')+'</select></label>';
      }
      if (!report.connected && pick.reason) body += '<p>Flux could not reach Ollama.</p>';
      else if (report.count && !choices.some(m=>m.installed)) body += '<p>' +
        (report.unlisted===report.count ? 'Your installed models are outside the built-in size list.' : 'Flux could not confirm a fit for the installed models.') +
        ' Inspect them in Settings before downloading another one.</p>';
      else if (!report.count && pick.reason) body += '<p>No compatible local chat model was found.</p>';
      if (!pick.reason && !pick.installed) body += installation(pick, report, prefs.internet);
      body += facts(report.system);
      if (pick.installed && report.ticket) {
        if(report.examples?.[goal]) body+='<label class="fg-goal">Optional test<select data-guide-test>'+
          '<option value="quick">Check for a reply</option><option value="task"'+(testType==='task'?' selected':'')+'>'+challenge[goal]+'</option></select></label>';
        const prompt=report.examples?.[testType==='quick'?'quick':goal] || 'Reply with just the word READY.';
        body+='<div class="fg-prompt"><b>Only this sample goes to '+escape(pick.tag)+'</b><p>'+escape(prompt)+'</p></div>';
      }
      body += '<p class="fg-muted">Local only · No subscription requests. Flux can choose among installed models for each task.</p>';
      actions = (pick.reason || !pick.installed ? button('back','Back to setup') : '')+button('scan','Check again');
      if (pick.installed && report.ticket) actions += button('test','Run one test',true);
      else actions+=button('close','Done');
    }
    dialog.innerHTML = '<header><span>Flux<i>.</i></span><small>' + status +
      '</small><button type="button" aria-label="Close setup" data-guide-action="close">×</button></header>' +
      '<h2 id="fg-title" tabindex="-1">' + title + '</h2>' +
      body + (error ? '<p role="alert" tabindex="-1" class="fg-alert">' + escape(error) + '</p>' : '') +
      (actions ? '<footer>' + actions + '</footer>' : '');
  }
  function focus(target = '#fg-title') {
    if (target === '#fg-title') dialog.scrollTop = 0;
    dialog.querySelector(target)?.focus({preventScroll:true});
  }
  function reset(simulate) {
    sample = simulate;review=null;activeDownload=null;installed=null;
    stage = sample ? 'report' : 'welcome';
    goal = 'projects'; modelIndex=0; testType='quick'; report = null; result = null; error = ''; busy = '';
  }
  dialog.addEventListener('change', e => {
    if(sample || busy || stage!=='report')return;
    const {target}=e;
    if (target.matches('[data-guide-goal]') && Object.hasOwn(scenarios,target.value)) {
      goal=target.value; modelIndex=0; testType='quick';
      render(); focus('[data-guide-goal]');
    } else if(target.matches('[data-guide-model]') && options()[Number(target.value)]) {
      modelIndex=Number(target.value);
      render(); focus('[data-guide-model]');
    } else if(target.matches('[data-guide-test]') && ['quick','task'].includes(target.value)) {
      testType=target.value;
      render(); focus('[data-guide-test]');
    }
  });
  dialog.addEventListener('click', async e => {
    const action = e.target.closest('[data-guide-action]')?.dataset.guideAction;
    if (!action) return;
    if (action === 'close') return close();
    if(action==='stop-download'&&activeDownload){
      revision++;
      activeDownload.abort();busy='';recheckDownload();
      error='Flux stopped waiting. Ollama may have kept some files. The model may already be installed.'+remaining();
      render();focus('[role="alert"]');dialog.querySelector('[role="alert"]')?.scrollIntoView({block:'center'});return;
    }
    if (busy) return;
    if (action === 'copy' && stage === 'report' && !sample) {
      const feedback = dialog.querySelector('.fg-copy');
      if (!feedback) return;
      try {
        await navigator.clipboard.writeText(dialog.querySelector('code').textContent);
        feedback.textContent = 'Copied';
      } catch { feedback.textContent = 'Select and copy the line above.'; }
      return;
    }
    const id = ++revision;
    const reviewedTag=action==='download'?review?.tag:null;
    const begin = message => {busy = message; render(); focus();};
    error = '';
    try {
      if (action === 'back' || action === 'sample') reset(action === 'sample');
      else if (sample) {
        if (action === 'test') stage='complete';
      } else if (['hosted','first','mixed'].includes(action)) stage=action;
      else if (action === 'use-scope' || action === 'prefer') {
        const prefer = action === 'prefer';
        if (prefer && !isLocal(getSettings())) throw new Error('Settings changed. Reopen setup before choosing a preferred model.');
        if (!prefer && stage !== 'first' && getSettings().internet === 'offline') throw new Error('Internet access is off.');
        begin('Saving your choice…');
        await saveSettings(prefer ? {localModel:result.model} :
          {dynamic:true,dynamicScope:stage,...(stage === 'hosted' ? {} : {localEnabled:true})});
        if (id !== revision) return;
        close();
        notice?.('');
        return;
      } else if(action==='review-download'&&stage==='report'){
        const pick=options()[modelIndex],offer=proposed(pick)?.offer;
        if(!offer||!report.connected||pick.installed||!allowed()||!isLocal(getSettings()))throw new Error('Check your settings and this computer again.');
        begin('Checking space and memory…');
        const data=await api('room/guide/review-download',{consent:'review-one-model',offer,tag:pick.tag});
        if(id!==revision)return;
        if(!isLocal(getSettings())||!allowed()||!data?.ticket||data.tag!==pick.tag||data.sizeGB!==pick.sizeGB||data.name!==pick.name)
          throw new Error('The offered model changed. Check this computer again.');
        review=data;stage='review-download';
      } else if(action==='cancel-download'&&stage==='review-download'){
        review=null;stage='report';
      } else if(action==='download'&&stage==='review-download'){
        if(!review?.ticket||!allowed()||!isLocal(getSettings()))throw new Error('Check your settings and this computer again.');
        const controller=new AbortController();
        latestPart='';activeDownload=controller;begin('Downloading…');
        const data=await transfer(review,controller.signal,event=>{if(revision===id&&!controller.signal.aborted)progress(event)});
        if(id!==revision||controller.signal.aborted)return;
        installed=data;activeDownload=null;clearReview();stage='downloaded';
      } else if (action === 'scan') {
        begin('Checking this computer…');
        if (!isLocal(getSettings())) {
          if (stage !== 'welcome') throw new Error('Settings changed. Reopen setup before checking again.');
          await saveSettings({localEnabled:true,dynamic:true,dynamicScope:'local'});
        }
        if (id !== revision) return;
        if (!isLocal(getSettings())) throw new Error('Could not turn on Local only. Check your settings.');
        const data = await api('room/guide/scan', {consent:'check-this-computer'});
        if (id !== revision) return;
        if(data.downloadBlocked){
          recheckDownload();
          error='A download ran during this check. If it’s still running in another Flux window, wait for it to finish. Then choose Check again.';
        }else{
          report = data; modelIndex=0; stage='report';
        }
        if(installed){
          const selected=options().findIndex(m=>m.installed&&m.tag===installed.model);
          if(selected>=0)modelIndex=selected;
          else error='The new model is not currently a fit for this task. Review the alternatives below.';
          installed=null;
        }
      } else if (action === 'test') {
        const {tag,installed}=options()[modelIndex];
        if(!report.ticket||!installed||!isLocal(getSettings())) throw new Error('Check this computer again before testing.');
        const extra=testType==='task'?{example:goal}:{};
        begin('Waiting for one local reply…');
        const ticket = report.ticket;
        report.ticket = null;
        const data = await api('room/guide/test',{consent:'run-one-sample',ticket,model:tag,...extra});
        if (id !== revision) return;
        result = data; stage='complete';
      }
    } catch (err) {
      if (id !== revision) return;
      if(['download','review-download','cancel-download'].includes(action)){
        activeDownload?.abort();recheckDownload();
        error=action==='download'?'Flux could not confirm the download. Check your settings, installed models and free space before trying again.':
          'The choices changed or expired. Check this computer again before downloading.';
        if(action==='download'){
          if(reviewedTag&&['installed-low','installed-unknown'].includes(err?.downloadReason)){
            stage='installed-check';installed={model:reviewedTag};latestPart='';
            error=err.message;
          }
          if(err?.downloadReason==='stalled')error='No progress update for 10 minutes. The request stopped. Check your connection and installed models.';
          if(err?.downloadReason==='storage'||err?.downloadReason==='storage-unknown')
            error=err.message+' Ollama may have kept files. Check your storage and installed models before trying again.';
          error+=remaining();
        }
        if(action==='download'&&err?.downloadReason==='exists')
          error='Ollama may already have a model with this name. No replacement was requested.';
      }else error = err?.message || 'This step could not finish.';
    }
    if (id === revision) {
      busy = ''; render(); focus(error ? '[role="alert"]' : '#fg-title');
      if (error) dialog.querySelector('[role="alert"]')?.scrollIntoView({block:'center'});
    }
  });
  return function openGuide({firstRun=false, simulate=false}={}) {
    if (dialog.open) return;
    if (firstRun && !simulate) {
      try { if (localStorage.getItem(key)) return; } catch {}
      const prefs = getSettings();
      if (prefs.localEnabled || prefs.dynamic || prefs.dark || prefs.localModel) return;
    }
    initial = firstRun;
    revision++;
    opener = document.activeElement;
    reset(simulate); render();
    dialog.showModal(); focus();
  };
}
