import React from 'react';

// Simple line icons, drawn inline so nothing extra is needed.
const paths = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  agents: 'M12 7a3 3 0 1 0 0-.01M5 19a7 7 0 0 1 14 0M5 10a2 2 0 1 0 0-.01M19 10a2 2 0 1 0 0-.01',
  projects: 'M4 5h16v4H4zM4 11h10v4H4zM4 17h13v3H4z',
  models: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  memory: 'M6 6a3 3 0 1 0 0-.01M18 6a3 3 0 1 0 0-.01M12 18a3 3 0 1 0 0-.01M8.5 7.5l2 8M15.5 7.5l-2 8M9 6h6',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  check: 'M5 12l5 5L20 7',
  x: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  send: 'M4 12l16-8-6 16-2-7z',
  plus: 'M12 5v14M5 12h14',
  trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  wifi: 'M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5v.01',
  cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z',
};
export function Icon({ name, size = 18, stroke = 1.8, className = '' }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] || ''} />
    </svg>
  );
}

export function Avatar({ agent, size = 34 }) {
  if (!agent) return null;
  return (
    <span className="avatar" style={{ width: size, height: size, background: agent.color, fontSize: size * 0.42 }}>
      {agent.name?.[0] || '?'}
    </span>
  );
}

export function Gauge({ label, value, max = 100, unit = '%', detail }) {
  const pct = value == null ? null : Math.max(0, Math.min(100, (value / max) * 100));
  const tone = pct == null ? 'idle' : pct > 90 ? 'hot' : pct > 70 ? 'warm' : 'ok';
  return (
    <div className="gauge">
      <div className="gauge-top">
        <span className="gauge-label">{label}</span>
        <span className="gauge-value">{value == null ? '…' : unit === '%' ? `${Math.round(value)}%` : `${value} ${unit}`}</span>
      </div>
      <div className="bar"><div className={`bar-fill ${tone}`} style={{ width: `${pct ?? 0}%` }} /></div>
      {detail && <div className="gauge-detail">{detail}</div>}
    </div>
  );
}

export function FitBadge({ fit }) {
  if (!fit) return null;
  return <span className={`fit fit-${fit.level}`}>{fit.label}</span>;
}

export function Progress({ value }) {
  return <div className="bar thin"><div className="bar-fill ok" style={{ width: `${Math.round((value || 0) * 100)}%` }} /></div>;
}

// Light markdown: paragraphs, lists, **bold**, *italic*, `code`, code blocks. No raw HTML.
function inline(text, key = 0) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_)/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={`${key}-${i++}`}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={`${key}-${i++}`}>{t.slice(1, -1)}</code>);
    else out.push(<em key={`${key}-${i++}`}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }) {
  const clean = (text || '')
    .replace(/\[\[(decision|remember|step|done|leftoff|project|ask):[\s\S]*?\]\]/gi, '')
    .replace(/\[\[[^\]]*$/, '');
  const blocks = [];
  const lines = clean.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={blocks.length}><code>{code.join('\n')}</code></pre>);
    } else if (/^\s*([-*•]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*•]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+\.)\s+/, ''));
      const L = ordered ? 'ol' : 'ul';
      blocks.push(<L key={blocks.length}>{items.map((t, j) => <li key={j}>{inline(t, j)}</li>)}</L>);
    } else if (/^#{1,4}\s/.test(line)) {
      blocks.push(<p key={blocks.length} className="md-h">{inline(line.replace(/^#+\s/, ''))}</p>);
      i++;
    } else if (line.trim() === '') {
      i++;
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() !== '' && !/^\s*([-*•]|\d+\.)\s+/.test(lines[i]) && !lines[i].startsWith('```') && !/^#{1,4}\s/.test(lines[i])) para.push(lines[i++]);
      blocks.push(<p key={blocks.length}>{inline(para.join(' '))}</p>);
    }
  }
  return <div className="md">{blocks}</div>;
}

export function Empty({ icon = 'spark', title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={22} /></div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

export function MadeNote({ made }) {
  if (!made) return null;
  const bits = [];
  if (made.projects) bits.push(`${made.projects} project${made.projects > 1 ? 's' : ''} started`);
  if (made.steps) bits.push(`${made.steps} step${made.steps > 1 ? 's' : ''} added`);
  if (made.done) bits.push(`${made.done} step${made.done > 1 ? 's' : ''} done`);
  if (made.decisions) bits.push(`${made.decisions} decision${made.decisions > 1 ? 's' : ''} for you`);
  if (made.facts) bits.push(`${made.facts} thing${made.facts > 1 ? 's' : ''} remembered`);
  if (!bits.length) return null;
  return <div className="made"><Icon name="check" size={13} /> {bits.join(' · ')}</div>;
}
