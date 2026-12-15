import React, {useEffect, useState} from 'react';
import {api,timeAgo} from './api.js';
import {Icon} from './ui.jsx';

const post=(path,body={})=>api('/desk/'+path,{method:'POST',body});
const date=w=>w?new Date(w+'T12:00:00').toLocaleDateString('en-US',{month:'short', day:'numeric'}):'Unknown date';
const amount=b=>[b?.amount,date(b?.date)].join(' · ');
const title=j=>j.kind==='date'?'Reminder draft':'Extra copy';

function FileReceipt({item,undo,busy}) {
  return <article className="paper receipt">
    <div className="receipt-top"><b>Rental paperwork</b><time>{new Date(item.sent).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time></div>
    {item.lines.map(l=><div key={l.id} className="line-result">
      <div><strong className={l.status==='failed'?'stopped':''}>{title(l)} · {l.verifiedNow===false?'Output changed':({failed:'Stopped',done:'Verified',undone:'Undone',no:'Declined',blank:'Skipped'})[l.status] || l.status}</strong>
      <p>{l.verifiedNow===false?'The saved file no longer matches this receipt. The step is open again.':l.result}</p>
      {l.draft && <details className="draft"><summary>Inspect saved draft</summary><pre>{l.draft}</pre></details>}{l.kind==='date'&&<small>{l.title}</small>}</div>
      {l.canUndo && l.verifiedNow!==false && <button className="btn small" disabled={busy} aria-label={'Undo '+title(l).toLowerCase()} onClick={()=>undo(item,l)}>Undo</button>}
    </div>)}
    {!item.lines.length && <p>No file changes requested.</p>}
    <footer>{item.yes} yes · {item.no} no · {item.blank} left open</footer>
  </article>;
}

function Job({j,mark,setMark,busy}) {
  const isBill=j.kind==='date';
  return <article className="paper job">
    <div className="job-top"><Icon size={23} name={isBill?'clock':'projects'}/><h2>{isBill?'Water bill':'Extra inspection copy'}</h2></div>
    {isBill ? <p className="amount">{j.coming.amount} <span>due {date(j.coming.date)}</span></p> : null}
    <p>{isBill?'Save a calendar draft in the sample outbox?':'Move the extra copy to Holding? The original stays in place.'}</p>
    <div className="choose" role="group" aria-label={title(j)}>
      {['yes','no'].map(k=><button key={k} disabled={busy} className="btn" aria-pressed={mark===k} onClick={()=>setMark(mark===k?null:k)}><Icon name={k==='yes'?'check':'x'} size={16}/>{k==='yes'?'Yes':'No'}</button>)}
      <details><summary>Why this?</summary><div className="proof"><b>{j.why}</b>
        {j.facts.map(([label,quote,proof],i)=><p key={i}><strong>{label}</strong> · {quote}<br/><small>{proof}</small></p>)}
        <p>{j.does}</p></div></details>
    </div>
  </article>;
}

// Loading workspace history must never create a demo, initialize a file
// rehearsal or read its records. The example renderer has its own hooks.
export default function Today(props) {
  if (!props.state.sampleActive) return <TeamReceipts go={props.go} />;
  return <ExampleFiles {...props} />;
}

function TeamReceipts({ go }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    api('/receipts').then(list => { if (active) setRows(list); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [retry]);
  return <div className="page daily">
    <header className="day-title">
      <div>
        <h1>Receipts<i>.</i></h1>
        <p>Your decisions and what changed afterward.</p>
      </div>
      <button className="btn" onClick={() => go('home')}>Open Brief <Icon name="arrow" /></button>
    </header>
    <section className="decision-log" aria-label="Team decisions">
      {error ? <div className="error" role="alert">{error} <button className="link" onClick={() => setRetry(n => n + 1)}>Retry</button></div>
        : !rows ? <p role="status">Loading decisions…</p>
        : !rows.length ? <div className="empty"><h2>No decisions yet</h2><p>When you answer a question in Brief, Flux records your choice and its result here.</p></div>
        : rows.map(row => <article className="paper receipt" key={row.id}>
          <div className="receipt-top"><b>{row.question}</b><time dateTime={new Date(row.created).toISOString()}>{new Date(row.created).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})}</time></div>
          <p><strong>{({yes:'Yes', no:'No', later:'Later'})[row.answer] || row.answer}</strong> · {row.result}</p>
          {row.context && <details><summary>Why it came up</summary><p>{row.context}</p></details>}
        </article>)}
    </section>
  </div>;
}

