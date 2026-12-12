import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  FileSearch,
  FolderLock,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { AuthResponse, AuthUser, MfeMountProps } from '@clauseguard/domain';
import { EnterpriseDashboard } from './components/EnterpriseDashboard';
import { LoginView } from './components/LoginView';
import { MfeErrorBoundary } from './components/MfeErrorBoundary';
import { VendorDirectoryView } from './components/VendorDirectoryView';

const ContractVaultRemote = React.lazy(() => import('mfe_contract_vault/App'));
const ReviewApprovalRemote = React.lazy(() => import('mfe_review_approval/App'));
const RenewalAlertsRemote = React.lazy(() => import('mfe_renewal_alerts/App'));
const ClauseLensRemote = React.lazy(() => import('mfe_clauselens/App'));

const STORAGE_TOKEN_KEY = 'clauseguard.jwt';
const BFF_BASE_URL = (import.meta.env.VITE_BFF_URL as string | undefined) || 'http://localhost:4000';

const REMOTE_URLS = {
  vault: (import.meta.env.VITE_MFE_CONTRACT_VAULT_URL as string | undefined) || 'http://localhost:5174/remoteEntry.js',
  review: (import.meta.env.VITE_MFE_REVIEW_APPROVAL_URL as string | undefined) || 'http://localhost:5175/remoteEntry.js',
  renewal: (import.meta.env.VITE_MFE_RENEWAL_ALERTS_URL as string | undefined) || 'http://localhost:5176/remoteEntry.js',
  clauselens: (import.meta.env.VITE_MFE_CLAUSELENS_URL as string | undefined) || 'http://localhost:5177/remoteEntry.js',
};

type ViewKey = 'dashboard' | 'vault' | 'review' | 'renewal' | 'vendors' | 'clauselens';

const VIEW_LABELS: Record<ViewKey, string> = {
  dashboard: 'Overview',
  vault: 'Contract Vault',
  review: 'Review & Approval',
  renewal: 'Renewal Center',
  vendors: 'Vendors & Spend',
  clauselens: 'ClauseLens',
};

function formatRoleLabel(role: string): string {
  switch (role) {
    case 'ADMIN':
      return 'Administrator';
    case 'LEGAL_REVIEWER':
      return 'Legal Reviewer';
    case 'FINANCE_REVIEWER':
      return 'Finance Reviewer';
    case 'DEPARTMENT_OWNER':
      return 'Department Owner';
    case 'CONSUMER':
      return 'Consumer';
    default:
      return role;
  }
}

function RemoteSkeleton({ label }: { label: string }) {
  return (
    <div className="cg-card">
      <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--cg-text-muted)', marginBottom: 12 }}>
        Loading {label}...
      </div>
      <div className="cg-skeleton" style={{ width: '60%', marginBottom: 10 }} />
      <div className="cg-skeleton" style={{ width: '90%', height: 56 }} />
    </div>
  );
}

