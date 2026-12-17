// A preview and a run must produce the same lineup from the same inputs.
// No model calls, performance assumptions, or user-provided role instructions.
import {assessRequest,performance,byEvidence,describeReview,learningFromHistory} from './reviewPolicy.js';

const providers = {codex:'Codex',claude:'Claude',local:'Local model'};
export const manualDefaults = {orchestrator:'codex',builder:'claude',auditor:'codex',specialist:'claude'};
const other = provider => provider==='codex'?'claude':'codex';
const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };

// Match the requested deliverable before incidental subject words. For example,
// a launch plan for an app is planning, while a script to parse CSV is coding.
const skills = [
  {
    name:'quality assurance', provider:'codex',
    lead:/\b(?:qa|test plan|test cases?|unit tests?|regression tests?|integration tests?|quality assurance|reproduce (?:a |the )?bug|audit (?:this |the )?(?:code|tests?|implementation))\b/,
    topic:/\b(?:test suite|regression|edge cases?|coverage|acceptance criteria|verify behavior)\b/,
    build:'Define test cases with expected outcomes and distinguish proposed checks from observed results.',
    check:'Look for missing edge cases, ambiguous pass criteria and unverified results.'
  },
  {
    name:'writing', provider:'claude',
    lead:/\b(?:rewrite(?! (?:this |the |a )?(?:function|class|query|script|code|method)\b)|proofread|copy[- ]?edit|translate|rephrase|(?:draft|write|edit|prepare|compose) (?:a |the |an |my |this |another )?(?:short |brief |client |follow.up |welcome )?(?:email|letter|memo|article|post|blog|reply|report|message|newsletter|essay|speech|video script|pitch|invitation|note|release notes))\b/,
    // Match "copy" as the requested text, never as a blanket topic.
    intent:/\b(?:draft|write|rewrite|edit|prepare|compose|create|update|revise|improve|polish|tighten|shorten|refresh|replace) (?:the |our |this |my )?(?:code of conduct|(?:short |new |marketing |product |website |web |landing page |home ?page |help |page |signup |button |email |sales |ad |hero ){0,2}copy(?![- ](?:of|file|folder|button|function|method|command|to|operation|handler)\b))\b/,
    topic:/\b(?:writing|email|copywriting|proofreading|newsletter|memo|blog|essay|editorial|tone|grammar|prose|speech|caption|story)\b/,
    build:'Draft for the intended reader in the requested voice and preserve the supplied facts.',
    check:'Review the wording as the intended reader and flag unclear or unsupported statements.'
  },
  {
    name:'project planning', provider:'claude',
    lead:/\b(?:(?:launch|project|study|event|marketing|delivery|rollout|workshop|migration|travel|release) plan|roadmap|itinerary|milestones|project timeline|break down (?:this |the )?project)\b|^plan\b/,
    topic:/\b(?:plan|planning|organize|schedule|checklist|deadline|dependencies|priorities|goals|project|timeline|launch)\b/,
    build:'Break the goal into realistic milestones with dependencies, owners when supplied, and a clear first action.',
    check:'Check sequencing and identify missing inputs, bottlenecks and unassigned decisions.'
  },
  {
    name:'coding', provider:'codex',
    lead:/\b(?:debug|implement|refactor|troubleshoot|rewrite (?:this |the |a )?(?:function|class|query|script|code|method)|fix (?:a |this |the )?(?:bug|error|crash)|(?:python|shell|bash|node|typescript|javascript) script|sql query|(?:write|build|create) (?:an? |the )?(?:script|function|app|website|api|program|code))\b/,
    intent:/\bcopy (?:of )?(?:the |this |a |all )?(?:(?:config|html|source|json|css|text) )?(?:files?|folders?|directories|directory|button|to clipboard|[\w./-]+\.(?:json|ya?ml|toml|[cm]?js|jsx|tsx?|py|html?|css|sql))\b/,
    topic:/\b(?:coding|code|python|javascript|typescript|react|frontend|backend|html|css|compiler|software|function|api|database|sql|stack trace|bug|crash|cli|swift|rust|app|json|yaml|toml)\b/,
    build:'Propose a concrete implementation with a minimal example and a way to test the expected behavior.',
    check:'Check interfaces, failure paths, regressions and how to verify the change without assuming execution.'
  },
  {
    name:'research', provider:'claude',
    lead:/\b(?:research|compare|investigate|evaluate|fact.check|literature review|pros and cons|trade.offs|versus)\b/,
    topic:/\b(?:sources?|citations?|evidence|alternatives|findings|market analysis|benchmarks?|comparison|options)\b/,
    build:'Compare the available evidence using consistent criteria. Separate sourced findings from unknowns.',
    check:'Challenge the assumptions, check source support and identify the most important missing evidence.'
  },
  {
    name:'data analysis', provider:'codex',
    lead:/\b(?:calculate|compute|aggregate|reconcile|pivot table|spreadsheet formula|calculate totals|analy[sz]e (?:this |the )?(?:data|csv|spreadsheet|numbers))\b/,
    topic:/\b(?:dataset|spreadsheet|csv|excel|numbers|totals|percentages?|metrics?|analytics|charts?|statistics|budget)\b/,
    build:'Show the inputs, calculation method and results, noting missing values and units.',
    check:'Cross-check units, assumptions, arithmetic and any outliers independently.'
  },
  {
    name:'design', provider:'claude',
    lead:/\b(?:design|redesign|wireframe|layout|brand identity|user experience|usability)\b/,
    topic:/\b(?:visual|logo|creative|colors?|art direction|ux|ui|typography|accessibility)\b/,
    build:'Describe a concrete design and its main interactions for the intended audience.',
    check:'Evaluate the user journey, readability, accessibility and possible points of confusion.'
  }
];
const general = {
  name:'general work', provider:manualDefaults.builder,
  build:'Produce the requested deliverable using the supplied context, with assumptions called out.',
  check:'Check for overlooked requirements, weak evidence and practical obstacles.'
};
function fileSkill(path) {
  if(/\.(?:test|spec)\.(?:[cm]?js|jsx|tsx?|py)$/i.test(path))return 'quality assurance';
  if(/\.(?:txt|md|markdown)$/i.test(path))return 'writing';
  if(/\.csv$/i.test(path))return 'data analysis';
  if(/\.(?:json|ya?ml|xml|toml|[cm]?js|jsx|tsx?|py|html?|css|sql)$/i.test(path))return 'coding';
}
function summaryIntent(prompt) {
  // "Summarise" can request grouped counts or an editorial synopsis.
  // Keep its position so "write a script to summarise" still matches code first.
  const summary=/\bsummari[sz]e\b[^.!?;]{0,240}/.exec(prompt);
  if(!summary)return;
  const clause=summary[0];
  const prose=/\b(?:plain (?:english|language)|paragraphs?|sentences?|prose|email|memo|newsletter|article|narrative|bullet points?)\b/.test(clause);
  const groups=/\b(?:(?:by|per|for each) (?:hour|day|date|week|month|quarter|year|category|product|region|country|team|channel|customer|status|source|user)|grouped by|totals?|averages?|percentages?|counts?)\b/.test(clause);
  return {at:summary.index,kind:groups&&!prose?'data analysis':'writing'};
}
function matchSkills(text,target) {
  // A request for a newsletter stored in JSON is still writing. When the
  // requested deliverable is ambiguous, prefer the actual saved file type
  // over incidental words like "draft" in a handoff or "code" in a wrapper.
  const prompt=(target?.title??text).slice(0,4096).toLowerCase().replace(/\s+/g,' ').trim();
  const summary=summaryIntent(prompt);
  const ranked=skills.map(skill=>{
    const positions=[prompt.search(skill.lead)];
    if(skill.intent)positions.push(prompt.search(skill.intent));
    if(skill.name===summary?.kind)positions.push(summary.at);
    const hits=positions.filter(index=>index>=0);
    const lead=hits.length?Math.min(...hits):-1;
    return {skill,lead,topic:prompt.search(skill.topic)};
  })
    .filter(hit=>hit.lead>=0 || hit.topic>=0)
    .sort((a,b)=> (a.lead<0)-(b.lead<0) || ((a.lead>=0?a.lead:a.topic)-(b.lead>=0?b.lead:b.topic)));
  if(target){
    const primary=ranked[0];
    let kind;
    if(!primary||primary.lead<0){
      const copy=/\b(?:welcome message|wording|microcopy|copywriting|prose|grammar|newsletter|headline|spelling|essay|paragraph|caption|email copy|button text)\b/.test(prompt);
      kind=copy?'writing':fileSkill(target.path);
    }
    if(kind){
      const alternate=ranked.find(hit=>hit.lead>=0&&hit.skill.name!==kind);
      return [skills.find(skill=>skill.name===kind),alternate?.skill];
    }
    // A weak topic alone is not a separate task. Do not assign a second
    // reviewer to creative writing solely because the request said "draft".
    return [primary?.skill||general, ranked.find(hit=>hit!==primary&&hit.lead>=0)?.skill];
  }
  // "Draft" can be an action or just the object someone handed off.
  if(!ranked.length&&/\bdraft\b/.test(prompt))return [skills.find(skill=>skill.name==='writing')];
  return [ranked[0]?.skill||general, ranked[1]?.skill];
}

