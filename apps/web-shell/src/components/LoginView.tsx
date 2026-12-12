import React, { useState } from 'react';
import { ShieldCheck, Lock, UserPlus, AlertCircle } from 'lucide-react';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import type { AuthResponse } from '@clauseguard/domain';

interface LoginViewProps {
  bffBaseUrl: string;
  sessionNotice: string | null;
  onAuthenticated: (auth: AuthResponse) => void;
}

const DEMO_ACCOUNTS = [
  { label: 'Enterprise Admin', email: 'admin@acme-demo.local', role: 'ADMIN' },
  { label: 'Legal Reviewer', email: 'legal@acme-demo.local', role: 'LEGAL_REVIEWER' },
  { label: 'Finance Reviewer', email: 'finance@acme-demo.local', role: 'FINANCE_REVIEWER' },
  { label: 'Engineering Owner', email: 'owner.engineering@acme-demo.local', role: 'DEPARTMENT_OWNER' },
  { label: 'ClauseLens Consumer', email: 'consumer@clauseguard-demo.local', role: 'CONSUMER' },
] as const;

export const LoginView: React.FC<LoginViewProps> = ({
  bffBaseUrl,
  sessionNotice,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@acme-demo.local');
  const [password, setPassword] = useState('DemoPassword123!');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const client = new ClauseGuardApiClient({ baseUrl: bffBaseUrl });
      const res =
        mode === 'login'
          ? await client.login(email, password)
          : await client.register(email, password, fullName);
      onAuthenticated(res);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to reach ClauseGuard BFF. Verify the backend is running.');
      }
    } finally {
      setLoading(false);
    }
  };

  const applyDemo = (demoEmail: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword('DemoPassword123!');
    setError(null);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'var(--cg-bg)',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 920,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: 20,
          alignItems: 'stretch',
        }}
      >
        <div
          className="cg-card"
          style={{
            background: 'var(--cg-navy)',
            color: '#f8fafc',
            borderColor: 'var(--cg-navy-dark)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <ShieldCheck size={28} color="#14b8a6" />
              <span style={{ fontSize: 22, fontWeight: 700 }}>ClauseGuard</span>
            </div>
            <p style={{ margin: '0 0 20px', color: '#cbd5e1', fontSize: 14, lineHeight: 1.6 }}>
              <strong>Contract intelligence. Informed decisions.</strong> Enterprise vendor contract
              lifecycle management with renewal deadline tracking, role-based human approvals, and the
              consumer-facing ClauseLens assistant.
            </p>
          </div>

          <div
            style={{
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 8,
              padding: 14,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#5eead4', marginBottom: 8 }}>
              Development Demo Accounts (Fictional Seed Data)
            </div>
            <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 10 }}>
              Dev password: <code>DemoPassword123!</code> — click any role to fill credentials:
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => applyDemo(acc.email)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '7px 10px',
                    borderRadius: 6,
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: email === acc.email ? 'rgba(13, 148, 136, 0.35)' : 'rgba(255,255,255,0.04)',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  <span>{acc.label}</span>
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>{acc.role}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="cg-card" style={{ padding: 28 }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
            <button
              type="button"
              className={`cg-btn ${mode === 'login' ? 'cg-btn-primary' : 'cg-btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              <Lock size={14} /> Sign In
            </button>
            <button
              type="button"
              className={`cg-btn ${mode === 'register' ? 'cg-btn-primary' : 'cg-btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode('register');
                setEmail('');
                setPassword('');
                setError(null);
              }}
            >
              <UserPlus size={14} /> Consumer Sign Up
            </button>
          </div>

          {sessionNotice && (
            <div className="cg-alert cg-alert-amber" style={{ marginBottom: 14 }}>
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{sessionNotice}</span>
            </div>
          )}

          {error && (
            <div className="cg-alert cg-alert-red" style={{ marginBottom: 14 }}>
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            {mode === 'register' && (
              <div className="cg-field">
                <label className="cg-label" htmlFor="cg-fullname">Full Name</label>
                <input
                  id="cg-fullname"
                  className="cg-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Asha Menon"
                  required
                  minLength={2}
                />
              </div>
            )}

            <div className="cg-field">
              <label className="cg-label" htmlFor="cg-email">Email</label>
              <input
                id="cg-email"
                type="email"
                className="cg-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="cg-field">
              <label className="cg-label" htmlFor="cg-password">Password</label>
              <input
                id="cg-password"
                type="password"
                className="cg-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === 'register' ? 8 : 1}
              />
            </div>

            {mode === 'register' && (
              <div className="cg-alert cg-alert-teal" style={{ marginBottom: 14, fontSize: 12 }}>
                Public registration provisions a personal <strong>Consumer</strong> account for ClauseLens
                only. Enterprise roles require organization assignment.
              </div>
            )}

            <button
              type="submit"
              className="cg-btn cg-btn-accent"
              style={{ width: '100%', padding: '11px 16px', fontSize: 14 }}
              disabled={loading}
            >
              {loading ? 'Authenticating...' : mode === 'login' ? 'Sign In to ClauseGuard' : 'Create Consumer Account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
