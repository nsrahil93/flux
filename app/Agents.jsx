import React, { useEffect, useRef, useState } from 'react';
import { api, stream, timeAgo } from './api.js';
import { Icon, Avatar, Markdown, MadeNote, Empty } from './ui.jsx';

const COLORS = ['#2563eb', '#0d9488', '#7c3aed', '#0891b2', '#4f46e5', '#059669', '#db2777', '#475569'];

export default function Agents({ state, go, openAgent, setOpenAgent, pendingText, clearPending }) {
  const [agents, setAgents] = useState([]);
  const [editing, setEditing] = useState(null);

  const [loadError, setLoadError] = useState('');
  const load = (selected = openAgent) => api('/agents').then(list => {
    setAgents(list);
    if (!list.some(a => a.id === selected)) setOpenAgent(list[0]?.id || null);
    else setOpenAgent(selected);
    setLoadError('');
  }).catch(e => setLoadError(e.message));
  useEffect(() => { load(); }, []);

  const current = agents.find(a => a.id === openAgent);
  return (
    <div className="page agents">
      <header className="masthead"><h1>Team<i>.</i></h1><span className="edition">{agents.length} teammate{agents.length === 1 ? '' : 's'}</span></header>
      <div className="agent-list">
        <div className="section-head tight"><h2>Teammates</h2>
          <button className="btn small" onClick={() => setEditing({ name: '', role: '', persona: '', color: COLORS[agents.length % COLORS.length], model: 'auto' })}><Icon name="plus" size={14} /> Add</button>
        </div>
        {loadError && <div className="error" role="alert">{loadError} <button className="link" onClick={() => load()}>Try again</button></div>}
        {agents.map(a => (
          <button key={a.id} className={`agent-item ${a.id === openAgent ? 'on' : ''}`} onClick={() => setOpenAgent(a.id)}>
            <Avatar agent={a} size={34} />
            <span className="agent-meta"><b>{a.name}{a.is_orchestrator ? <span className="tag">lead</span> : null}</b><small>{a.role}</small></span>
          </button>
        ))}
      </div>
      {current ? (
        <Chat go={go} sampleActive={state.sampleActive} practice={state.modelsEnabled !== true} key={current.id} agent={current} agents={agents} onEdit={() => setEditing(current)}
          pendingText={pendingText} clearPending={clearPending} />
      ) : <div className="chat"><Empty title="Pick a teammate" /></div>}
      {editing && <AgentEditor agent={editing} state={state} onClose={() => setEditing(null)}
        onSaved={a => { setEditing(null); load(a?.id); }}
        onDeleted={() => { setEditing(null); load(null); }} />}
    </div>
  );
}

