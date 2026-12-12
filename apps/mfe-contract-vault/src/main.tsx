import React from 'react';
import ReactDOM from 'react-dom/client';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div style={{ padding: 24, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <h2>ClauseGuard Contract Vault MFE Remote (:5174)</h2>
      <p>
        This remote exposes <code>./App</code> via Vite Module Federation at{' '}
        <code>/remoteEntry.js</code>. Launch <strong>apps/web-shell</strong> on port 5173 to mount
        it in the authenticated shell.
      </p>
    </div>
  </React.StrictMode>
);
