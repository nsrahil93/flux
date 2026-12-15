import React, { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';

import Onboarding from './Onboarding.jsx';
import Home from './Home.jsx';
import Agents from './Agents.jsx';
import Projects from './Projects.jsx';
import Models from './Models.jsx';
import Memory from './Memory.jsx';
import Settings from './Settings.jsx';

import Today from './Today.jsx';

// The page owns navigation. Brief is the team overview, Home starts a session.
const routes = { home: 'brief', today: 'home', settings: 'preferences', models: 'catalog', memory: 'map' };
function go(page, opts = {}) {
  window.yesGo(routes[page] || page, opts);
}
function count(n) {
  window.dispatchEvent(new CustomEvent('studio-decisions', { detail: n }));
}

export default function App({ view, opts }) {
  const [state, setState] = useState(null);
  const [openAgent, setOpenAgent] = useState(opts.agentId || null);
  const [pendingText, setPendingText] = useState(opts.text || '');
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    return api('/state').then(setState).catch(e => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <div className="boot" role="alert">{error}<button className="btn" onClick={load}>Try again</button></div>;
  if (!state) return <div className="boot" role="status">Opening…</div>;

  return (
    <div className="shell studio">
      <section className="main">
        {view === 'setup' && <Onboarding state={state} onDone={dest => dest ? go(dest) : window.yesGo('home', {})} />}
        {(view === 'receipts' || (view === 'exercise' && state.sampleActive)) && <Today go={go} state={state} receipts={view === 'receipts'} refreshState={load} />}
        {view === 'practice' && state.sampleActive && <div className="lab"><div className="practice-caption">Extra practice · Two properties in this browser. These examples have separate receipts.</div><iframe title="Two-property practice" src="/practice" /></div>}
        {view === 'brief' && <Home count={count} state={state} go={go} />}
        {view === 'agents' && <Agents go={go} state={state} openAgent={openAgent} setOpenAgent={setOpenAgent} pendingText={pendingText} clearPending={() => setPendingText('')} />}
        {view === 'projects' && <Projects initialProject={opts.projectId ?? null} go={go} />}
        {view === 'map' && <Memory initialView={opts.tab} />}
        {view === 'catalog' && <Models state={state} reload={load} />}
        {view === 'preferences' && <Settings state={state} reload={load} go={go} />}
      </section>
    </div>
  );
}
