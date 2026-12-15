import React, { useEffect, useMemo, useState } from 'react';
import { api, timeAgo } from './api.js';
import { Icon, Empty } from './ui.jsx';

export default function Memory({ initialView }) {
  const [facts, setFacts] = useState([]);
  const [graph, setGraph] = useState({ nodes: [], links: [] });
  const [q, setQ] = useState('');
  const [view, setView] = useState(initialView === 'list' ? 'list' : 'map');
  const [form, setForm] = useState({ subject: '', predicate: '', object: '' });

  const load = () => { api(`/memory?q=${encodeURIComponent(q)}`).then(setFacts); api('/memory/graph').then(setGraph); };
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [q]);

  const add = async () => {
    const { subject, predicate, object } = form;
    if (!subject.trim()) return;
    const body = predicate.trim() && object.trim() ? { subject, predicate, object } : { text: subject };
    await api('/memory', { method: 'POST', body });
    if (!body.predicate) setView('list');
    setForm({ subject: '', predicate: '', object: '' });
    load();
  };
  const del = async id => { try { await api(`/memory/${id}`, { method: 'DELETE' }); } catch(e) { alert(e.message); } load(); };

  return (
    <div className="page memory">
      <div className="mem-head">
        <div>
          <h1>Memory map<i>.</i></h1>
          <p className="muted">Search notes in List or connect a person, project or idea on the map. Facts you add here are saved immediately.</p>
        </div>
        <div className="seg">
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>
          <button className={view === 'map' ? 'on' : ''} onClick={() => setView('map')}>Map</button>
        </div>
      </div>

      <div className="card mem-add">
        <input placeholder="Who or what (e.g. Jordan)" value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} />
        <input placeholder="Relation (e.g. manages)" value={form.predicate} onChange={e => setForm({ ...form, predicate: e.target.value })} />
        <input placeholder="What (e.g. product launches)" value={form.object} onChange={e => setForm({ ...form, object: e.target.value })} onKeyDown={e => e.key === 'Enter' && add()} />
        <button className="btn primary" onClick={add} disabled={!form.subject.trim()}><Icon name="plus" /> Remember</button>
      </div>

      {view === 'list' ? (
        <>
          <input className="search" placeholder="Search memory…" value={q} onChange={e => setQ(e.target.value)} />
          {facts.length === 0 ? <Empty icon="memory" title={q ? "No matching facts" : "No saved facts yet"}>{q ? "Try a different keyword." : "Add a fact here or ask Chief to propose one for approval."}</Empty> : (
            <ul className="facts">
              {facts.map(f => (
                <li key={f.id}>
                  {f.subject && f.object ? <span><b>{f.subject}</b> <span className="rel">{f.predicate}</span> <b>{f.object}</b></span> : <span>{f.text}</span>}
                  <span className="muted small">{f.source} · {timeAgo(f.created)}{f.hasMeaning ? '' : ' · text search'}</span>
                  <button aria-label={f.locked?"Locked in Memory":"Remove fact"} disabled={f.locked} title={f.locked?"Unlock this on the Memory page first":"Remove fact"} className="icon-btn faint" onClick={() => confirm("Remove this saved fact?") && del(f.id)}><Icon name="x" size={14} /></button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : <MemoryMap graph={graph} />}
    </div>
  );
}

// A simple map: names on a ring, lines for each link. The busiest names sit in the middle.
function MemoryMap({ graph }) {
  const layout = useMemo(() => {
    const nodes = [...graph.nodes].sort((a, b) => b.links - a.links);
    const W = 900, H = 560, cx = W / 2, cy = H / 2;
    const pos = {};
    const hubs = nodes.slice(0, Math.min(3, nodes.length));
    const rest = nodes.slice(hubs.length);
    hubs.forEach((n, i) => { const a = (i / hubs.length) * Math.PI * 2; pos[n.id] = { x: cx + Math.cos(a) * (hubs.length > 1 ? 70 : 0), y: cy + Math.sin(a) * (hubs.length > 1 ? 70 : 0) }; });
    rest.forEach((n, i) => {
      const ring = i < 14 ? 0 : 1;
      const count = ring === 0 ? Math.min(14, rest.length) : rest.length - 14;
      const idx = ring === 0 ? i : i - 14;
      const a = (idx / count) * Math.PI * 2 + ring * 0.2;
      const r = ring === 0 ? 190 : 255;
      pos[n.id] = { x: cx + Math.cos(a) * r * 1.35, y: cy + Math.sin(a) * r * 0.85 };
    });
    return { W, H, pos, nodes };
  }, [graph]);

  if (!graph.nodes.length) return <Empty icon="memory" title="No links yet">Facts written as "who · relation · what" show up here as a map.</Empty>;
  const { W, H, pos, nodes } = layout;
  return (
    <div className="card map">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%">
        {graph.links.map(l => {
          const a = pos[l.source], b = pos[l.target];
          if (!a || !b) return null;
          return (
            <g key={l.id}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="map-link" />
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} className="map-rel">{l.label}</text>
            </g>
          );
        })}
        {nodes.map(n => {
          const p = pos[n.id];
          const r = 6 + Math.min(10, n.links * 2);
          return (
            <g key={n.id}>
              <circle cx={p.x} cy={p.y} r={r} className="map-node" />
              <text x={p.x} y={p.y + r + 14} className="map-label">{n.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