// Only name-based hints. Never infer benchmark scores, hardware fit or price.
// The runtime supplies installed, verified chat models and rechecks each turn.
const hints={
  coding:/cod(?:e|ing)|devstral|starcoder|programmer|sql/i,
  'quality assurance':/test|audit|critic|review|verifier|reason|(?:^|[/:._-])r1\b/i,
  writing:/writ|story|creative|prose|author|editor|fiction|literary/i,
  'project planning':/plan|organizer|strategy|reason|(?:^|[/:._-])r1\b/i,
  research:/research|search|scholar|academic|retriev|reason|(?:^|[/:._-])r1\b/i,
  'data analysis':/math|data|analy|statistic|numerical|sql|calculator/i,
  design:/design|vision|visual|llava|(?:^|[/:._-])vl\b/i
};
function localChoices(skill,models,preferred) {
  function score(model) {
    if(hints[skill.name]?.test(model)) return 3;
    if((skill.name==='quality assurance'||skill.name==='data analysis')&&hints.coding.test(model))return 2;
    if(/instruct|chat|general|assistant/i.test(model))return 1;
    // Avoid unrelated specializations when a general model is available.
    return Object.values(hints).some(h=>h.test(model))?-1:0;
  }
  return [...new Set(models)].sort((a,b)=>score(b)-score(a) ||
    Number(b===preferred)-Number(a===preferred) || (a<b?-1:a>b?1:0));
}

