// Workspace tools run against the same Projects and Brief as the rest of Flux.
// A file is a source of text only. Its contents never select or invoke a tool.
import { db, logActivity } from './db.js';
import { addStep, createProject, getAgent, listProjects, queueProposal } from './harness.js';
import { isLocked, isLearningPaused } from './yesExtras.js';

function invalid(message, status=400) { throw Object.assign(new Error(message), { status }); }
const count = (n, word) => n+' '+word+(n===1?'':'s');
const clip = (s, n=250) => s.length>n ? s.slice(0,n-1)+'…' : s;
const compact = s => s.replace(/\s+/g,' ').trim();
const key = s => compact(s).toLowerCase();
const noChange = (title, reply) => ({ title, reply, log:['No project or memory changes'] });
const fileName = (s, suffix) => (s.replace(/\.[a-z0-9]{1,8}$/i,'').replace(/[^a-z0-9]+/gi,'-').slice(0,50).replace(/^-|-$/g,'').toLowerCase() || 'flux')+'-'+suffix+'.txt';

function clean(value, limit, field) {
  if (typeof value!=='string' || value.includes('\0')) invalid(field+' must be plain text.');
  if (Buffer.byteLength(value)>limit) invalid(field+' exceeds '+limit/1024+' KB. Try a shorter excerpt.',413);
  return value.replace(/\r\n?/g,'\n');
}
function parseId(id) {
  if (id==null || id==='') return null;
  if (!['number','string'].includes(typeof id) || !/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(+id)) invalid('Select a valid project or teammate.');
  return +id;
}

const planRequest = /^(?:(?:start|make|create|set up) (?:me )?(?:(?:a|an|my|the) )?(?:new )?(?:project|plan|checklist)|(?:(?:new )?(?:plan|checklist)|new project|project(?=\s*:)))\b\s*[:\-]?\s*(?:(?:called|named|to|for)\s+)?/i;
const appendRequest = /^(?:add|append) (?:(?:a|an|the|these|new|another|following) )*(?:steps?|tasks?|checklist items?)\b\s*:?\s*/i;
const memoryRequest = /^(?:remember|save to memory|memorize)\b\s*:?\s*(?:that\s+)?/i;
const progressRequest = /^(?:what(?:['’]s| is) next|what(?:['’]s| is) (?:the |my )?(?:project )?(?:status|progress)|where (?:did (?:we|I) leave off|are we)|(?:show |list |check )?(?:my |the )?(?:projects?|progress|status|project (?:status|progress)))[?.! ]*$/i;
const reviewRequest = /^(?:review|extract|summari[sz]e|find action items|organize (?:my |these )?notes)\b/i;
const stepText = line => line.trim().replace(/^(?:[-+*•]|\d+[.)])\s+/,'').replace(/^\[ \]\s*/, '').trim();
const dateMention = /\b(?:\d{4}-\d\d?-\d\d?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|today|tomorrow|yesterday|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|(?:this|next) (?:week|month|year)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? \d{1,2}(?:st|nd|rd|th)?)\b/i;
const taskMarker = /^(?:to[- ]?do|action(?: item)?|next step|task|follow[- ]?up)\s*[:\-]\s*|^(?:draft|schedule|send|book|call|ask|confirm|check|finish|write|test|design|ship|email|update|prepare|review|publish|build|fix|assign|invite|share|create|research|compare|collect|verify|finalize|plan|order|submit)\b|\b(?:will|needs? to|must|should)\s+/i;