function ExampleFiles({go,state,receipts,refreshState}) {
  const [data,setData]=useState(null),[team,setTeam]=useState([]),[marks,setMarks]=useState({});
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[msg,setMsg]=useState('');
  const [remember,setRemember]=useState(null),[saved,setSaved]=useState(false);
  const [starting,setStarting]=useState(state.sampleActive);
  useEffect(()=>{
    if(receipts) api('/receipts').then(setTeam).catch(e=>setError(e.message));
    if(starting) api('/desk').then(s=>{ setData(s); if(!state.sampleActive)refreshState(); }).catch(e=>setError(e.message));
  },[starting]);
  const [chief,setChief]=useState(null);
  useEffect(()=>{api('/agents').then(a=>setChief(a.find(x=>x.is_orchestrator))).catch(()=>{});},[]);
  const run=async(action,body={})=>{
    setBusy(true);setError('');setMsg('');
    try {
      const next=await post(action,body);setData(next);
      if (!receipts) document.getElementById('studio-mount')?.closest('.scroll')?.scrollTo({top:0});
      if(action!=='change'){setMarks({});setRemember(null);setSaved(false);}
      if(action==='undo')setMsg('Undone. Project progress now matches the files.');
      if(action==='scan')setMsg('Files checked again. Make a new choice for this version.');
    }catch(e){setError(e.message);}
    finally{setBusy(false);}
  };
  const save=async()=>{
    setBusy(true);setError('');setMsg('');
    try{await post('remember',remember);setSaved(true);setMsg('Saved a dated observation to Memory.');}
    catch(e){setError(e.message);setMarks({});try{setData(await api('/desk'));}catch{}}
    finally{setBusy(false);setRemember(null);}
  };
  const receipt=item=><FileReceipt key={item.receipt_id} item={item} busy={busy} undo={(r,l)=>run('undo',{receipt_id:r.receipt_id,id:l.id})}/>;
  const feedback=<div aria-live="polite">{error && <div role="alert" className="error">{error} <button className="link" onClick={()=>window.location.reload()}>Reload</button></div>}{msg&&<p className="success">{msg}</p>}</div>;
  if(receipts) return <div className="page daily">
    <header className="day-title"><div><h1>Receipts<i>.</i></h1><p>File checks and your team decisions</p></div><button className="btn" onClick={()=>go('today')}>Home <Icon name="arrow"/></button></header>{feedback}
    <div className="day-columns"><div className="papers"><h2>Current sample</h2>{data?.history?.length?data.history.map(receipt):<p>Apply a choice in the rental sample to see its receipt.</p>}</div>
    <div className="papers"><h2>Team decisions</h2>{team.length?team.map(d=><article className="paper" key={d.id}><b>{d.question}</b><p>{d.result}</p><small>{d.answer} · {timeAgo(d.created)}</small></article>):<p>Answers from your brief appear here.</p>}</div></div></div>;
  if(!starting) return <div className="page daily"><h1>Try the rental sample<i>.</i></h1><p>Practice with a bill and an extra file. This creates a separate sample project on this computer.</p><button className="btn primary" onClick={()=>setStarting(true)}>Start sample</button></div>;
  if(!data) return <div className="page daily">{feedback}{!error&&'Checking sample files…'}</div>;
  const {page,bill,history,project}=data;
  const jobs=page.jobs,old=jobs.find(j=>j.kind==='date')?.coming;
  const sent=!!page.sent,latest=history[0],stopped=sent && latest?.lines.some(l=>l.status==='failed');
  const marked=Object.keys(marks).length;
  const heading=stopped?'Approval stopped':sent?'Your receipt':jobs.length?'Today':'All caught up';
  const prompt=stopped?'Review the updated file before creating a draft.':sent?'Check each result below.':jobs.length?'Choose what to do. Leave anything else blank.':'The sample folder has no open actions.';
  return <div className="page daily">
    <header className="day-title"><div><h1>{heading}<i>.</i></h1><p>{prompt}</p></div>
      <div className="row-gap"><button className="link" disabled={busy} onClick={()=>{if(confirm('Archive this sample and start fresh? Previous sample receipts stay in the archived folder.'))run('reset');}}>Start over</button>
      <button className="btn" disabled={busy} onClick={()=>run('scan')}>Check files again</button></div></header>
    <button className="resume" onClick={()=>go('projects')}><div><b>Maple St · Sample project</b><span>{project.doneCount} of 2 steps verified</span></div><strong>View project <Icon name="arrow" size={17}/></strong></button>
    {feedback}
    <div className="day-columns">
    <div className="papers">
      {bill.changed&&old&&<section className="paper amended" role="status"><h2>{stopped?'Your earlier Yes expired.':'The bill changed.'}</h2>
        <div className="compare"><div><small>Reviewed</small><b>{amount(old)}</b></div><div><small>File now</small><b>{amount(bill)}</b></div></div>
        <p>{stopped?'The old amount was blocked. No reminder was created.':sent?'No draft was requested. Review the current file.':'Apply your choices to see the old amount blocked, or check the files again.'}</p>
        {sent&&<button className="btn primary" disabled={busy} onClick={()=>run('scan')}>Review updated bill <Icon name="arrow" size={17}/></button>}</section>}
      {sent && latest ? receipt(latest) : jobs.map(j=><Job key={j.id} j={j} busy={busy} mark={marks[j.id]} setMark={v=>setMarks(m=>{const n={...m}; if(v)n[j.id]=v;else delete n[j.id];return n;})}/>)}
      {!sent&&!jobs.length&&latest&&receipt(latest)}
    </div>
    <aside className="papers">
    {!sent && jobs.length>0 && <section className="paper order"><h2>Your choices</h2>
      {jobs.map(j=><div className="check-row" key={j.id}><span>{title(j)}</span><b>{({yes:'Yes',no:'No'})[marks[j.id]]||'Open'}</b></div>)}
      <button className="btn primary big apply" disabled={!marked||busy} onClick={()=>run('apply',{page_id:page.id,answers:marks})}>{busy?'Checking…':'Apply choices'}</button>
      <small>No payments or calendar changes.</small></section>}
    {!sent && old && !bill.corrected && <section className="paper challenge"><h3>Try changing the bill</h3><p>Mark Yes on the reminder. Change the file, then apply your choices.</p>
      <button className="btn" disabled={busy||marks[jobs.find(j=>j.kind==='date').id]!=='yes'} onClick={()=>run('change',{page_id:page.id})}>Change sample bill</button></section>}
    {sent&&<section className="paper"><h2>Where you left off</h2><p>{project.left_off}</p>
      {data.drafts.map(d=><small key={d}>Outbox · {d}</small>)}<button className="btn primary apply" onClick={()=>go('receipts')}>All receipts <Icon name="arrow"/></button></section>}
    <section className="paper follow"><h3>Continue with the team</h3>
      {chief && <button className="link" onClick={()=>go('agents',{agentId:chief.id,text:'What happened to the water bill?'})}>Ask Chief for an update <Icon name="arrow" size={15}/></button>}
      {saved||data.saved?<button className="link" onClick={()=>go('memory',{tab:'list'})}>View saved fact</button>:
       remember?<><p>Save the sample bill of {amount(remember)} to Memory?</p><div className="row-gap"><button className="btn" disabled={busy} onClick={()=>setRemember(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Yes, save</button></div></>:
       old && !bill.changed && <button className="link" onClick={()=>setRemember({version:data.version,page_id:page.id,...old})}>Remember this bill <Icon name="arrow" size={15}/></button>}
      <small>This example runs offline using built-in rules.</small>
    </section>
    </aside></div>
  </div>;
}