// Names are not identities. Keep the first ranked name for each verified
// local version. An unknown version can lead, but a second name is not
// enough to count it as a separate reviewer. Do not reroute the lead.
function localTeam(ranked,versions,nameOf=v=>v){
  const result=[],seen=new Set();
  for (const candidate of ranked) {
    const version=versions.get(nameOf(candidate));
    if (typeof version!=='string'||!/^[a-f0-9]{64}$/.test(version)) {
      if (!result.length) return [candidate];
      continue;
    }
    if(seen.has(version))continue;
    result.push(candidate);
    seen.add(version);
  }
  return result;
}
function reviewLimit(models,primary,versions) {
  if(models.length===1)return 'One installed model fills every role.';
  const digest=versions.get(primary);
  return digest && models.every(model=>versions.get(model)===digest)
    ? 'These names point to the same local model. Flux will use one name for a self-check.'
    : 'Flux could not confirm a second local version. The same model will check its own work.';
}

// Round 79 r6: every step records why its model or provider was chosen and
// which alternatives were ruled out, in plain words. The record sits beside
// the turns. It is never sent to a model and never changes a choice.
const matched=skill=>skill===general?'No specific task pattern matched.':'The request matched '+skill.name+'.';
const namesOnly='Installed model names are hints only. No measured results were used.';
const drafts=role=>role==='Orchestrator'||role==='Builder';
const entry=(t,why,excluded)=>({stage:t.stage,role:t.role,provider:t.provider,...(t.model?{model:t.model}:{}),why,excluded});
function explainLocal(t,{skill,second,order,ranked,primary,versions,preferred,scope}){
  const valid=name=>/^[a-f0-9]{64}$/.test(versions.get(name)||'');
  const sameFile=(a,b)=>valid(a)&&valid(b)&&versions.get(a)===versions.get(b);
  const chosen=t.model,lead=chosen===primary;
  const count=order.length+(order.length===1?' installed model':' installed models');
  const why=lead&&drafts(t.role)?
    matched(skill)+' '+chosen+' ranked first of '+count+' by name'+(chosen===preferred?' and is your preferred model':'')+'. '+namesOnly:
    !lead?chosen+' is a different verified local version from the builder, so it reviews.'+
      (t.role==='Specialist'?' It ranked first for '+(second||skill).name+' among the remaining versions.':''):
    order.length===1?'Only one installed model is available, so it also fills this role as a self-check.':
    'No other verified local version is available, so the builder model also fills this role as a self-check.';
  const excluded=order.filter(name=>name!==chosen).map(name=>({name,reason:
    sameFile(name,chosen)?'Another name for the chosen model file.':
    !ranked.includes(name)?(valid(name)?'Another name for '+(ranked.find(r=>sameFile(r,name))||'a listed model')+'.':
      'Its version could not be confirmed, so it cannot count as a separate model.'):
    !drafts(t.role)&&name===primary?'It drafts this work, so it does not review it.':
    drafts(t.role)?'Ranked lower by installed model name for '+skill.name+'.':'Ranked lower by installed model name for this review.'}));
  if(scope==='local'||scope==='first')for(const id of ['codex','claude'])excluded.push({name:providers[id],
    reason:scope==='local'?'Local only keeps every step on this computer.':'Local first keeps this run on this computer.'});
  return entry(t,why,excluded);
}
function explainHosted(t,{skill,lead,connected,solo,mixed}){
  const id=t.provider,rival=other(id);
  const why=mixed?'A mixed team uses a connected hosted reviewer. '+providers[id]+' was the first one available.':
    id===lead&&(drafts(t.role)||solo)&&(t.role!=='Orchestrator'||solo)?matched(skill)+' '+providers[id]+
      (solo?(connected.size===1?' is the only connected provider.':' takes the single turn.'):
       id===skill.provider?' is the default builder for '+skill.name+'.':' builds because '+providers[skill.provider]+' is not connected.'):
    providers[id]+' is the other connected provider, so the builder and the reviewer differ.';
  const excluded=[{name:providers[rival],reason:!connected.has(rival)?'Not connected.':
    mixed||solo?'Not needed for this team.':rival===lead?'It builds this work, so it does not review it.':'It reviews this work.'}];
  if(!mixed)excluded.push({name:'Local models',reason:'This team uses hosted providers.'});
  return entry(t,why,excluded);
}