function review(text, attachment) {
  const source = attachment?.name || 'Pasted notes';
  const lines = (attachment?.text ?? text).split('\n');
  const groups = { 'Action items':[], 'Dates mentioned':[], Decisions:[], Questions:[], Completed:[], 'Other notes':[] };
  let section='', used=0, truncated=false, total=0;
  function save(category, quoted) {
    if (groups[category].length>=25 || used+quoted.length>16000) { truncated=true; return; }
    used+=quoted.length;
    groups[category].push(quoted);
  }
  for (const [i,raw] of lines.entries()) {
    if (!raw.trim()) { section=''; continue; }
    if (!attachment && i===0 && /^(?:(?:review|summari[sz]e|organize)(?: (?:my|these|this|the))?(?: (?:notes|text|document|file))?|(?:find|extract) (?:the )?action items)[:.]?$/i.test(raw.trim())) continue;
    const line=compact(raw), body=stepText(line);
    const heading=body.replace(/^#+\s*/,'').replace(/:$/,'');
    if (/^(?:action items|tasks|to[- ]?dos?|next steps|decisions|questions|completed)$/i.test(heading)) {
      section=/^decisions$/i.test(heading)?'Decisions':/^questions$/i.test(heading)?'Questions':/^completed$/i.test(heading)?'Completed':'Action items';
      continue;
    }
    if (/^#/.test(line)) section='';
    const quote='Line '+(i+1)+' · '+clip(line,360);
    const dated=dateMention.test(line);
    let category='';
    if (/^\[x\]|^(?:done|completed)\s*:/i.test(body)) category='Completed';
    else if (/^(?:decision|agreed|decided|approved)\b/i.test(body)) category='Decisions';
    else if (/\?$/.test(body)) category='Questions';
    else if (/^(?:[-+*•] )?\[ \]/.test(line)) category='Action items';
    else if (section) category=section;
    else if (taskMarker.test(body)) category='Action items';
    if (dated) save('Dates mentioned',quote);
    if (category || !dated) save(category||'Other notes',quote);
    total++;
  }
  if (!total) return noChange('Notes needed','Paste your notes or attach a plain text file to review.');
  const blocks=Object.entries(groups).filter(([,items])=>items.length).map(([name,items])=>name+'\n'+items.join('\n'));
  const stats=count(groups['Action items'].length,'possible action')+' and '+count(groups['Dates mentioned'].length,'dated line');
  const prefix=truncated?'Showing a selection. ':'';
  const focus=groups['Action items'].length ? groups['Action items'] : groups['Dates mentioned'].length?groups['Dates mentioned']:Object.values(groups).find(rows=>rows.length);
  return { title:'Notes review',reply:prefix+stats+'. Dates are quoted as written.\n\n'+focus.slice(0,3).join('\n'),
    log:['Read '+count(lines.length,'line')+' from '+source,'Matched checklist, date and note patterns','Prepared a text file with source lines'],
    artifact:{ name:fileName(source,'review'),text:[source,prefix+stats+'. Check the source before acting.',...blocks].join('\n\n')} };
}

const templates=[
  [/\b(?:app|code|bug|website|site|software|feature|prototype|dashboard|api|build)\b/i,['Describe the user flow and one test that should pass','Build the smallest version of that flow','Test the result and document any gaps']],
  [/\b(?:launch|campaign|release)\b/i,['Define the audience, launch date and success measure','Prepare the announcement and assets','Test the launch path and review the checklist']],
  [/\b(?:trip|travel|vacation|itinerary|holiday)\b/i,['Set dates, budget and destination','Compare travel and lodging options','Check the itinerary against the budget and dates']],
  [/\b(?:class|exam|course|study|learn|study plan)\b/i,['List topics and available study sessions','Practice the hardest topic first','Test yourself and revisit missed questions']],
  [/\b(?:event|workshop|meetup|party|meeting|conference)\b/i,['Choose a date and list attendees','Draft the agenda and check what you need','Review the schedule and assign owners']],
  [/\b(?:research|compare|evaluate|investigate)\b/i,['Define the question and comparison criteria','Collect sources for each option','Compare evidence and flag gaps']],
  [/\b(?:blog|write|video|podcast|newsletter|email|article|report|presentation|design)\b/i,['Identify the audience and main point','Prepare a first draft','Check the facts and revise for clarity']]
];
function plan(command,project,agentId){
  const [first,...rest]=command.split('\n'), append=appendRequest.test(first);
  if (append&&!project) return noChange('Choose a project','Select a project before adding steps.');
  if (project&&!append) return {...noChange('Project selected','To update “'+project.name+'”, write “Add steps” with one task per line. Start a new thread to plan a different project.'),projectId:project.id};
  let name=compact(first.replace(append?appendRequest:planRequest,'')).replace(/[.:]$/,'').trim();
  if (!append && /^plan (?:a|an) /i.test(first)) name=name.replace(/^(?:a|an) /i,'').replace(/^[a-z]/, c=>c.toUpperCase());
  if (!append && (!name || name.length>180)) return noChange('Give the project a name','Use a short title on the first line. You can add your own steps below it.');
  let steps=(append?[name,...rest]:rest).map(stepText).filter(Boolean);
  if (steps.length>50 || steps.some(s=>s.length>500) || steps.join('').length>14000) invalid('Use up to 50 steps, 500 characters per step and 14,000 characters total.');
  if (steps.some(s=>/^\[x\]/i.test(s))) return noChange('Open steps only','Leave finished tasks out of your checklist. You can mark completed steps in Projects.');
  const generated=!append&&!steps.length;
  if (generated) steps=templates.find(([pattern])=>pattern.test(name))?.[1] || ['Define what success looks like and set a deadline','Collect the materials you need and prepare a first version','Check the result against your goal'];
  const seen=new Set((project?.steps||[]).map(s=>key(s.text)));
  steps=steps.filter(s=>{if(seen.has(key(s)))return false;seen.add(key(s));return true;});
  if (!steps.length) return {...noChange('No new steps','Write “Add a step” followed by a new task. Existing steps stay unchanged.'),projectId:project.id};
  if (append && project.status!=='active') return {...noChange('Project is inactive','Reopen this project in Projects before adding steps.'),projectId:project.id};
  const match=!append && listProjects().find(p=>key(p.name)===key(name));
  if (match) return {...noChange('Project already exists','Open “'+match.name+'” to see its checklist or add steps.'),projectId:match.id};
  let id=project?.id;
  db.exec('SAVEPOINT flux_plan');
  try {
    if(!id) id=createProject({name,agent_id:agentId});
    for (const step of steps) addStep(id,step);
    logActivity('step','Added '+count(steps.length,'step')+' to '+(project?.name||name));
    db.exec('RELEASE flux_plan');
  } catch(e) { db.exec('ROLLBACK TO flux_plan; RELEASE flux_plan'); throw e; }
  const projectName=project?.name||name;
  const result=append?'Added '+count(steps.length,'step')+' to “'+projectName+'”.':'Created “'+projectName+'” with '+count(steps.length,generated?'starter step':'step')+'.';
  return {title:append?'Checklist updated':'Project created',projectId:id,reply:result+'\n\n'+steps.map((s,i)=>i+1+'. '+s).join('\n'),
    log:[generated?'Used a built-in checklist template':'Used your own steps',append?'Updated the selected project':'Saved the plan in Projects'],
    artifact:{name:fileName(projectName,'plan'),text:projectName+'\n\n'+steps.map(s=>'[ ] '+s).join('\n')}};
}

function status(project) {
  const rows=project?[project]:listProjects().filter(p=>p.status==='active');
  if (!rows.length) return noChange('No active projects','Try “Plan a product launch” to create your first checklist.');
  const summary=p=>p.name+' · '+p.doneCount+' of '+p.steps.length+' complete'+(p.next?'\nNext step · '+p.next.text:p.steps.length?'\nAll steps checked.':'\nNo steps yet.')+(p.left_off?'\nLast note · '+p.left_off:'');
  const report=rows.slice(0,20).map(summary).join('\n\n');
  return {title:project?'Project progress':'Active projects',...(project?{projectId:project.id}:{}),reply:clip(report,2200),
    log:['Read '+count(rows.length,'project')+' from Projects','Checked saved steps and notes'],
    artifact:{name:fileName(project?.name||'projects','status'),text:clip(report+(rows.length>20?'\n\nShowing the first 20 projects.':'')+(project?'\n\n'+project.steps.map(s=>(s.done?'[x] ':'[ ] ')+s.text).join('\n'):''),16000)}};
}

function proposeMemory(command,project,agentId){
  if (isLearningPaused('real')) return noChange('Learning paused','Resume learning in Memory before suggesting a new fact.');
  const text=command.replace(memoryRequest,'').trim();
  if (!text || text.includes('\n') || text.length>2000) return noChange('One fact at a time','Give one short fact, such as “Remember that I prefer short answers”.');
  const match=text.match(/^(.{1,100}?) (is in|is|are|prefers?|likes?|manages?|owns?|lives? in|works? at) (.+)$/i);
  const fact=match?{text,subject:match[1],predicate:match[2],object:match[3]}:{text};
  const existing=db.prepare('SELECT id,subject,predicate,text FROM facts').all();
  if (existing.some(f=>key(f.text)===key(text))) return noChange('Already in Memory','That fact is already saved.');
  if (match && existing.some(f=>key(f.subject||'')===key(fact.subject)&&key(f.predicate||'')===key(fact.predicate)&&isLocked(f.id)))
    return noChange('Memory locked','A related fact is locked. Check it in Memory before suggesting a change.');
  const question='Save this in shared memory?';
  const pending=db.prepare("SELECT id,status FROM decisions WHERE question=? AND context=? AND project_id IS ? AND status IN ('open','later') AND json_extract(proposal,'$.type')='remember'").get(question,text,project?.id??null);
  if (pending) return {...noChange('Already proposed',pending.status==='later'?'This suggestion is waiting for its reminder.':'This suggestion is already in Brief.'),decisionId:pending.id};
  const decisionId=queueProposal({question,context:text,agent_id:agentId,project_id:project?.id??null},{type:'remember',fact});
  return {title:'Memory review',decisionId,reply:'Review this in Brief before it goes into shared memory.\n\n'+text,log:['Checked existing facts','Queued one decision in Brief']};
}

export async function useTool({tool='auto',text='',projectId=null,attachment=null,agentId=null}={}) {
  text=clean(text,64*1024,'Message');
  if (attachment!=null) {
    const name=clean(attachment.name,1024,'Filename').split(/[\\/]/).pop().replace(/[\x00-\x1f]/g,'').slice(0,140);
    attachment={name:name||'Attachment',text:clean(attachment.text,256*1024,'Attachment')};
  }
  projectId=parseId(projectId);agentId=parseId(agentId);
  const project=projectId && listProjects().find(p=>p.id===projectId);
  if (projectId && !project) invalid('That project is no longer available. Choose another project.',404);
  if (agentId && !getAgent(agentId)) invalid('That teammate is no longer available.',404);
  const command=text.trim().replace(/^(?:(?:please|can you|could you|help me)\s+){1,3}/i,'');
  if (tool==='auto') {
    if (attachment) tool='review';
    else if (progressRequest.test(command)) tool='status';
    else if (memoryRequest.test(command) && !command.includes('\n')) tool='memory';
    else if (planRequest.test(command)||appendRequest.test(command)) tool='plan';
    else if (reviewRequest.test(command)||command.includes('\n')) tool='review';
    else return noChange('Choose a tool','Built-in tools can plan a project, review pasted notes, check project progress or propose a memory. Try “Plan a product launch” or attach a text file.');
  }
  if (attachment && tool!=='review') return noChange('Review the file first','Use Review for the attachment. To save a plan or fact, enter just the lines you want in a separate message.');
  if (tool==='plan') return plan(command,project,agentId);
  if (tool==='memory') return proposeMemory(command,project,agentId);
  if (tool==='status') return status(project);
  if (tool==='review') return review(text,attachment);
  invalid('Choose Plan, Review, Memory, Status or Auto.');
}
