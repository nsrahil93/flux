import React, { useEffect, useState } from 'react';
import { api, timeAgo } from './api.js';
import { Icon, Empty, Progress } from './ui.jsx';

export default function Projects({ go, initialProject }) {
  const [projects, setProjects] = useState([]);
  const [open, setOpen] = useState(initialProject);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [chief, setChief] = useState(null);

  const load = () => api('/projects').then(list => { setProjects(list); if (!list.some(p=>p.id===open)) setOpen(list[0]?.id??null); });
  useEffect(() => { load(); api('/agents').then(a => setChief(a.find(x => x.is_orchestrator))); }, []);

  const create = async () => {
    const { id } = await api('/projects', { method: 'POST', body: { name: name.trim(), goal: goal.trim() } });
    setName(''); setGoal(''); setAdding(false); setOpen(id); api("/projects").then(setProjects);
  };

  const current = projects.find(p => p.id === open);
  return (
    <div className="page projects">
      <header className="masthead"><h1>Projects<i>.</i></h1><span className="edition">{projects.length} project{projects.length === 1 ? '' : 's'}</span></header>
      <div className="proj-list">
        <div className="section-head tight"><h2>Your projects</h2><button className="btn small" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> New</button></div>
        {adding && (
          <div className="card new-proj">
            <input autoFocus placeholder="Project name" value={name} onChange={e => setName(e.target.value)} />
            <input placeholder="Goal (optional)" value={goal} onChange={e => setGoal(e.target.value)} onKeyDown={e => e.key === 'Enter' && name.trim() && create()} />
            <div className="row-gap"><button className="btn ghost small" onClick={() => setAdding(false)}>Cancel</button><button className="btn primary small" disabled={!name.trim()} onClick={create}>Create</button></div>
          </div>
        )}
        {projects.length === 0 && !adding && <Empty icon="projects" title="No projects yet">Choose New to save a goal, then start a session for it.</Empty>}
        {projects.map(p => (
          <button key={p.id} className={`proj-item ${p.id === open ? 'on' : ''} ${p.status !== 'active' ? 'dim' : ''}`} onClick={() => setOpen(p.id)}>
            <div className="proj-item-top"><b>{p.name}</b><span className="muted small">{p.doneCount}/{p.steps.length}</span></div>
            {p.next && <div className="muted small ellip">Next: {p.next.text}</div>}
            <Progress value={p.steps.length ? p.doneCount / p.steps.length : 0} />
          </button>
        ))}
      </div>
      {current?.managed ? <div className="proj-detail">
        <h1>{current.name}</h1><p>{current.goal}</p>
        <p className="resume">{current.left_off}</p>
        <h2>Verified steps</h2>
        <p className="muted">These update from receipts when you apply or undo a choice.</p>
        <Progress value={current.doneCount/current.steps.length}/>
        <ul className="steps">{current.steps.map(s=><li key={s.id}><b>{s.done?'✓ Done':'Open'}</b> {s.text}</li>)}</ul>
        <div className="row-gap"><button className="btn primary" onClick={()=>go('today')}>Review files</button>
        {chief&&<button className="btn" onClick={()=>go('agents',{agentId:chief.id,text:'Where did I leave off on the sample project?'})}>Ask Chief for an update</button>}</div>
      </div> : current ? <Project key={current.id} p={current} reload={load} chief={chief} go={go} onDeleted={() => { setOpen(null); load(); }} /> : <div className="proj-detail"><Empty title={adding ? 'Name your project' : projects.length ? 'Pick a project' : 'Start with a goal'}>{adding ? 'You can add steps after creating it.' : projects.length ? 'Choose a project to view its notes and steps.' : 'Plan your next task in a session or make an empty project here.'}</Empty>{!projects.length && !adding && <button className="btn primary" onClick={() => window.yesGo('home', {})}>Start session <Icon name="arrow" size={15} /></button>}</div>}
    </div>
  );
}

function Project({ p, reload, chief, go, onDeleted }) {
  const [step, setStep] = useState('');
  const [leftOff, setLeftOff] = useState(p.left_off || '');
  const [goal, setGoal] = useState(p.goal || '');

  const addStep = async () => { if (!step.trim()) return; await api(`/projects/${p.id}/steps`, { method: 'POST', body: { text: step.trim() } }); setStep(''); reload(); };
  const toggle = async s => { await api(`/steps/${s.id}`, { method: 'PUT', body: { done: !s.done } }); reload(); };
  const delStep = async s => { await api(`/steps/${s.id}`, { method: 'DELETE' }); reload(); };
  const save = async fields => { await api(`/projects/${p.id}`, { method: 'PUT', body: fields }); reload(); };
  const remove = async () => { if (!confirm(`Delete "${p.name}" and its steps?`)) return; await api(`/projects/${p.id}`, { method: 'DELETE' }); onDeleted(); };

  return (
    <div className="proj-detail">
      <div className="proj-head">
        <div>
          <h1>{p.name}</h1>
          <div className="muted small">Started {timeAgo(p.created)} · updated {timeAgo(p.updated)}</div>
        </div>
        <div className="row-gap">
          <button className="btn primary" onClick={() => window.yesGo('home', { projectId: p.id })}>Start session <Icon name="arrow" size={15} /></button>
          {chief && <button className="btn" onClick={() => go('agents', { agentId: chief.id, text: `Where did I leave off on the project "${p.name}"?` })}><Icon name="agents" /> Offline update</button>}
          <select aria-label="Project status" value={p.status} onChange={e => save({ status: e.target.value })}>
            <option value="active">Active</option><option value="paused">Paused</option><option value="done">Done</option>
          </select>
          <button className="icon-btn" title="Delete project" onClick={remove}><Icon name="trash" /></button>
        </div>
      </div>

      <label className="field"><span>Goal</span>
        <input value={goal} onChange={e => setGoal(e.target.value)} onBlur={() => goal !== (p.goal || '') && save({ goal })} placeholder="What done looks like" />
      </label>
      <label className="field"><span>Where I left off</span>
        <textarea rows={2} value={leftOff} onChange={e => setLeftOff(e.target.value)} onBlur={() => leftOff !== (p.left_off || '') && save({ left_off: leftOff })} placeholder="Write a note to pick up next time." />
      </label>

      <div className="section-head"><h2>Steps</h2><span className="muted small">{p.doneCount} of {p.steps.length} done</span></div>
      <Progress value={p.steps.length ? p.doneCount / p.steps.length : 0} />
      <ul className="steps">
        {p.steps.map(s => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <button className="check" aria-label={s.done?"Reopen step":"Complete step"} onClick={() => toggle(s)}>{s.done ? <Icon name="check" size={14} stroke={3} /> : null}</button>
            <span className="step-text">{s.text}</span>
            <button className="icon-btn faint" aria-label="Remove step" onClick={() => delStep(s)}><Icon name="x" size={14} /></button>
          </li>
        ))}
      </ul>
      <div className="add-step">
        <input value={step} onChange={e => setStep(e.target.value)} onKeyDown={e => e.key === 'Enter' && addStep()} placeholder="Add a step…" />
        <button aria-label="Add step" className="btn" onClick={addStep} disabled={!step.trim()}><Icon name="plus" /></button>
      </div>
    </div>
  );
}