// The same selected model still performs both passes and earns no
// independent credit. Explain when another installed name was unverified.
function describeLocalFallback(review,turns,names,versions){
  if(review.kind!=='self'||!Array.isArray(names)||names.length<2||!(versions instanceof Map))return review;
  const pair=turns.filter(t=>['Builder','Auditor'].includes(t.role));
  if(!pair.length||!pair.every(t=>t.provider==='local')||
    new Set(pair.map(t=>t.model)).size!==1)return review;
  if(names.every(name=>/^[a-f0-9]{64}$/.test(versions.get(name)||'')))return review;
  return {...review,reviewerUnverified:true,label:'Second reviewer unverified'};
}

// Fixed formats preserve their exact requested lineup. Their review labels
// still describe any risk and whether the reviewer is the original model.
export function reviewTeam(turns,text,{evidence=[],connections={},...options}={}) {
  const [skill]=matchSkills(text,options.target);
  // Pair and Parallel finish with an Auditor. For assigned files use the
  // history of the role whose actual output will be checked in finishRun.
  const author=options.target?turns.at(-1):turns.find(t=>t.role==='Builder')||turns[0];
  const model=author.model||connections[author.provider]?.model;
  const review=describeReview(assessRequest(text,skill.name,options),turns,
    performance(evidence,skill.name,author.provider,model),options.dynamic?'Flux chose these roles for this request.':'',connections);
  return describeLocalFallback(review,turns,options.localModels,options.localVersions);
}

