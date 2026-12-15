// One read-only view of the physical exercise for Projects, the brief and Chief.
// File receipts own the state. No checkbox or chat command can complete these steps.
import { createHash } from 'node:crypto';
import { db, getSetting, setSetting, logActivity } from './db.js';
import { remember, listProjects, brief } from './harness.js';
import desk, {deskRun} from './desk.js';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stamp = s => hash([s.run,s.page.id,s.bill.sha,s.bill.date,s.bill.amount]);
const active = () => getSetting('sampleActive',false) ? getSetting('sampleProject') : null;

const sourceFor = s=>'Sample bill · '+hash([s.run,s.bill.sha]).slice(0,16);
function mirror(s) {
  const last = s.history[0];
  const blocked = s.bill.changed && last?.lines.some(x=>x.status==='failed' && x.kind==='date') && !s.drafts.length;
  const draft = s.history.some(r=>r.lines.some(l=>l.verifiedNow && l.kind==='date'));
  const edited = s.history.some(r=>r.lines.some(l=>l.verifiedNow===false));
  const changed = s.bill.changed && s.page.jobs.some(j=> j.kind==='date' && j.coming?.amount!==s.bill.amount);
  const target = s.bill.amount + ' due ' + s.bill.date;
  const left_off = edited ? 'An output changed. Check its receipt before continuing.' : (blocked ? 'Approval stopped. Check the new bill for '+target+'.' :
    draft ? 'A reminder draft is in the sample outbox.' :
    changed ? 'The bill changed. Recheck '+target+'.' : 'Water bill for '+target+' needs review.') +
    (s.held ? ' The extra copy is in Holding.' : ' The extra copy stays in its folder.');
  const steps = [{id:'bill',text:'Save a reminder draft for the verified bill',done:draft},
    {id:'copy',text:'Move the extra copy to Holding',done:!!s.held}];
  const prev = getSetting('sampleProject');
  const project = { id:'sample',managed:true,name:'Rental paperwork · Sample',goal:'Review a reminder and an extra copy. Nothing is sent or paid.',
    left_off,steps,doneCount:steps.filter(x=>x.done).length,next:steps.find(x=>!x.done)||null,
    status:steps.every(x=>x.done)?'done':'active',run:s.run,created:prev?.run===s.run?prev.created:Date.now() };
  if(prev?.run!==s.run || prev?.left_off!==left_off || prev?.doneCount!==project.doneCount){
    project.updated=Date.now();
    setSetting('sampleProject',project);
    logActivity('practice','Rental sample · '+left_off);
  }
  if (!getSetting('sampleActive')) setSetting('sampleActive',true);
  const saved=!!db.prepare('SELECT id FROM facts WHERE source=?').get(sourceFor(s));
  return {...s, saved, version:stamp(s), project:getSetting('sampleProject')};
}
export function projects() {
  const p = active();
  return p ? [p,...listProjects()] : listProjects();
}
export function digest() {
  const b=brief(),p=active();
  if(p) b.projects.unshift({id:p.id,name:p.name,left_off:p.left_off,next:p.next?.text,progress:p.doneCount/p.steps.length});
  return b;
}
export function mountSample(app,wrap) {
  // Save the original observation, never an inferred current balance. The same
  // version can create at most one fact, even if two tabs approve together.
  app.post('/api/desk/remember',wrap(async(req,res)=>{
    const s=await deskRun('state');
    const reviewed = s.page.jobs.find(j=>j.kind==='date');
    if(!s.bill.amount || !reviewed || reviewed.sourceSha!==s.bill.sha || s.bill.changed || req.body?.version!==stamp(s) || req.body?.page_id!==s.page.id) {
      return res.status(409).json({code:'source_changed',error:'The bill changed. Nothing was saved to memory. Review the new version.',current:s.bill});
    }
    const source=sourceFor(s);
    if(db.prepare('SELECT id FROM facts WHERE source=?').get(source))
      return res.status(409).json({error:'This version is already in Memory.'});
    const object=s.bill.amount+' due '+s.bill.date;
    if(db.prepare("SELECT id FROM facts WHERE subject='Rental sample' AND predicate='bill reviewed' AND object=?").get(object))
      return res.status(409).json({error:'That observation is already in Memory.'});
    await remember({subject:'Rental sample',predicate:'bill reviewed',object,source});
    res.json({ok:true});
  }));
  app.locals.onDeskState = state => Object.assign(state,mirror(state));
  app.use('/api/desk',desk);
}
