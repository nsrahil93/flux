import React, { useEffect, useState } from 'react';
import { api, timeAgo, awayText } from './api.js';
import { Icon, Avatar, Gauge, Empty, Progress, Markdown } from './ui.jsx';

export default function Home({ state, go, count }) {
  const [brief, setBrief] = useState(null);
  const [decisions, setDecisions] = useState([]);
  const [agents, setAgents] = useState([]);
  const [ask, setAsk] = useState('');

  const load = () => {
    api('/decisions').then(d=>{ setDecisions(d); count(d.length); });
    api('/agents').then(setAgents);
  };
  useEffect(() => {
    api('/brief').then(b => { setBrief(b); api('/seen', { method: 'POST' }); });
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  const chief = agents.find(a => a.is_orchestrator);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const send = () => { if (ask.trim() && chief) go('agents', { agentId: chief.id, text: ask.trim() }); };

  return (
    <div className="page home">
      <header className="home-head">
        <div>
          <h1>{hello}{state.userName ? `, ${state.userName}` : ''}<i>.</i></h1>
          <p className="muted">
            {decisions.length ? `${decisions.length} thing${decisions.length > 1 ? 's' : ''} need${decisions.length > 1 ? '' : 's'} you.` : 'No team questions are waiting.'}
            {brief?.away > 30 * 60000 && ` You were away ${awayText(brief.away)}.`}
          </p>
        </div>
      </header>

      {state.sampleActive && <button className="resume" onClick={()=>go('today')}><b>Continue the example</b>Open Home <Icon name="arrow" size={17}/></button>}
      <div className="brief-tools"><span>Ask Chief · Offline templates</span><button className="link" onClick={() => window.yesGo('home', chief ? {agentId: chief.id} : {})}>Start session <Icon name="arrow" size={14} /></button></div>
      <div className="ask-bar">
        {chief && <Avatar agent={chief} size={30} />}
        <input value={ask} onChange={e => setAsk(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()}
          aria-label="Ask Chief" placeholder={state.modelsEnabled ? "Ask Chief about a project…" : "Try “Start a project to plan a workshop”"} />
        <button className="btn primary" aria-label="Send to Chief using offline templates" onClick={send} disabled={!ask.trim() || !chief}><Icon name="send" /></button>
      </div>

      <div className="home-grid">
        <section className="col-main">
          <div className="section-head"><h2>Needs you</h2><button className="link" onClick={() => go('receipts')}>Receipts</button></div>
          {decisions.length === 0 ? (
            <Empty icon="check" title="All clear">When your team needs a decision, it lands here as a simple yes or no.</Empty>
          ) : (
            <div className="decisions">{decisions.map(d => <Decision key={d.version} d={d} onDone={load} />)}</div>
          )}

          <div className="section-head"><h2>Where you left off</h2><button className="link" onClick={() => go('projects')}>All projects</button></div>
          {brief && brief.projects.length === 0 ? (
            <Empty icon="projects" title="No projects yet">Tell Chief what you're working on and it will set one up with steps.</Empty>
          ) : (
            <div className="leftoff">
              {brief?.projects.map(p => (
                <button key={p.id} className="leftoff-card" onClick={() => go('projects',{projectId:p.id})}>
                  <div className="leftoff-name">{p.name}</div>
                  {p.left_off && <div className="leftoff-text">{p.left_off}</div>}
                  {p.next && <div className="leftoff-next"><Icon name="arrow" size={14} /> Next: {p.next}</div>}
                  <Progress value={p.progress} />
                </button>
              ))}
            </div>
          )}

          {brief?.happened?.length > 0 && (
            <>
              <div className="section-head"><h2>While you were away</h2></div>
              <ul className="activity">
                {brief.happened.map(a => <li key={a.id}><span>{a.text}</span><span className="muted small">{timeAgo(a.created)}</span></li>)}
              </ul>
            </>
          )}
        </section>

        <aside className="col-side">
          <SystemDisclosure />
          <div className="card">
            <div className="section-head tight"><h3>Your team</h3><button className="link" onClick={() => go('agents')}>Open</button></div>
            <div className="team-list">
              {agents.map(a => (
                <button key={a.id} className="team-row" onClick={() => go('agents', { agentId: a.id })}>
                  <Avatar agent={a} size={28} />
                  <span><b>{a.name}</b><small>{a.role}</small></span>
                </button>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function SystemDisclosure() {
  const [shown, setShown] = useState(false);
  return <details className="system-check" onToggle={e => setShown(e.currentTarget.open)}>
    <summary>Computer usage</summary>
    {shown && <SystemCard />}
  </details>;
}

function Decision({ d, onDone }) {
  const [explain, setExplain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err,setErr]=useState('');
  const answer = async a => {
    setBusy(true);
    try { await api(`/decisions/${d.id}/answer`,{method:'POST',body:{answer:a,version:d.version}}); onDone(); }
    catch(e){setErr(e.message);}
    finally{setBusy(false);}
  };
  const remind = async () => {
    setBusy(true);
    try { setExplain((await api(`/decisions/${d.id}/explain`, { method: 'POST' })).text); }
    catch (e) { setExplain(`Couldn't explain: ${e.message}`); }
    setBusy(false);
  };
  return (
    <div className="decision">
      <div className="decision-top">
        {d.agent && <Avatar agent={d.agent} size={26} />}
        <div className="decision-q">{d.question}</div>
      </div>
      {d.context && <div className="decision-ctx">{d.context}</div>}
      {explain && <div className="decision-explain"><Markdown text={explain} /></div>}
      {d.stale && <p className="error">This source changed. Decline this version and request a new proposal.</p>}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="decision-actions">
        <button className="btn yes" disabled={busy||d.stale} onClick={() => answer('yes')}><Icon name="check" /> Yes</button>
        <button className="btn no" disabled={busy} onClick={() => answer('no')}><Icon name="x" /> No</button>
        <button className="btn ghost" disabled={busy} onClick={() => answer('later')}><Icon name="clock" /> Later · 4h</button>
        {!explain && <button className="btn ghost" disabled={busy} onClick={remind}><Icon name="help" /> {busy ? 'Thinking…' : 'Why am I seeing this?'}</button>}
      </div>
    </div>
  );
}

// Live machine health, plus plain-language tips made by rules (no AI).
export function SystemCard() {
  const [specs, setSpecs] = useState(null);
  const [live, setLive] = useState(null);
  useEffect(() => {
    api('/system').then(setSpecs);
    const tick = () => api('/system/live').then(setLive).catch(() => {});
    tick();
    const t = setInterval(tick, 2500);
    return () => clearInterval(t);
  }, []);

  const tips = [];
  if (live) {
    if (live.ramUsedGB / live.ramGB > 0.9) tips.push('Memory is almost full. Close some apps before running a big model.');
    if (live.cpu > 90) tips.push('Processor is maxed out. Replies may slow down.');
    if (live.vramGB && live.vramUsedGB / live.vramGB > 0.92) tips.push('Graphics memory is nearly full.');
    if (live.tempC && live.tempC > 85) tips.push('Running hot. Check your fans.');
  }
  if (specs?.disk && specs.disk.freeGB < 30) tips.push(`Only ${specs.disk.freeGB} GB free. Models take space.`);

  return (
    <div className="card system">
      <div className="section-head tight"><h3>Your machine</h3><span className="muted small">{specs ? `${specs.budgetGB} GB for AI` : ''}</span></div>
      {specs && <div className="sys-line">{specs.gpu.label}<br /><span className="muted small">{specs.cpu.name} · {specs.ramGB} GB memory</span></div>}
      <Gauge label="Processor" value={live?.cpu} />
      <Gauge label="Memory" value={live?.ramUsedGB} max={live?.ramGB || 1} unit="GB" detail={live ? `of ${live.ramGB} GB` : null} />
      {live?.vramGB != null && <Gauge label="Graphics memory" value={live.vramUsedGB} max={live.vramGB} unit="GB" detail={`of ${live.vramGB} GB`} />}
      {live?.gpu != null && <Gauge label="Graphics load" value={live.gpu} />}
      <div className="tips">
        {tips.length ? tips.map((t, i) => <div key={i} className="tip warn">{t}</div>) : <div className="tip ok"><Icon name="check" size={14} /> {live ? 'No warnings from this check.' : 'Waiting for measurements…'}</div>}
      </div>
    </div>
  );
}
