import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import fragment from './index.html?raw';
import base from './styles.css?inline';
import setup from './setup.css?inline';
import workspace from './workspace.css?inline';
import paper from './paper.css?inline';

// The YES Page owns the sidebar, route and scroll position. Keep the older
// component styles inside the sheet so they cannot restyle its other pages.
let mount, root, last, generation = 0;
window.showStudio = (view, opts = {}) => {
  const host = document.getElementById('studio-mount');
  if (mount !== host) {
    root?.unmount();
    root = null;
    mount = host;
    last = null;
  }
  if (!host) return;
  host.hidden = !view;
  if (!view) {
    root?.render(null);
    last = null;
    return;
  }
  if (!root) {
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    shadow.innerHTML = fragment;
    const style = document.createElement('style');
    style.textContent = [base, setup, workspace, paper].join('\n').replaceAll(':root', ':host');
    shadow.prepend(style);
    root = createRoot(shadow.getElementById('root'));
    // Typing in a team field should never activate an approval shortcut.
    shadow.addEventListener('keydown', e => {
      if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    });
  }
  if (view === last && !Object.keys(opts).length) return;
  last = view;
  root.render(<App key={++generation} view={view} opts={opts} />);
};
window.dispatchEvent(new Event('studio-ready'));
