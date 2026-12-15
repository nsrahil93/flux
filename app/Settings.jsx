import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

export default function Settings({ state, reload, go }) {
  const [f, setF] = useState({ userName: state.userName, brainMode: state.brainMode, openrouterModel: state.openrouterModel, embedModel: state.embedModel });
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);
  const [models, setModels] = useState([]);
  const enabled = state.modelsEnabled === true;
  const [err, setErr] = useState('');
  useEffect(() => { if (enabled) api('/models').then(r => setModels(r.installed)).catch(e => setErr(e.message)); }, [enabled]);

  const save = async () => {
    setErr('');
    const body = enabled ? { ...f } : { userName: f.userName.trim() };
    if (enabled && key.trim()) body.openrouterKey = key.trim();
    try { await api('/settings', { method: 'POST', body }); }
    catch (e) { setErr(e.message); return; }
    setKey(''); setSaved(true); setTimeout(() => setSaved(false), 1800);
    reload();
  };
  const rerun = () => go('setup');

  return (
    <div className="page settings">
      <h1>Team settings<i>.</i></h1>
      <div className="card form">
        <label className="field"><span>Your name</span><input value={f.userName} onChange={e => setF({ ...f, userName: e.target.value })} /></label>

        {!enabled && <div className="preview-note"><Icon name="chip" /> Team chat uses offline templates. Choose providers for live runs in Conversation. Use Models to enable installed local models.</div>}
        {!enabled && <div className="row-gap"><button className="btn" onClick={() => window.yesGo('home', {})}>Start session <Icon name="arrow" size={15} /></button><button className="link" onClick={() => window.yesGo('models')}>Manage models</button></div>}
        <details className="model-settings" open={enabled}>
        <summary>{enabled ? 'Team model settings' : 'Legacy team settings · Disabled'}</summary>
        <fieldset className="model-options" disabled={!enabled}>
        <div className="field"><span>Team model options</span>
          <div className="mode-pick">
            <button className={`mode ${f.brainMode === 'local' ? 'on' : ''}`} onClick={() => setF({ ...f, brainMode: 'local' })}>
              <Icon name="chip" /> <b>Only this computer</b><span>Run {state.mainModel || 'a local model'} on this computer.</span>
            </button>
            <button className={`mode ${f.brainMode === 'cloud' ? 'on' : ''}`} onClick={() => setF({ ...f, brainMode: 'cloud' })}>
              <Icon name="cloud" /> <b>Cloud first, local backup</b><span>Send requests to OpenRouter and fall back to this computer.</span>
            </button>
          </div>
        </div>

        <label className="field"><span>OpenRouter key {state.hasOpenrouterKey && <em className="ok-text">(saved)</em>}</span>
          <input type="password" value={key} onChange={e => setKey(e.target.value)} placeholder={!enabled ? 'OpenRouter is off' : state.hasOpenrouterKey ? 'Saved. Type a new one to replace it.' : 'sk-or-…  (from openrouter.ai/keys)'} autoComplete="off" />
        </label>
        <label className="field"><span>OpenRouter model</span>
          <input value={f.openrouterModel} onChange={e => setF({ ...f, openrouterModel: e.target.value })} placeholder="e.g. deepseek/deepseek-chat" />
        </label>
        <label className="field"><span>Memory helper (search by meaning)</span>
          <select value={f.embedModel} onChange={e => setF({ ...f, embedModel: e.target.value })}>
            {!models.some(m => m.tag === f.embedModel) && <option value={f.embedModel}>{f.embedModel}{models.length ? ' (not installed)' : ''}</option>}
            {models.filter(m => m.canEmbed).map(m => <option key={m.tag} value={m.tag}>{m.tag}</option>)}
          </select>
        </label>

        </fieldset></details>
        {err && <div className="error" role="alert">{err}</div>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={rerun}>Choose specialists</button>
          <button className="btn primary" onClick={save}>{saved ? <><Icon name="check" /> Saved</> : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