export const App: React.FC = () => {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [booting, setBooting] = useState<boolean>(Boolean(localStorage.getItem(STORAGE_TOKEN_KEY)));
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ViewKey>('dashboard');
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Collapsible System Diagnostics & Architecture Evidence panel
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagHealth, setDiagHealth] = useState<{
    health?: { status: string; ai?: { provider: string; configured: boolean; model: string; fallbackModels?: string[] } };
    ready?: { status: string; dependencies?: Record<string, { ok: boolean; detail: string }> };
  } | null>(null);

  const handleUnauthorized = useCallback(() => {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    setToken(null);
    setUser(null);
    setOrgId(null);
    setSessionNotice('Your session expired or became invalid. Please sign in again.');
  }, []);

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    const client = new ClauseGuardApiClient({
      baseUrl: BFF_BASE_URL,
      getToken: () => token,
      onUnauthorized: handleUnauthorized,
    });
    client
      .me()
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        const firstOrg = res.user.memberships[0]?.organizationId ?? null;
        setOrgId(firstOrg);
        if (!firstOrg) {
          setActiveView('clauselens');
        }
      })
      .catch(() => {
        if (!cancelled) handleUnauthorized();
      })
      .finally(() => {
        if (!cancelled) setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, handleUnauthorized]);

  useEffect(() => {
    if (!showDiagnostics) return;
    let cancelled = false;
    Promise.all([
      fetch(`${BFF_BASE_URL}/health`).then((r) => r.json()).catch(() => undefined),
      fetch(`${BFF_BASE_URL}/ready`).then((r) => r.json()).catch(() => undefined),
    ]).then(([health, ready]) => {
      if (!cancelled) setDiagHealth({ health, ready });
    });
    return () => {
      cancelled = true;
    };
  }, [showDiagnostics]);

  const handleAuthenticated = (auth: AuthResponse) => {
    localStorage.setItem(STORAGE_TOKEN_KEY, auth.token);
    setToken(auth.token);
    setUser(auth.user);
    const firstOrg = auth.user.memberships[0]?.organizationId ?? null;
    setOrgId(firstOrg);
    setSessionNotice(null);
    setSelectedContractId(null);
    setActiveView(firstOrg ? 'dashboard' : 'clauselens');
  };

  const handleLogout = () => {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    setToken(null);
    setUser(null);
    setOrgId(null);
    setSelectedContractId(null);
    setSessionNotice(null);
  };

  const handleNavigate = useCallback((view: string, params?: { contractId?: string | null }) => {
    setActiveView(view as ViewKey);
    if (params && 'contractId' in params) {
      setSelectedContractId(params.contractId ?? null);
    } else {
      setSelectedContractId(null);
    }
    setSidebarOpen(false);
  }, []);

  const enterpriseClient = useMemo(
    () =>
      new ClauseGuardApiClient({
        baseUrl: BFF_BASE_URL,
        getToken: () => token,
        getOrganizationId: () => orgId,
        onUnauthorized: handleUnauthorized,
      }),
    [token, orgId, handleUnauthorized]
  );

  if (booting) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="cg-card" style={{ width: 340, textAlign: 'center' }}>
          <ShieldCheck size={24} color="var(--cg-teal)" style={{ marginBottom: 8 }} />
          <div style={{ fontWeight: 600 }}>Restoring session...</div>
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return (
      <LoginView
        bffBaseUrl={BFF_BASE_URL}
        sessionNotice={sessionNotice}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const isEnterpriseUser = user.memberships.length > 0;
  const activeMembership = user.memberships.find((m) => m.organizationId === orgId) ?? user.memberships[0];
  const displayRole = activeMembership?.role ?? user.defaultRole;

  const remoteProps: MfeMountProps = {
    token,
    user,
    organizationId: orgId,
    bffBaseUrl: BFF_BASE_URL,
    selectedContractId,
    onUnauthorized: handleUnauthorized,
    onNavigate: (view, params) => handleNavigate(view, params),
  };

  const renderMainContent = () => {
    if (!isEnterpriseUser && activeView !== 'clauselens') {
      return (
        <div className="cg-card">
          <div className="cg-alert cg-alert-amber">
            Enterprise Contract Management requires an organization role. Your account is scoped to
            personal ClauseLens documents.
          </div>
        </div>
      );
    }

    switch (activeView) {
      case 'dashboard':
        return <EnterpriseDashboard client={enterpriseClient} onNavigate={handleNavigate} />;
      case 'vendors':
        return (
          <VendorDirectoryView
            client={enterpriseClient}
            onOpenContract={(id) => handleNavigate('vault', { contractId: id })}
          />
        );
      case 'vault':
        return (
          <MfeErrorBoundary remoteName="Contract Vault" remoteUrl={REMOTE_URLS.vault}>
            <Suspense fallback={<RemoteSkeleton label="Contract Vault" />}>
              <ContractVaultRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'review':
        return (
          <MfeErrorBoundary remoteName="Review & Approval" remoteUrl={REMOTE_URLS.review}>
            <Suspense fallback={<RemoteSkeleton label="Review & Approval" />}>
              <ReviewApprovalRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'renewal':
        return (
          <MfeErrorBoundary remoteName="Renewal Center" remoteUrl={REMOTE_URLS.renewal}>
            <Suspense fallback={<RemoteSkeleton label="Renewal Center" />}>
              <RenewalAlertsRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'clauselens':
        return (
          <MfeErrorBoundary remoteName="ClauseLens" remoteUrl={REMOTE_URLS.clauselens}>
            <Suspense fallback={<RemoteSkeleton label="ClauseLens" />}>
              <ClauseLensRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
    }
  };

  return (
    <div className="cg-layout">
      <aside className={`cg-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="cg-sidebar-brand">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="cg-brand-title">
              <ShieldCheck size={20} color="#14b8a6" />
              <span>ClauseGuard</span>
            </div>
            <button
              type="button"
              className="cg-mobile-menu-btn"
              style={{ background: 'transparent', borderColor: 'rgba(255,255,255,0.2)', color: '#fff' }}
              onClick={() => setSidebarOpen(false)}
            >
              <X size={16} />
            </button>
          </div>
          <div className="cg-brand-tagline">Contract intelligence. Informed decisions.</div>
        </div>

        {isEnterpriseUser && (
          <div className="cg-nav-section">
            <div className="cg-nav-label">Enterprise</div>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'dashboard' ? 'active' : ''}`}
              onClick={() => handleNavigate('dashboard')}
            >
              <span className="cg-nav-btn-left">
                <LayoutDashboard size={15} /> Overview
              </span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'vault' ? 'active' : ''}`}
              onClick={() => handleNavigate('vault', { contractId: null })}
            >
              <span className="cg-nav-btn-left">
                <FolderLock size={15} /> Contract Vault
              </span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'review' ? 'active' : ''}`}
              onClick={() => handleNavigate('review')}
            >
              <span className="cg-nav-btn-left">
                <CheckSquare size={15} /> Review & Approval
              </span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'renewal' ? 'active' : ''}`}
              onClick={() => handleNavigate('renewal')}
            >
              <span className="cg-nav-btn-left">
                <CalendarClock size={15} /> Renewal Center
              </span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'vendors' ? 'active' : ''}`}
              onClick={() => handleNavigate('vendors')}
            >
              <span className="cg-nav-btn-left">
                <Building2 size={15} /> Vendors & Spend
              </span>
            </button>
          </div>
        )}

        <div className="cg-nav-section">
          <div className="cg-nav-label">Personal</div>
          <button
            type="button"
            className={`cg-nav-btn ${activeView === 'clauselens' ? 'active' : ''}`}
            onClick={() => handleNavigate('clauselens')}
          >
            <span className="cg-nav-btn-left">
              <FileSearch size={15} /> ClauseLens
            </span>
          </button>
        </div>

        <div className="cg-sidebar-footer">
          <div style={{ fontWeight: 600, color: '#ffffff' }}>{user.fullName}</div>
          <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 2 }}>
            {formatRoleLabel(displayRole)}
          </div>
          {activeMembership && (
            <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
              {activeMembership.organizationName}
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            style={{
              marginTop: 10,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: '7px 10px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.05)',
              color: '#f8fafc',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </aside>

      <div className="cg-main">
        <header className="cg-topbar">
          <div className="cg-topbar-left">
            <button
              type="button"
              className="cg-mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={17} />
            </button>
            <div className="cg-breadcrumb">
              <span>{activeView === 'clauselens' ? 'ClauseLens' : activeMembership?.organizationName || 'ClauseGuard'}</span>
              <span>/</span>
              <strong>{VIEW_LABELS[activeView]}</strong>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              onClick={() => setShowDiagnostics((v) => !v)}
              aria-expanded={showDiagnostics}
            >
              <Activity size={13} /> System Diagnostics
              {showDiagnostics ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
        </header>

        {showDiagnostics && (
          <div className="cg-diagnostics-panel">
            <div style={{ maxWidth: 1400, margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 4 }}>
                  Architecture & Runtime Topology
                </div>
                <div>Host Shell: <code>http://localhost:5173</code></div>
                <div>Dedicated REST BFF: <code>{BFF_BASE_URL}</code></div>
                <div>Demo Data Notice: Seed records are clearly labeled fictional samples.</div>
              </div>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 4 }}>
                  Federated Remotes (Vite Module Federation)
                </div>
                <div>Contract Vault: <code>{REMOTE_URLS.vault}</code></div>
                <div>Review & Approval: <code>{REMOTE_URLS.review}</code></div>
                <div>Renewal Center: <code>{REMOTE_URLS.renewal}</code></div>
                <div>ClauseLens: <code>{REMOTE_URLS.clauselens}</code></div>
              </div>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 4 }}>
                  Backend Dependencies & AI Provider
                </div>
                <div>
                  AI: {diagHealth?.health?.ai?.provider ?? '—'} (
                  {diagHealth?.health?.ai?.configured ? 'Key Configured' : 'Unconfigured'}) · Model:{' '}
                  <code>{diagHealth?.health?.ai?.model ?? '—'}</code>
                </div>
                {diagHealth?.health?.ai?.fallbackModels && (
                  <div>
                    Fallback chain: <code>{diagHealth.health.ai.fallbackModels.join(' -> ')}</code>
                  </div>
                )}
                {diagHealth?.ready?.dependencies && (
                  <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {Object.entries(diagHealth.ready.dependencies).map(([k, v]) => (
                      <span key={k}>
                        {k}: <strong>{v.ok ? 'OK' : 'ERR'}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <main className="cg-content">{renderMainContent()}</main>
      </div>
    </div>
  );
};
