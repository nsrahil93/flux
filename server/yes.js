import {randomUUID} from 'node:crypto';
import {getSetting,setSetting,logActivity} from './db.js';
import * as H from './harness.js';
import {samRun} from './sam.js';
import {deskRun} from './desk.js';
import extras,{getJobs,visibleJobs,finishShift,addNote} from './yesExtras.js';

const scope = req => req.get('X-Yes-World') === 'demo' ? 'demo' : 'real';
const fail = (message,status=409) => { throw Object.assign(new Error(message),{status}); };
const team = () => {
  if (!H.listAgents().length) {
    const uses=['projects','business','writing'];
    H.seedTeam(uses);
    setSetting('uses',uses);
    setSetting('onboarded',true);
    setSetting('brainMode','practice');
  }
  return H.listAgents().find(a=>a.is_orchestrator);
};
const record = (world,text) => logActivity('yes:'+world,text);
function normalize(state,world,action,body) {
  const real = world === 'real';
  const {page,bill,history,coming,saved,version}=state;
  const key='yes:scope:'+page.id;
  let meta=getSetting(key,null);
  if (!meta || action==='scan' || action==='reset') {
    meta={job:action==='scan'?body.job||null:null,done:[],written:new Date().toISOString()};
    if(real) setSetting(key,meta);
  }
  if (real) {
    if (!page.sent) {
      page.jobs=visibleJobs(page.jobs,meta.job,world);
      const ids=page.jobs.map(j=>j.id);
      if(JSON.stringify(ids)!==JSON.stringify(meta.ids)) {meta.ids=ids; setSetting(key,meta);}
    } else if (meta.ids) {
      page.jobs=page.jobs.filter(j=>meta.ids.includes(j.id) || page.answers?.[j.id]);
    }
    if (action==='scan') {
      meta.done=finishShift(page,world,history);
      setSetting(key,meta);
    }
    page.written=meta.written;
    page.done=[{what:'Checked the Maple St folder',changed:'Compared the sample files and checked the bill against its source.'}, ...meta.done];
  }
  page.source='rules';
  for (const job of page.jobs) job.badge ||= real?'Maple St':'Sam’s records';
  const receipt=history.find(r=>r.page===page.id) || {};
  if (receipt.lines) {
    receipt.blank=page.jobs.filter(j=>!page.answers?.[j.id]).length;
    for (const line of receipt.lines) {
      line.doing ||= line.kind==='date'?'Reminder draft':'Move the extra copy';
      line.done ||= line.kind==='date'?'Reminder draft saved':'Extra copy in Holding';
      line.undo=!!line.canUndo && line.verifiedNow!==false;
      if (line.status==='done' && line.verifiedNow===false) {
        line.status='failed'; line.result='The saved result has changed. It could not be verified.';
      }
      if (line.status==='failed') {
        page.unfinished ||= [];
        page.unfinished.push({what:line.doing,why:line.result});
      }
    }
  }
  const status={world,engine:{name:'Practice mode',where:'On this Mac',detail:'Models off',state:'ready'},
    folders:1,reading:real?[{name:'Maple St · sample',files:state.held?2:3}]:[],
    ...getJobs(world),need_yes:page.sent?0:page.jobs.length,
    idle_line:'Run a shift to check the sample again.',trust:{ok:true,text:'Sample files only',detail:'No model connections'},
    first_run_done:true,teamCount:real?H.listDecisions().length:0};
  return {world,page,receipt,history,coming:coming||[],bill,saved,version,status};
}