function adaptiveTeam({text,target,skill,second,dynamicScope,connected,localModels,localModel,localVersions,
  evidence=[],connections={},context,reviewRequired,assignment}) {
  const assessment=assessRequest(text,skill.name,{context,reviewRequired,target});
  const local=dynamicScope!=='hosted',mixed=dynamicScope==='mixed';
  const candidate=(provider,model)=>({
    target:model?{provider,model}:{provider},
    history:performance(evidence,skill.name,provider,model||connections[provider]?.model)
  });
  // With learning off the qualified default order stands (stable sort).
  const rank=(a,b)=>learningFromHistory?byEvidence(b.history)-byEvidence(a.history):0;
  const hosted=[skill.provider,other(skill.provider)].filter(id=>connected.has(id)).map(id=>candidate(id)).sort(rank);
  const order=local?localChoices(skill,localModels,localModel):[];
  const installed=local?localTeam(
    order.map(m=>candidate('local',m)).sort(rank),
    localVersions,c=>c.target.model):[];
  const [lead,...others]=local?installed:hosted;
  const reviewers=mixed?hosted:others;
  if(mixed&&!reviewers.length)fail('The hosted reviewer is unavailable. Preview Local only for a private team.',409);
  const history=lead.history;
  // Learning off: any verified failure adds review; wins cannot remove it.
  const recentTrouble=learningFromHistory?history.total>0&&history.passed/history.total<0.8:history.total-history.passed>0;
  const thorough=assessment.requiresHuman||assessment.complexity==='complex'||recentTrouble;
  const needsReview=thorough||assessment.complexity==='standard'||mixed;
  const reviewer=reviewers[0]||lead;
  const why=[assessment.complexity==='complex'?'Multi-step request.':assessment.complexity==='standard'?
    'The request benefits from a second pass.':'Short request.'];
  if(recentTrouble) why.push('Earlier checks suggest extra review.');
  const turns=[];
  const add=(role,agent,task)=>turns.push({role,...agent.target,stage:turns.length+1,task});
  // In a file assignment, reserve the final turn for the builder. The author
  // of the tested file receives the result and owns any builder-only grant.
  const extraReviewer=thorough&&reviewers.length>1;
  if(thorough&&!(assignment&&extraReviewer)) add('Orchestrator',lead,'Identify constraints, risks and concrete acceptance tests. Hand off a short plan.');
  add('Builder',lead,skill.build);
  if(needsReview){
    if(extraReviewer){
      add('Specialist',reviewers[1],'Review the draft for failure cases and missing tests. '+(second||skill).check);
      why.push('Two reviewers check different parts of the draft.');
    }
    add('Auditor',reviewer,(assignment?'Check the draft against the request and give the builder specific corrections. ':
      'Check the draft against the request and deliver a corrected final answer. ')+skill.check);
    if(assignment)add('Builder',lead,'Resolve the review comments. Return the complete corrected file.');
  }else why.push('One response saves an extra turn.');
  if(needsReview&&local&&!mixed&&reviewer===lead)why.push(reviewLimit(localModels,lead.target.model,localVersions));
  const review=describeLocalFallback(describeReview(assessment,turns,history,why.join(' '),connections),turns,localModels,localVersions);
  const name=lead.target.model||providers[lead.target.provider];
  const boundary=dynamicScope==='first'?'Local first keeps this run on your computer. Hosted help needs a new preview and approval.':
    dynamicScope==='local'?'Every turn stays on this computer.':mixed?
      'Hosted reviewers receive your request, selected history and earlier replies.':'Using hosted providers.';
  const basis={skill,second,order,ranked:installed.map(c=>c.target.model),primary:lead.target.model,versions:localVersions,
    preferred:localModel,scope:dynamicScope,lead:lead.target.provider,connected,solo:turns.length===1,mixed:false};
  const selection=turns.map(t=>t.provider==='local'?explainLocal(t,basis):explainHosted(t,{...basis,mixed}));
  return {turns,review,reason:name+' handles '+skill.name+'. '+boundary,selection};
}