function Chat({ agent, agents, go, sampleActive, practice, onEdit, pendingText, clearPending }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const scroller = useRef(null);
  const input = useRef(null);
  const sentPending = useRef(false);

  // Load the history first; a message handed over from Home is sent only after that.
  useEffect(() => {
    let live = true;
    api(`/agents/${agent.id}/messages`).then(list => {
      if (!live) return;
      setMessages(list);
      if (pendingText && !sentPending.current) { sentPending.current = true; clearPending(); send(pendingText); }
    }).catch(e => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [agent.id]);
  useEffect(() => { scroller.current?.scrollTo(0, scroller.current.scrollHeight); }, [messages]);

  const send = async (raw = text) => {
    const msg = raw.trim();
    if (!msg || busy) return;
    setText(''); setErr(''); setBusy(true);
    setMessages(m => [...m, { id: `u${Date.now()}`, who: 'user', text: msg }, { id: 'live', who: 'agent', text: '', live: true }]);
    const patch = (id, fn) => setMessages(m => m.map(x => (x.id === id ? fn(x) : x)));
    try {
      await stream(`/agents/${agent.id}/chat`, { text: msg }, ev => {
        if (ev.type === 'token') patch('live', x => ({ ...x, text: x.text + ev.text }));
        if (ev.type === 'handoff') setMessages(m => [...m, { id: `h${ev.agent.id}`, who: 'agent', text: '', live: true, meta: { from: ev.agent, task: ev.task } }]);
        if (ev.type === 'handoff-token') patch(`h${ev.agentId}`, x => ({ ...x, text: x.text + ev.text }));
        if (ev.type === 'handoff-done') patch(`h${ev.agentId}`, x => ({ ...x, id: `hd${Date.now()}${ev.agentId}`, live: false, meta: { ...x.meta, made: ev.made } }));
        if (ev.type === 'done') patch('live', x => ({ ...x, id: `a${Date.now()}`, live: false, meta: { used: ev.used, made: ev.made } }));
        if (ev.type === 'error') throw new Error(ev.error);
      });
    } catch (e) {
      setErr(e.message);
      setMessages(m => m.filter(x => !(x.live && !x.text)));
    }
    setBusy(false);
    api('/decisions').then(rows => window.dispatchEvent(new CustomEvent('studio-decisions', { detail: rows.length }))).catch(() => {});
  };

  const clear = async () => {
    if (!confirm(`Permanently erase the chat with ${agent.name}? Memory and projects stay.`)) return;
    try { await api(`/agents/${agent.id}/messages`, { method: 'DELETE', body: {} }); }
    catch (e) { setErr(e.message); return; }
    setMessages([]);
  };

  const starters = practice
    ? (agent.is_orchestrator
      ? ['Start a project to build a website', 'What should I focus on today?', 'Remember that I prefer short updates']
      : ['Start a project to draft a newsletter', 'Show my memory', 'What is my next step?'])
    : agent.is_orchestrator
    ? ['Here is what I am working on right now…', 'What should I focus on today?', 'Start a project for me', 'What do you remember about me?']
    : ['What can you help me with?', 'Here is a task for you…'];

  return (
    <div className="chat">
      <div className="chat-head">
        <Avatar agent={agent} size={38} />
        <div className="chat-title"><b>{agent.name}</b><small>{agent.role}{practice && ' · Offline templates'}{!practice && agent.model && agent.model !== 'auto' ? ` · ${agent.model.replace(/^ollama:/, '')}` : ''}</small></div>
        <div className="chat-tools">
          <button className="btn small" disabled={busy} onClick={() => window.yesGo('home', { agentId: agent.id })}>Start session <Icon name="arrow" size={15} /></button>
          <button className="icon-btn" disabled={busy} title="Clear chat" onClick={clear}><Icon name="trash" /></button>
          <button className="icon-btn" disabled={busy} title="Edit" onClick={onEdit}><Icon name="edit" /></button>
        </div>
      </div>
      {practice && <div className="preview-note"><Icon name="chip" size={16} /> This chat uses offline templates. Use Models to select an installed model for conversations.</div>}
      <div className="chat-scroll" ref={scroller} role="log" aria-label="Conversation">
        {messages.length === 0 && (
          <div className="chat-empty">
            <Avatar agent={agent} size={54} />
            <p>{practice ? (agent.is_orchestrator ? 'Give me a goal for a three-step plan, or ask where a project stands.' : 'Give me a goal to plan or ask about a note you saved.') : agent.is_orchestrator ? 'Tell me what you have going on. I will set up projects, keep track of where you are, and pull in the team when needed.' : `I'm ${agent.name}. ${agent.role}.`}</p>
            <div className="starters">{starters.map(s => <button key={s} className="chip" onClick={() => { setText(s); input.current?.focus(); }}>{s}</button>)}</div>
          </div>
        )}
        {messages.map(m => <Bubble sampleActive={sampleActive} go={go} key={m.id} m={m} agent={agent} agents={agents} />)}
      </div>
      {err && <div className="error">{err}</div>}
      <div className="composer">
        <textarea ref={input} aria-label={`Message ${agent.name}`} value={text} rows={1} onChange={e => setText(e.target.value)} placeholder={practice ? 'Plan a project, check progress or save a note…' : `Message ${agent.name}…`}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <button className="btn primary" aria-label="Send message" disabled={busy || !text.trim()} onClick={() => send()}>{busy ? <span className="spinner light" /> : <Icon name="send" />}</button>
      </div>
    </div>
  );
}

function Bubble({ m, agent, agents, go, sampleActive }) {
  if (m.who === 'user') return <div className="bubble user"><div className="bubble-body">{m.text}</div></div>;
  // The server also strips these instructions when saving history. Keep
  // partial model tags out of the streaming view, including handoffs.
  const visible = m.text.replace(/\[\[(decision|remember|step|done|leftoff|project|ask):[\s\S]*?(?:\]\]|$)/gi, '').trim();
  const made = m.meta?.made;
  const refersToSample = sampleActive && /\b(sample (?:rental|bill|on)|water bill|rental paperwork)\b/i.test(visible);
  const from = m.meta?.from;
  const who = from ? (agents.find(a => a.id === from.id) || from) : agent;
  return (
    <div className={`bubble agent ${from ? 'handoff' : ''}`}>
      <Avatar agent={who} size={28} />
      <div className="bubble-col">
        {from && <div className="handoff-label">{who.name} picked this up{m.meta?.task ? `: ${m.meta.task}` : ''}</div>}
        <div className="bubble-body">
          {visible ? <Markdown text={visible} /> : m.live ? <span className="typing"><i /><i /><i /></span> : 'See the update below.'}
        </div>
        <MadeNote made={made} />
        {go && (made?.decisions > 0 || made?.projects > 0 || refersToSample) && (
          <div className="row-gap chat-links">
            {made?.decisions > 0 && <button className="btn small" onClick={() => go('home')}>Review in Brief</button>}
            {refersToSample && !made?.projects && <button className="btn small" onClick={() => go('today')}>Open sample bill</button>}
            {made?.projects > 0 && <button className="btn small" onClick={() => go('projects',{projectId:made.projectId})}>Open Projects</button>}
          </div>
        )}
        {m.created && <div className="bubble-time">{timeAgo(m.created)}</div>}
      </div>
    </div>
  );
}

function AgentEditor({ agent, state, onClose, onSaved, onDeleted }) {
  const [f, setF] = useState(agent);
  const [models, setModels] = useState([]);
  const [err, setErr] = useState('');
  const enabled = state.modelsEnabled === true;
  useEffect(() => { if (enabled) api('/models').then(r => setModels(r.installed)).catch(e => setErr(e.message)); }, [enabled]);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const body = { name: f.name.trim(), role: f.role, persona: f.persona, color: f.color };
    if (enabled) body.model = f.model;
    try {
      const saved = f.id ? await api(`/agents/${f.id}`, { method: 'PUT', body }) : await api('/agents', { method: 'POST', body });
      onSaved(saved);
    } catch (e) { setErr(e.message); }
  };
  const remove = async () => {
    if (!confirm(`Remove ${f.name} and permanently erase this teammate’s chat?`)) return;
    try { await api(`/agents/${f.id}`, { method: 'DELETE', body: {} }); }
    catch (e) { setErr(e.message); return; }
    onDeleted();
  };
  const isCloud = f.model?.startsWith('openrouter:');
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="teammate-title" onKeyDown={e => { if (e.key === 'Escape') onClose(); }} onClick={e => e.stopPropagation()}>
        <h2 id="teammate-title">{f.id ? `Edit ${agent.name}` : 'New teammate'}</h2>
        <label className="field"><span>Name</span><input autoFocus value={f.name} onChange={set('name')} placeholder="e.g. Inbox" /></label>
        <label className="field"><span>Job</span><input value={f.role} onChange={set('role')} placeholder="e.g. Sorts my email and drafts replies" /></label>
        <label className="field"><span>Personality and instructions{!enabled && ' · Not used by offline templates'}</span>
          <textarea rows={5} value={f.persona} onChange={set('persona')} placeholder="How it talks, what it focuses on, what it should always or never do." />
        </label>
        <div className="field"><span>Color</span>
          <div className="swatches">{COLORS.map(c => <button key={c} aria-label={`Choose color ${c}`} aria-pressed={f.color === c} className={`swatch ${f.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setF({ ...f, color: c })} />)}</div>
        </div>
        <label className="field"><span>Team chat</span>
          <select disabled={!enabled} value={!enabled ? 'off' : isCloud ? 'cloud' : f.model} onChange={e => setF({ ...f, model: e.target.value === 'cloud' ? `openrouter:${state.openrouterModel}` : e.target.value })}>
            {!enabled && <option value="off">Offline templates</option>}
            <option value="auto">Same as the team ({state.brainMode === 'cloud' ? 'cloud first' : state.mainModel})</option>
            {models.map(m => <option key={m.tag} value={`ollama:${m.tag}`}>Local: {m.tag}</option>)}
            <option value="cloud">Cloud (OpenRouter model)</option>
          </select>
        </label>
        {enabled && isCloud && <label className="field"><span>OpenRouter model</span><input value={f.model.slice(11)} onChange={e => setF({ ...f, model: `openrouter:${e.target.value}` })} /></label>}
        {err && <div className="error" role="alert">{err}</div>}
        <div className="modal-actions">
          {f.id && !f.is_orchestrator ? <button className="btn danger" onClick={remove}>Remove</button> : <span />}
          <div className="row-gap">
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={!f.name.trim()} onClick={save}>Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}