// Serialize shifts and approvals, including their job visibility checks.
// The Python engine independently checks the original page ID and file bytes.
let serial=Promise.resolve();
function inOrder(fn){
  const result=serial.then(fn);
  serial=result.catch(()=>{});
  return result;
}
export function mountYes(app,wrap) {
  async function current(req,action='state',body={}) {
    const world=scope(req),real=world==='real';
    if (real) team();
    if(action==='scan' && body.job && !getJobs(world).jobs.some(j=>j.id===body.job)) fail('Unknown job.',400);
    if(action==='change'&&!real) fail('Only the Maple St bill can be changed.',400);
    if(action==='apply') {
      const before=await current(req);
      if(before.page.sent || body.page_id!==before.page.id) fail('That page changed. Review the latest page.');
      if(!body.answers || Array.isArray(body.answers) || !Object.keys(body.answers).length ||
         Object.entries(body.answers).some(([id,v])=>!before.page.jobs.some(j=>j.id===id) || !['yes','no'].includes(v)))
        fail('Choose Yes or No on a line of this page.',400);
    }
    const state=await (real?deskRun:samRun)(action,body);
    if (real) await app.locals.onDeskState(state,action);
    const summary=normalize(state,world,action,body);
    if (action==='apply') record(world,'Page reviewed. '+summary.receipt.yes+' Yes, '+summary.receipt.no+' No. '+
        (summary.receipt.lines?.filter(l=>l.status==='failed').length||0)+' blocked.');
    if (action==='change') record(world,'Water.txt changed. Prior choices still refer to the old bill.');
    if (action==='undo') record(world,'Reversed one approved sample action.');
    if (action==='reset') record(world,'Opened a fresh sample.');
    return summary;
  }
  app.locals.yesCurrentPage=async req=>(await current(req)).page;
  app.use('/api/yes',extras);
  app.get('/api/yes/snapshot',wrap(async(req,res)=>res.json(await inOrder(()=>current(req)))));
  for(const [name,action] of Object.entries({run:'scan',send:'apply',change:'change',undo:'undo',reset:'reset'}))
    app.post('/api/yes/'+name,wrap(async(req,res)=>res.json(await inOrder(()=>current(req,action,req.body||{})))));

  // Conversations stay separate for Sam and Maple St. Studio uses the same Chief.
  const threads=req=>getSetting('yes:chats:'+scope(req),[]);
  app.get('/api/yes/chats',(req,res)=>res.json(threads(req).map(({id,title})=>({id,title}))));
  app.get('/api/yes/ask',(req,res)=>res.json(threads(req).find(c=>c.id===req.query.cid)?.history||[]));
  app.post('/api/yes/drop',wrap(async(req,res)=>res.json(await inOrder(async()=>{
    const world=scope(req),text=typeof req.body?.text==='string'?req.body.text.trim():'';
    if(!text || text.length>2000) fail('Enter a message up to 2,000 characters.',400);
    const chats=threads(req);
    const chat=chats.find(c=>c.id===req.body.cid)||{id:randomUUID(),title:text.slice(0,54),history:[]};
    const sorted=[];
    const rows=text.split(/\n+/).map(x=>x.trim()).filter(Boolean);
    if(rows.length>12) fail('Send up to 12 lines at a time.',400);
    for(const task of rows) {
      if (/^(?:note\b|next shift\b|tonight\b)/i.test(task)) {
        addNote(task.replace(/^(?:note|next shift|tonight)[: ]+/i,'')||task,'ask','note',world);
        sorted.push({task,kind:'tonight',where:'Saved in Jobs for the next shift.'});
      } else if(world==='demo') {
        const {page}=await current(req);
        const terms=task.toLowerCase().match(/[a-z]{4,}/g)||[];
        const matched=page.jobs.filter(j=>terms.some(t=>j.title.toLowerCase().includes(t)));
        sorted.push({task,kind:'now',where:(matched.length?matched:page.jobs).map(j=>j.title).join(' · ')||'No pending lines in Sam’s demo.'});
      } else {
        const chief=team();
        await current(req);
        const last=H.history(chief.id,1)[0]?.id||0, before=H.listDecisions().length;
        await H.talk(chief.id,task,()=>{});
        const messages=H.history(chief.id,60).filter(m=>m.id>last&&m.who==='agent');
        sorted.push({task,kind:H.listDecisions().length>before?'yes':'now',
          where:messages.map(m=>(m.meta?.from?.name?m.meta.from.name+' · ':'')+m.text).join('\n')||'Open Team to review this conversation.'});
      }
    }
    const message={role:'agent',model:'Practice · models off',text:'',sorted};
    chat.history.push({role:'you',text},message);
    setSetting('yes:chats:'+world,[chat,...chats.filter(c=>c.id!==chat.id)]);
    return {cid:chat.id,history:chat.history,message};
  }))));
}
