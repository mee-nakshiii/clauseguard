import React from 'react';
import ReactDOM from 'react-dom/client';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div style={{ padding: 24, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h2>ClauseLens — Understand Before You Sign MFE Remote (:5177)</h2>
      <p>
        Exposes <code>./App</code> via Vite Module Federation at <code>/remoteEntry.js</code>.
      </p>
    </div>
  </React.StrictMode>
);