export function chooseTeam({text='',target,dynamic=false,dynamicScope='hosted',assignments={},mode='round',
  available=['codex','claude'],localModels=[],localModel='',localVersions=new Map(),evidence=[],connections={},context='',reviewRequired=false,assignment=false}={}) {
  if (!['round','parallel','solo','pair','adaptive'].includes(mode)) fail('Choose a team format.');
  if (mode==='adaptive'&&!dynamic)fail('Turn on dynamic selection for adaptive review.');
  if (typeof dynamic!=='boolean'||typeof text!=='string') fail('Use a text request and turn dynamic selection on or off.');
  if (!Array.isArray(available) || available.some(id=>typeof id!=='string'||!Object.hasOwn(providers,id))) fail('Choose a supported provider.');
  if (!['hosted','local','mixed','first'].includes(dynamicScope))fail('Choose a supported model scope.');
  const useLocal=dynamic&&dynamicScope!=='hosted';
  const connected=new Set(available.filter(id=>!dynamic || id!=='local' || useLocal));
  if (!connected.size&&!useLocal) fail('Connect Codex or Claude or choose a local model manually.',409);
  const [skill,second]=dynamic||target?matchSkills(text,target):[general];
  if (useLocal&&(!connected.has('local') || !Array.isArray(localModels) || !localModels.length ||
      localModels.some(name=>typeof name!=='string'||!name.trim())))
    fail('No verified local chat model is available. No hosted model was substituted.',409);
  if(mode==='adaptive') return adaptiveTeam({text,target,skill,second,dynamicScope,connected,localModels,localModel,localVersions,
    evidence,connections,context,reviewRequired,assignment});
  const solo=mode==='solo', parallel=mode==='parallel';
  const roles=mode==='pair'?['builder','auditor']:solo?['orchestrator']:['orchestrator','builder','auditor',...(parallel?['specialist']:[])];
  let chosen,reason,models={},explain=t=>entry(t,'You assigned '+(t.provider==='local'&&t.model?'the local model '+t.model:providers[t.provider])+' to this role.',[]);
  if (useLocal) {
    const order=localChoices(skill,localModels,localModel);
    const ranked=localTeam(order,localVersions);
    const primary=ranked[0],alternate=ranked[1]||primary;
    const options=localChoices(second||skill,ranked,localModel);
    // Keep the reviewer out of both draft roles when only two local
    // versions fit. In a mixed team the reviewer is a hosted provider.
    const specialist=dynamicScope==='mixed'?options.find(m=>m!==primary)||primary:
      options.find(m=>m!==primary&&m!==alternate)||primary;
    models={orchestrator:primary,builder:primary,specialist,auditor:alternate};
    const context={skill,second,order,ranked,primary,versions:localVersions,preferred:localModel,scope:dynamicScope,connected,solo,mixed:true};
    explain=t=>t.provider==='local'?explainLocal(t,context):explainHosted(t,{...context,lead:t.provider});
    chosen={orchestrator:'local',builder:'local',specialist:'local',auditor:'local'};
    const why=skill===general?'No specific task pattern matched.':'The request matched '+skill.name+'.';
    reason=why+' Flux chose '+primary+' using installed model names'+(primary===localModel?' and your preference':'')+'. ';
    if(dynamicScope==='mixed'&&!solo){
      const reviewer=[skill.provider,other(skill.provider)].find(id=>connected.has(id));
      if(!reviewer)fail('A mixed team needs an available hosted reviewer. Choose local only to stay on this computer.',409);
      chosen.orchestrator=chosen.auditor=reviewer;
      reason+='The local model drafts. '+providers[reviewer]+' reviews the request, selected history and local replies online.';
    }else{
      reason+=solo?'Solo uses only this computer. No hosted account is contacted.':
        'All turns stay on this computer. '+(primary===alternate?reviewLimit(localModels,primary,localVersions):alternate+' provides a second review.');
      if(parallel&&alternate!==primary&&specialist===primary)
        reason+=' The Builder also handles the Specialist task. A second local model reviews both replies.';
      if(dynamicScope==='first')reason+=' Hosted help needs a new preview and approval.';
    }
  } else if (dynamic) {
    if (!solo && connected.size<2) fail('A separate reviewer needs both Codex and Claude. Connect both or choose Solo.',409);
    const lead=connected.has(skill.provider)?skill.provider:[...connected][0];
    chosen={orchestrator:solo?lead:other(lead),builder:lead,auditor:other(lead),specialist:other(lead)};
    explain=t=>explainHosted(t,{skill,lead,connected,solo,mixed:false});
    const why=skill===general?'No specific task pattern matched.':'The request matched '+skill.name+'.';
    reason=why+' '+(solo
      ? providers[lead]+(connected.size===1?' is the only connected provider.':' takes the single turn.')
      : providers[lead]+' builds and '+providers[other(lead)]+' reviews.'+
        (parallel?' The specialist checks '+(second?.name||skill.name)+' in parallel.':''));
  } else {
    if (!assignments || typeof assignments!=='object' || Array.isArray(assignments)) fail('Choose a provider for each role.');
    const localCount=roles.filter(role=>assignments[role]==='local').length;
    if (connected.size===1 && connected.has('local') && !localCount) fail('Select the local model for the roles you want it to fill.');
    if (localCount && roles.some(role=>!Object.hasOwn(assignments,role))) fail('Choose every role explicitly before combining local and hosted providers.');
    chosen={...manualDefaults,...assignments};
    for (const role of roles) {
      const id=chosen[role];
      if(typeof id!=='string'||!Object.hasOwn(providers,id)) fail('Choose a supported provider for the '+role+'.');
      if(!connected.has(id)) fail(providers[id]+' is unavailable for the '+role+'. Connect it or change the assignment.',409);
    }
    const scope=localCount===roles.length?'All turns run on this computer.':localCount?'You chose a mixed team of local and online roles. Each gets the request, selected history and completed replies from earlier steps.':'Using your selected roles.';
    reason=scope+(!solo&&chosen.builder===chosen.auditor?' The builder and reviewer use the same provider.':'');
  }
  const turn=(role,stage,task)=>{
    const key=role.toLowerCase(),provider=chosen[key];
    return {role,provider,task,stage,...(provider==='local'&&models[key]?{model:models[key]}:{})};
  };
  if(mode==='pair'){
    const pair=[
      turn('Builder',1,'Produce a draft from the request and any agreed plan. '+skill.build),
      turn('Auditor',2,'Review the draft against the original request and deliver the corrected final answer. '+skill.check)];
    return {reason,turns:pair,selection:pair.map(explain)};
  }
  const turns=[turn('Orchestrator',1,solo
    ? 'Answer the request directly in one turn. '+skill.build
    : 'Define the goal, constraints and success criteria. Give the team a concise plan for the requested output.')];
  if(!solo){
    turns.push(turn('Builder',2,'Follow the agreed plan. '+skill.build));
    if(parallel){
      const shared=chosen.builder===chosen.specialist&&models.builder===models.specialist;
      const job=shared?'Use the same plan for a second draft. You share the Builder’s model. ':
        'Work independently from the builder using the same plan. ';
      turns.push(turn('Specialist',2,job+(second||skill).check));
    }
    turns.push(turn('Auditor',3,parallel
      ? 'Compare the builder and specialist outputs, resolve disagreements and deliver the final answer. '+skill.check
      : 'Check the draft against the original request and give the builder specific corrections. '+skill.check));
    if(!parallel) turns.push(turn('Builder',4,'Deliver the final answer, incorporating supported review corrections. Flag anything that still needs verification.'));
  }
  return {reason,turns,selection:turns.map(explain)};
}

