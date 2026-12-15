import React, { useEffect, useState } from 'react';
import { api, stream } from './api.js';
import { Icon, FitBadge } from './ui.jsx';

export default function Models({ state, reload }) {
  const [data, setData] = useState(null);
  const [rec, setRec] = useState(null);
  const [pulling, setPulling] = useState({});
  const [err, setErr] = useState('');

  const enabled = state.modelsEnabled === true;
  const load = async () => {
    try {
      const [models, options] = await Promise.all([
        enabled ? api('/models') : { installed: [], engine: { running: false } },
        api(`/recommend?uses=${(state.uses || []).join(',')}`),
      ]);
      setData(models);
      setRec(options);
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [enabled]);

  const has = tag => data?.installed.some(m => m.tag === tag || m.tag === `${tag}:latest`);
  const pull = async tag => {
    if (!enabled) return;
    setErr('');
    setPulling(p => ({ ...p, [tag]: { pct: 0, status: 'starting' } }));
    try {
      await stream('/models/pull', { tag }, ev => {
        if (ev.type === 'progress') setPulling(p => ({ ...p, [tag]: { pct: ev.total ? ev.completed / ev.total : null, status: ev.status } }));
        if (ev.type === 'error') throw new Error(ev.error);
      });
    } catch (e) { setErr(`${tag}: ${e.message}`); }
    setPulling(p => { const n = { ...p }; delete n[tag]; return n; });
    load();
  };
  const useAsMain = async tag => { await api('/settings', { method: 'POST', body: { mainModel: tag } }); reload(); };
  const remove = async tag => { if (!confirm(`Delete ${tag} from this computer?`)) return; await api('/models/delete', { method: 'POST', body: { tag } }); load(); };
  const start = async () => { await api('/engine/start', { method: 'POST' }); load(); };

  if (!data && err) return <div className="page"><div className="error" role="alert">{err}</div><button className="btn" onClick={() => { setErr(''); load(); }}>Try again</button></div>;
  if (!data) return <div className="page"><span className="spinner" /></div>;
  return (
    <div className="page models">
      <h1>Local models<i>.</i></h1>
      {!enabled && <p className="muted">Use Models to select an installed model for conversations.</p>}
      <div className="card engine-row">
        {!enabled
          ? <div className="preview-note"><Icon name="chip" /> This catalog estimates hardware fit without checking installed models or starting downloads.</div>
          : data.engine.running
          ? <div className="status-line good"><Icon name="check" /> Ollama is running (version {data.engine.version})</div>
          : data.engine.installed
            ? <><div className="status-line warn"><Icon name="clock" /> Ollama is installed but not running.</div><button className="btn primary" onClick={start}>Start Ollama</button></>
            : <div className="status-line bad"><Icon name="x" /> Ollama isn't installed. Get it from <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a>.</div>}
        {rec && <div className="muted small">{rec.tier.name} tier · {rec.specs.budgetGB} GB for AI</div>}
      </div>
      {err && <div className="error">{err}</div>}

      {enabled && <>
      <div className="section-head"><h2>On this computer</h2></div>
      <div className="model-table">
        {data.installed.length === 0 && <div className="muted">No models yet. Pick one below.</div>}
        {data.installed.map(m => (
          <div key={m.tag} className="model-line">
            <div className="model-name">{m.tag}<small>{m.sizeGB} GB · {m.params} · {m.quant}</small></div>
            <FitBadge fit={m.fit} />
            <div className="row-gap">
              {m.canEmbed ? <span className="muted small">{state.embedModel === m.tag ? 'Memory helper' : 'Embedding model'}</span>
                : state.mainModel === m.tag ? <span className="tag main">Main brain</span>
                  : <button className="btn small" onClick={() => useAsMain(m.tag)}>Use as main</button>}
              <button className="icon-btn faint" title="Delete" onClick={() => remove(m.tag)}><Icon name="trash" size={15} /></button>
            </div>
          </div>
        ))}
      </div>

      </>}
      {rec && (
        <>
          <div className="section-head"><h2>Model catalog</h2></div>
          <div className="model-table">
            {rec.catalog.map(m => {
              const p = pulling[m.tag];
              return (
                <div key={m.tag} className={`model-line ${m.fit.level === 'no' ? 'dim' : ''}`}>
                  <div className="model-name">{m.name}{m.tag === rec.main.tag && m.fit.level !== 'no' && <span className="tag">best fit</span>}<small>{m.note} · {m.sizeGB} GB</small></div>
                  <FitBadge fit={m.fit} />
                  <div className="row-gap">
                    {!enabled ? <span className="muted small">Off</span> : has(m.tag) ? <span className="muted small">Installed</span>
                      : p ? <div className="mini-pull"><div className="bar thin"><div className="bar-fill ok" style={{ width: `${(p.pct || 0) * 100}%` }} /></div><small>{p.pct != null ? `${Math.round(p.pct * 100)}%` : p.status}</small></div>
                        : <button className="btn small" disabled={m.fit.level === 'no' || !data.engine.running} onClick={() => pull(m.tag)}><Icon name="download" size={14} /> Get</button>}
                  </div>
                </div>
              );
            })}
            <div className="model-line">
              <div className="model-name">Memory helper ({rec.embed.tag})<small>{rec.embed.note} · {rec.embed.sizeGB} GB</small></div>
              <FitBadge fit={rec.embed.fit} />
              <div className="row-gap">{!enabled ? <span className="muted small">Off</span> : has(rec.embed.tag) ? <span className="muted small">Installed</span> : pulling[rec.embed.tag] ? <span className="spinner" /> : <button className="btn small" disabled={!data.engine.running} onClick={() => pull(rec.embed.tag)}><Icon name="download" size={14} /> Get</button>}</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
