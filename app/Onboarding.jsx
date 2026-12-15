import React, { useEffect, useState } from 'react';
import { api, stream } from './api.js';
import { Icon, FitBadge, Avatar } from './ui.jsx';
import { useCases as baseUses } from '../server/rules.json';

const areas = {
  projects: 'Organize goals, milestones and next steps',
  coding: 'Plan a feature, a bug fix or a test',
  business: 'Track budgets, operations and follow-ups',
  writing: 'Outline a newsletter, proposal or update',
  research: 'Plan a comparison and collect sources',
  creative: 'Plan a design, video or story'
};
const workOptions = baseUses.map(u => ({ ...u, blurb: areas[u.id] || u.blurb }));



const STEPS = ['Welcome', 'Computer', 'Your work', 'Model fit', 'Engine', 'Your team'];

// A workspace only needs the user's interests. The optional model flow is
// kept separate so choosing a team never initiates a computer check.
export default function Onboarding({ state = {}, onDone }) {
  if (!state.sampleActive && !state.modelsEnabled) return <WorkspaceSetup state={state} onDone={onDone} />;
  return <AdvancedSetup state={state} onDone={onDone} />;
}

function WorkspaceSetup({ state, onDone }) {
  const [name, setName] = useState(state.userName || '');
  const [uses, setUses] = useState((state.uses || []).filter(id => workOptions.some(o => o.id === id)));
  const [review, setReview] = useState(false);
  const [current, setCurrent] = useState([]);
  useEffect(() => {
    let live = true;
    api('/agents').then(list => { if (live) setCurrent(list); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return <main className="onb setup-flow">
    <div className="onb-card">
      <div className="onb-body">
        {!review ? <div className="onb-pane">
          <h1>Set up your team<i>.</i></h1>
          <p className="lead">Flux adds the specialists you choose and keeps your existing team. Use Models to select an installed model for conversations.</p>
          <label className="field">
            <span>What should your team call you?</span>
            <input maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="First name (optional)" />
          </label>
          <Uses workspace useCases={workOptions} uses={uses} setUses={setUses} next={() => setReview(true)} back={() => onDone()} />
        </div> :
        <Team workspace current={current} name={name.trim()} uses={uses} rec={{useCases: workOptions}} model="" brainMode="practice" onDone={onDone} back={() => setReview(false)} />}
      </div>
    </div>
  </main>;
}

function AdvancedSetup({ state, onDone }) {
  const enabled = state.modelsEnabled === true;
  const [custom, setCustom] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [name, setName] = useState(state.userName || '');
  const [specs, setSpecs] = useState(null);
  const [uses, setUses] = useState(state.uses || []);
  const [rec, setRec] = useState(null);
  const [model, setModel] = useState('');
  const [brainMode, setBrainMode] = useState(enabled ? (state.brainMode === 'cloud' ? 'cloud' : 'local') : 'practice');
  const [engineReady, setEngineReady] = useState(false);

  const [retry, setRetry] = useState(0);
  const selected = step < 3 ? '' : uses.join(',');
  useEffect(() => {
    if (!custom || !specs) return;
    let active = true;
    setErr('');
    api(`/recommend?uses=${selected}`).then(r => {
      if (!active) return;
      setRec(r);
      if (enabled) setModel(m => m || r.main.tag);
    }).catch(e => { if (active) setErr(e.message); });
    return () => { active = false; };
  }, [custom, specs, selected, retry, enabled]);

  const next = () => setStep(s => s + 1);
  const back = () => setStep(s => Math.max(0, s - 1));
  const sample = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await api('/onboard', { method: 'POST', body: {
        uses: state.uses?.length ? state.uses : ['projects', 'business', 'writing'], userName: state.userName || '',
        mainModel: '', brainMode: 'practice', sample: true,
      } });
      await onDone('today');
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  if (!custom) return (
    <main className="sample-entry">
      <section className="sample-intro" aria-labelledby="sample-title">
        <div className="sample-copy">
          <h1 id="sample-title">Try Flux<span>.</span></h1>
          <p>Approve a reminder, then change the bill. Watch your team pause and ask again before saving the draft.</p>
          <div className="sample-actions">
            <button className="btn primary big" disabled={busy} onClick={sample}>{busy ? 'Opening…' : 'Try the sample'} <Icon name="arrow" /></button>
            <button className="btn big" disabled={busy} onClick={() => { setErr(''); setCustom(true); }}>Customize setup</button>
          </div>
          {err && <div className="error" role="alert">{err}</div>}
          <small>Sample files · Offline templates</small>
        </div>
        <aside className="sample-paper" aria-label="Example of a changed bill">
          <div className="sample-meta"><span>Rental folder</span><span>Example</span></div>
          <h2>Water bill</h2>
          <div className="sample-total"><span><small>Original</small><s>$42</s></span><Icon name="arrow" size={29} /><span><small>Updated</small><strong>$68</strong></span></div>
          <div className="sample-status"><Icon name="clock" size={18} /><b>Waiting for a new yes</b></div>
          <p>No payment or calendar change.</p>
        </aside>
      </section>
    </main>
  );

  return (
    <div className="onb setup-flow">
      <div className="onb-card">
        <div className="onb-steps">
          {STEPS.map((s, i) => (
            <div key={s} className={`onb-step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}>
              <span className="onb-num">{i < step ? <Icon name="check" size={12} stroke={3} /> : i + 1}</span>
              <span className="onb-label">{i === 4 && !enabled ? 'Practice' : s}</span>
            </div>
          ))}
        </div>
        <div className="onb-body">
          {err && <div className="error" role="alert">{err} <button className="link" onClick={() => setRetry(n => n + 1)}>Try again</button></div>}
          {!rec && step === 2 && !err && <div className="muted" role="status">Loading work options…</div>}
          {step === 0 && <Welcome back={enabled ? null : () => setCustom(false)} name={name} setName={setName} next={next} />}
          {step === 1 && <Scan specs={specs} setSpecs={setSpecs} tier={rec?.tier} next={next} back={back} />}
          {step === 2 && <Uses useCases={rec?.useCases || []} uses={uses} setUses={setUses} next={next} back={back} />}
          {step === 3 && rec && <Brain enabled={enabled} rec={rec} model={model} setModel={setModel} brainMode={brainMode} setBrainMode={setBrainMode} next={next} back={back} />}
          {step === 4 && !enabled && <Practice next={next} back={back} />}
          {step === 4 && enabled && <Engine model={model} setModel={setModel} rec={rec} ready={engineReady} setReady={setEngineReady} next={next} back={back} />}
          {step === 5 && <Team name={name.trim()} uses={uses} rec={rec} model={enabled ? model : ''} brainMode={brainMode} onDone={onDone} back={back} />}
        </div>
      </div>
    </div>
  );
}

function Welcome({ name, setName, next, back }) {
  return (
    <div className="onb-pane">
      <div className="hero-icon"><Icon name="spark" size={28} /></div>
      <h1>Set up your team<i>.</i></h1>
      <p className="lead">Check your computer’s capacity, choose the work you do and meet the teammates who can help.</p>
      <div className="promise">
        <div><Icon name="chip" /> Runs on your own computer</div>
        <div><Icon name="agents" /> Choose your specialists</div>
        <div><Icon name="check" /> Review each decision</div>
      </div>
      <label className="field">
        <span>What should your team call you?</span>
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="First name (optional)"
          onKeyDown={e => e.key === 'Enter' && next()} />
      </label>
      <div className="onb-actions">
        {back ? <button className="btn ghost" onClick={back}>Back</button> : <span />}
        <button className="btn primary big" onClick={next}>Check computer <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Scan({ specs, setSpecs, tier, next, back }) {
  const [shown, setShown] = useState(specs ? 5 : 0);
  const [err, setErr] = useState('');
  const scan = () => {
    setErr('');
    api('/system?fresh=1').then(setSpecs).catch(e => setErr(e.message));
  };
  useEffect(() => { if (!specs) scan(); }, []);
  useEffect(() => {
    if (!specs || shown >= 5) return;
    const t = setTimeout(() => setShown(s => s + 1), 210);
    return () => clearTimeout(t);
  }, [specs, shown]);

  const rows = specs ? [
    { icon: 'chip', label: 'Processor', value: `${specs.cpu.name}`, sub: `${specs.cpu.cores} cores` },
    { icon: 'memory', label: 'Memory', value: `${specs.ramGB} GB` },
    { icon: 'bolt', label: 'Graphics', value: specs.gpu.label, sub: specs.kind === 'gpu' ? `${specs.gpu.vramGB} GB for AI` : null },
    { icon: 'download', label: 'Free space', value: specs.disk ? `${specs.disk.freeGB} GB` : 'Unknown' },
  ] : [];

  return (
    <div className="onb-pane">
      <h2>Your computer</h2>
      {err && <div className="error" role="alert">{err} <button className="link" onClick={scan}>Try again</button></div>}
      <p className="muted">We compare your hardware with the model catalog. This check runs without AI.</p>
      <div className="scan">
        {[0, 1, 2, 3].map(i => {
          const r = rows[i];
          const done = r && shown > i;
          return (
            <div key={i} className={`scan-row ${done ? 'done' : ''}`}>
              <span className="scan-icon">{done ? <Icon name="check" size={16} stroke={2.6} /> : <span className="spinner" />}</span>
              <span className="scan-label">{r ? r.label : ['Processor', 'Memory', 'Graphics', 'Free space'][i]}</span>
              <span className="scan-value">{done ? <>{r.value}{r.sub && <small>{r.sub}</small>}</> : 'checking…'}</span>
            </div>
          );
        })}
      </div>
      {specs && shown >= 5 && tier && (
        <div className="tier-card">
          <div className="tier-name">{tier.name} tier</div>
          <div>{tier.summary}</div>
          <div className="muted small">Estimated capacity for AI models is {specs.budgetGB} GB.</div>
        </div>
      )}
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>Back</button>
        <button className="btn primary big" disabled={!specs || shown < 5} onClick={next}>Next <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Uses({ useCases, uses, setUses, next, back, workspace = false }) {
  const toggle = id => setUses(u => (u.includes(id) ? u.filter(x => x !== id) : [...u, id]));
  return (
    <div className="onb-pane">
      <h2>What do you want help with?</h2>
      <p className="muted">{workspace ? "Choose one or more areas. You can change these later in Team settings." : "Pick as many as you like. Each one gets its own specialist on your team."}</p>
      <div className="use-grid">
        {useCases.map(u => (
          <button key={u.id} aria-pressed={uses.includes(u.id)} className={`use ${uses.includes(u.id) ? 'on' : ''}`} onClick={() => toggle(u.id)}>
            <span className="use-check">{uses.includes(u.id) && <Icon name="check" size={14} stroke={3} />}</span>
            <span className="use-label">{u.label}</span>
            <span className="use-blurb">{u.blurb}</span>
          </button>
        ))}
      </div>
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>{workspace ? 'Cancel' : 'Back'}</button>
        <button className="btn primary big" disabled={!uses.length || !useCases.length} onClick={next}>{workspace ? 'Review team' : 'Next'} <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Brain({ enabled, rec, model, setModel, brainMode, setBrainMode, next, back }) {
  const [all, setAll] = useState(false);
  const chosen = rec.catalog.find(m => m.tag === model) || rec.main;
  const list = all ? rec.catalog : rec.catalog.filter(m => m.fit.level !== 'no');
  return (
    <div className="onb-pane">
      <h2>Model fit</h2>
      {!enabled && <p className="muted">These estimates show what could fit later. Downloads are off.</p>}
      <div className="brain-main">
        <div>
          <div className="eyebrow">{chosen.fit.level === 'no' ? 'Over the estimated limit' : chosen === rec.main || chosen.tag === rec.main.tag ? 'Suggested model' : enabled ? 'Selected model' : 'Preview only'}</div>
          <div className="brain-name">{chosen.name}</div>
          <div className="muted">{chosen.note} · {chosen.sizeGB} GB download</div>
        </div>
        <FitBadge fit={chosen.fit} />
      </div>
      <ul className="why">{rec.why.map((w, i) => <li key={i}>{!enabled && i === 2 ? 'The catalog ranks models by estimated memory use and type of work.' : w}</li>)}</ul>
      {rec.perUse.length > 0 && (
        <div className="per-use">
          {rec.perUse.map(p => (
            <div key={p.use} className="per-use-row"><span>{p.label}</span><span className="muted">{p.model.name}</span></div>
          ))}
        </div>
      )}
      <details className="pick" open={all}>
        <summary onClick={e => { e.preventDefault(); setAll(a => !a); }}>{all ? 'Hide other models' : enabled ? 'Pick a different model' : 'Compare other models'}</summary>
        {all && (
          <div className="model-list">
            {list.map(m => (
              <button key={m.tag} className={`model-row ${m.tag === chosen.tag ? 'on' : ''}`} disabled={m.fit.level === 'no'} onClick={() => setModel(m.tag)}>
                <span className="model-name">{m.name}<small>{m.sizeGB} GB · {m.params}</small></span>
                <FitBadge fit={m.fit} />
              </button>
            ))}
          </div>
        )}
      </details>
      <div className="mode-pick">
        <button disabled={!enabled} className={`mode ${brainMode === 'local' ? 'on' : ''}`} onClick={() => setBrainMode('local')}>
          <Icon name="chip" /> <b>Only this computer</b><span>Run a model on this computer.</span>
        </button>
        <button disabled={!enabled} className={`mode ${brainMode === 'cloud' ? 'on' : ''}`} onClick={() => setBrainMode('cloud')}>
          <Icon name="cloud" /> <b>Cloud first, local backup</b><span>Send requests to OpenRouter and use a local model if the cloud is unavailable.</span>
        </button>
      </div>
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>Back</button>
        <button className="btn primary big" onClick={() => { setModel(enabled ? chosen.tag : ''); next(); }}>Next <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Practice({ next, back }) {
  return (
    <div className="onb-pane">
      <h2>Practice mode</h2>
      <p className="lead">The examples use offline templates.</p>
      <div className="engine-box">
        <div className="status-line"><Icon name="projects" /> Try a project and follow a handoff between teammates.</div>
        <div className="status-line"><Icon name="check" /> Review the original file before you approve a draft.</div>
        <div className="status-line"><Icon name="memory" /> Search saved notes by keyword.</div>
      </div>
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>Back</button>
        <button className="btn primary big" onClick={next}>Meet the team <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Engine({ model, setModel, rec, ready, setReady, next, back }) {
  const [engine, setEngine] = useState(null);
  const [installed, setInstalled] = useState([]);
  const [pull, setPull] = useState(null);
  const [err, setErr] = useState('');

  const check = async () => {
    const r = await api('/models');
    setEngine(r.engine);
    setInstalled(r.installed.filter(m => m.canChat && !m.canEmbed));
    const has = r.installed.some(m => m.tag === model || m.tag === `${model}:latest`);
    setReady(has);
  };
  useEffect(() => { check(); }, [model]);

  const start = async () => { setErr(''); const r = await api('/engine/start', { method: 'POST' }); if (!r.running) setErr('It did not start. Open Ollama from your Start menu, then press Check again.'); check(); };

  const download = async () => {
    setErr('');
    setPull({ status: 'starting', pct: 0 });
    try {
      await stream('/models/pull', { tag: model }, ev => {
        if (ev.type === 'progress') setPull({ status: ev.status, pct: ev.total ? ev.completed / ev.total : null });
        if (ev.type === 'error') throw new Error(ev.error);
      });
      // The memory helper is small; grab it too so memory can search by meaning.
      setPull({ status: 'memory helper', pct: null });
      await stream('/models/pull', { tag: rec.embed.tag }, () => {}).catch(() => {});
      setPull(null);
      check();
    } catch (e) { setErr(e.message); setPull(null); }
  };

  const chosen = rec?.catalog.find(m => m.tag === model);
  return (
    <div className="onb-pane">
      <h2>The engine</h2>
      <p className="muted">Ollama is the free program that runs AI models on your computer. Your team talks to it.</p>
      {!engine && <div className="status-line"><span className="spinner" /> Looking for Ollama…</div>}
      {engine && !engine.running && !engine.installed && (
        <div className="engine-box">
          <div className="status-line bad"><Icon name="x" /> Ollama isn't installed yet.</div>
          <ol className="howto">
            <li>Download it from <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a> and run the installer.</li>
            <li>Come back here and press <b>Check again</b>.</li>
          </ol>
          <button className="btn" onClick={check}>Check again</button>
        </div>
      )}
      {engine && !engine.running && engine.installed && (
        <div className="engine-box">
          <div className="status-line warn"><Icon name="clock" /> Ollama is installed but not running.</div>
          <button className="btn primary" onClick={start}>Start Ollama</button>
        </div>
      )}
      {engine?.running && (
        <div className="engine-box">
          <div className="status-line good"><Icon name="check" /> Ollama is running (version {engine.version}).</div>
          {ready ? (
            <div className="status-line good"><Icon name="check" /> {chosen?.name || model} is ready.</div>
          ) : pull ? (
            <div className="pull">
              <div className="pull-top"><span>Downloading {pull.status === 'memory helper' ? 'the memory helper' : chosen?.name || model}</span><span>{pull.pct != null ? `${Math.round(pull.pct * 100)}%` : pull.status}</span></div>
              <div className="bar"><div className="bar-fill ok" style={{ width: `${(pull.pct || 0) * 100}%` }} /></div>
            </div>
          ) : (
            <button className="btn primary" onClick={download}><Icon name="download" /> Download {chosen?.name || model} ({chosen?.sizeGB} GB)</button>
          )}
          {installed.length > 0 && !ready && !pull && (
            <div className="have">
              <div className="eyebrow">Or use one you already have</div>
              {installed.map(m => (
                <button key={m.tag} className="model-row" onClick={() => setModel(m.tag)}>
                  <span className="model-name">{m.tag}<small>{m.sizeGB} GB · {m.params}</small></span>
                  <FitBadge fit={m.fit} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {err && <div className="error">{err}</div>}
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>Back</button>
        <button className="btn primary big" disabled={!ready} onClick={next}>Next <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

function Team({ name, uses, rec, model, brainMode, onDone, back, workspace = false, current = [] }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const preview = ['orchestrator', ...new Set(uses.map(u => rec.useCases.find(x => x.id === u)?.agent).filter(Boolean))];
  const members = [...current];
  for (const k of preview) {
    if (!members.some(a => k === 'orchestrator' ? a.is_orchestrator : a.slug === k)) {
      members.push({ ...TEAM_LOOK[k], slug: k, is_orchestrator: k === 'orchestrator' });
    }
  }
  const finish = async () => {
    setBusy(true);
    setErr('');
    try {
      await api('/onboard', { method: 'POST', body: { uses, mainModel: model, userName: name, brainMode, ...(workspace ? {workspace:true} : {}) } });
      await onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="onb-pane">
      <h2>Meet your team{name ? `, ${name}` : ''}</h2>
      <p className="muted">{workspace ? "Save your team to start sessions with these roles. Review proposed changes in Brief." : "Chief tracks your projects and brings in a specialist. You review decisions in Brief."}</p>
      {err && <div className="error" role="alert">{err}</div>}
      <div className="team-grid">
        {members.map(person => (
          <div key={person.id || person.slug} className={`team-card ${person.is_orchestrator ? 'lead' : ''}`}>
            <Avatar agent={person} size={40} />
            <div><b>{person.name}</b><div className="muted small">{person.role}</div></div>
          </div>
        ))}
      </div>
      <div className="onb-actions">
        <button className="btn ghost" onClick={back}>Back</button>
        <button className="btn primary big" disabled={busy} onClick={finish}>{busy ? 'Saving…' : workspace ? 'Save team' : 'Open Flux'} <Icon name="arrow" /></button>
      </div>
    </div>
  );
}

const TEAM_LOOK = {
  orchestrator: { name: 'Chief', role: 'Chief of staff', color: '#2563eb' },
  planner: { name: 'Planner', role: 'Projects and planning', color: '#0d9488' },
  writer: { name: 'Writer', role: 'Writing and email', color: '#7c3aed' },
  coder: { name: 'Coder', role: 'Coding and building', color: '#0891b2' },
  researcher: { name: 'Researcher', role: 'Research', color: '#4f46e5' },
  operator: { name: 'Operator', role: 'Business and money', color: '#059669' },
  creative: { name: 'Muse', role: 'Creative', color: '#db2777' },
};