// Choose again for each job in the proposed plan. A new device state can
// stop this plan, but only a new preview may substitute a model.
export function planOnMac(roster,{text,target,localModels,mode}) {
  const [skill,second]=matchSkills(text,target);
  const code='qwen/qwen3-coder-next',generalist='qwen/qwen3.6-35b-a3b';
  const select=job=>['coding','quality assurance','data analysis'].includes(job.name)?code:generalist;
  const builder=select(skill);
  const turns=roster.turns.map(t=>{
    let preferred=builder;
    if(t.role==='Orchestrator'&&mode!=='solo'&&roster.turns.length>1)preferred=generalist;
    if(t.role==='Specialist')preferred=select(second||skill);
    // No binary hashes in the native inventory. A reviewer must remain
    // the author doing a self-check, even if a second model is installed.
    const model=localModels.includes(preferred)?preferred:localModels[0];
    if(!model||t.provider!=='local')fail('Review the available local models again.',409);
    const why=t.role==='Auditor'?'The author checks its own work. No independent review is claimed.':
      model!==preferred?'The preferred model is unavailable or held for memory. This one fits.':
      preferred===code?'Selected for code, analysis or technical review.':
      t.role==='Orchestrator'&&roster.turns.length>1?'Selected to plan the work.':'Selected for general reasoning and writing.';
    return {turn:{...t,model},reason:entry({...t,model},why,localModels.filter(n=>n!==model)
      .map(name=>({name,reason:'Another model was preferred for this role.'})))};
  });
  return {...roster,turns:turns.map(r=>r.turn),selection:turns.map(r=>r.reason),
    reason:'Flux chose each step from models that fit on this Mac. Steps run one at a time. No online fallback.'};
}
