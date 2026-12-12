import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckSquare,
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

function RemoteSkeleton({ label }: { label: string }) {
  return (
    <div className="cg-card">
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 12 }}>
        Loading federated microfrontend: {label}...
      </div>
      <div className="cg-skeleton" style={{ width: '70%', marginBottom: 10 }} />
      <div className="cg-skeleton" style={{ width: '90%', height: 64 }} />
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

  const handleAuthenticated = (auth: AuthResponse) => {
    localStorage.setItem(STORAGE_TOKEN_KEY, auth.token);
    setToken(auth.token);
    setUser(auth.user);
    const firstOrg = auth.user.memberships[0]?.organizationId ?? null;
    setOrgId(firstOrg);
    setSessionNotice(null);
    setActiveView(firstOrg ? 'dashboard' : 'clauselens');
  };

  const handleLogout = () => {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    setToken(null);
    setUser(null);
    setOrgId(null);
    setSessionNotice(null);
  };

  const handleNavigate = useCallback((view: string, params?: { contractId?: string }) => {
    setActiveView(view as ViewKey);
    if (params?.contractId !== undefined) {
      setSelectedContractId(params.contractId);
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
        <div className="cg-card" style={{ width: 360, textAlign: 'center' }}>
          <ShieldCheck size={28} color="var(--cg-teal)" style={{ marginBottom: 8 }} />
          <div style={{ fontWeight: 600 }}>Restoring ClauseGuard session...</div>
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
    onNavigate: handleNavigate,
  };

  const renderMainContent = () => {
    if (!isEnterpriseUser && activeView !== 'clauselens') {
      return (
        <div className="cg-card">
          <div className="cg-alert cg-alert-amber">
            Enterprise Contract Management requires an organization role. Your account is scoped to
            the personal ClauseLens workspace.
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
          <MfeErrorBoundary remoteName="Contract Vault MFE" remoteUrl={REMOTE_URLS.vault}>
            <Suspense fallback={<RemoteSkeleton label="Contract Vault (:5174)" />}>
              <ContractVaultRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'review':
        return (
          <MfeErrorBoundary remoteName="Review & Approval MFE" remoteUrl={REMOTE_URLS.review}>
            <Suspense fallback={<RemoteSkeleton label="Review & Approval (:5175)" />}>
              <ReviewApprovalRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'renewal':
        return (
          <MfeErrorBoundary remoteName="Renewal Center MFE" remoteUrl={REMOTE_URLS.renewal}>
            <Suspense fallback={<RemoteSkeleton label="Renewal Center (:5176)" />}>
              <RenewalAlertsRemote {...remoteProps} />
            </Suspense>
          </MfeErrorBoundary>
        );
      case 'clauselens':
        return (
          <MfeErrorBoundary remoteName="ClauseLens MFE" remoteUrl={REMOTE_URLS.clauselens}>
            <Suspense fallback={<RemoteSkeleton label="ClauseLens (:5177)" />}>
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
              <ShieldCheck size={22} color="#14b8a6" />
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
            <div className="cg-nav-label">Enterprise CLM (Primary)</div>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'dashboard' ? 'active' : ''}`}
              onClick={() => handleNavigate('dashboard')}
            >
              <span className="cg-nav-btn-left">
                <LayoutDashboard size={16} /> Overview
              </span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'vault' ? 'active' : ''}`}
              onClick={() => handleNavigate('vault')}
            >
              <span className="cg-nav-btn-left">
                <FolderLock size={16} /> Contract Vault
              </span>
              <span className="cg-mfe-pill">MFE</span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'review' ? 'active' : ''}`}
              onClick={() => handleNavigate('review')}
            >
              <span className="cg-nav-btn-left">
                <CheckSquare size={16} /> Review & Approval
              </span>
              <span className="cg-mfe-pill">MFE</span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'renewal' ? 'active' : ''}`}
              onClick={() => handleNavigate('renewal')}
            >
              <span className="cg-nav-btn-left">
                <CalendarClock size={16} /> Renewal Center
              </span>
              <span className="cg-mfe-pill">MFE</span>
            </button>
            <button
              type="button"
              className={`cg-nav-btn ${activeView === 'vendors' ? 'active' : ''}`}
              onClick={() => handleNavigate('vendors')}
            >
              <span className="cg-nav-btn-left">
                <Building2 size={16} /> Vendors & Spend
              </span>
            </button>
          </div>
        )}

        <div className="cg-nav-section">
          <div className="cg-nav-label">Consumer Subsection</div>
          <button
            type="button"
            className={`cg-nav-btn ${activeView === 'clauselens' ? 'active' : ''}`}
            onClick={() => handleNavigate('clauselens')}
          >
            <span className="cg-nav-btn-left">
              <FileSearch size={16} /> ClauseLens
            </span>
            <span className="cg-mfe-pill">MFE</span>
          </button>
        </div>

        <div className="cg-sidebar-footer">
          <div style={{ fontWeight: 600, color: '#ffffff' }}>{user.fullName}</div>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>{user.email}</div>
          <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span className="cg-mfe-pill" style={{ background: 'rgba(13, 148, 136, 0.3)', color: '#99f6e4' }}>
              {displayRole}
            </span>
            {activeMembership && (
              <span className="cg-mfe-pill">{activeMembership.organizationName}</span>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              marginTop: 12,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: '8px 10px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.18)',
              background: 'rgba(255,255,255,0.06)',
              color: '#f8fafc',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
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
              <Menu size={18} />
            </button>
            <div>
              <strong style={{ fontSize: 14, color: 'var(--cg-navy)' }}>
                {activeView === 'clauselens'
                  ? 'ClauseLens — Understand Before You Sign'
                  : activeMembership?.organizationName || 'ClauseGuard'}
              </strong>
              <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                BFF: {BFF_BASE_URL}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="cg-badge cg-badge-teal">Module Federation Shell (:5173)</span>
            <span className="cg-badge cg-badge-navy">{displayRole}</span>
          </div>
        </header>

        <main className="cg-content">{renderMainContent()}</main>
      </div>
    </div>
  );
};
