import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  FileText,
  History,
  RefreshCw,
} from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ApprovalRequest,
  AuditEvent,
  DashboardSummary,
  NotificationItem,
  RenewalDeadline,
} from '@clauseguard/domain';

interface Props {
  client: ClauseGuardApiClient;
  onNavigate: (view: string, params?: { contractId?: string }) => void;
}

function formatMoney(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function daysUntil(isoDate: string): number {
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetUtc = Date.UTC(y!, m! - 1, d!);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

export const EnterpriseDashboard: React.FC<Props> = ({ client, onNavigate }) => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [deadlines, setDeadlines] = useState<RenewalDeadline[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, dlRes, appRes, notifRes, auditRes] = await Promise.all([
        client.getDashboardSummary(),
        client.listUpcomingDeadlines(90),
        client.listPendingApprovals(),
        client.listNotifications(),
        client.listAuditEvents(),
      ]);
      setSummary(sumRes);
      setDeadlines(dlRes.deadlines);
      setPendingApprovals(appRes.approvals);
      setNotifications(notifRes.notifications);
      setAuditEvents(auditRes.events.slice(0, 8));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleMarkRead = async (id: string) => {
    try {
      await client.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
      );
    } catch {
      // ignore transient error
    }
  };

  if (loading) {
    return (
      <div>
        <div className="cg-page-header">
          <div>
            <h1 className="cg-page-title">Enterprise Contract Overview</h1>
            <p className="cg-page-subtitle">Loading live metrics from PostgreSQL and Redis...</p>
          </div>
        </div>
        <div className="cg-grid-4" style={{ marginBottom: 16 }}>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="cg-card">
              <div className="cg-skeleton" style={{ width: '55%', marginBottom: 12 }} />
              <div className="cg-skeleton" style={{ width: '40%', height: 28 }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="cg-card">
        <div className="cg-alert cg-alert-red" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} />
          <span>{error || 'Dashboard data unavailable.'}</span>
        </div>
        <button type="button" className="cg-btn cg-btn-primary" onClick={loadData}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  const maxDeptSpend = Math.max(
    ...summary.spendByDepartment.map((d) => d.annualizedSpend),
    1
  );

  // Deduplicate timeline to focus on distinct contracts' cancellation deadlines vs expiry dates
  const noticeDeadlines = deadlines.filter((d) =>
    d.deadlineType === 'CANCELLATION_DEADLINE' ||
    d.deadlineType === 'NOTICE_15D' ||
    d.deadlineType === 'NOTICE_30D' ||
    d.deadlineType === 'NOTICE_60D'
  );

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Enterprise Contract Overview</h1>
          <p className="cg-page-subtitle">
            Live organization portfolio metrics · Redis cache:{' '}
            <span className={`cg-badge ${summary.cacheStatus === 'HIT' ? 'cg-badge-teal' : 'cg-badge-navy'}`}>
              {summary.cacheStatus}
            </span>
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button
            type="button"
            className="cg-btn cg-btn-secondary"
            onClick={loadData}
          >
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            type="button"
            className="cg-btn cg-btn-primary"
            onClick={() => onNavigate('review')}
          >
            <ClipboardCheck size={14} /> Review Approvals ({summary.pendingApprovalsCount})
          </button>
          <button
            type="button"
            className="cg-btn cg-btn-accent"
            onClick={() => onNavigate('vault')}
          >
            <FileText size={14} /> Upload / Manage Contracts
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="cg-grid-4" style={{ marginBottom: 18 }}>
        <div className="cg-card">
          <div className="cg-kpi-label">Active Contracts</div>
          <div className="cg-kpi-value">{summary.activeContractsCount}</div>
          <div className="cg-kpi-meta">{summary.totalContractsCount} total contracts in vault</div>
        </div>
        <div className="cg-card">
          <div className="cg-kpi-label">Annualized Vendor Spend</div>
          <div className="cg-kpi-value">
            {formatMoney(summary.annualizedVendorSpend, summary.currency)}
          </div>
          <div className="cg-kpi-meta">Across active & in-review contracts</div>
        </div>
        <div className="cg-card" style={{ borderLeft: '4px solid var(--cg-amber)' }}>
          <div className="cg-kpi-label">Upcoming Notice Deadlines</div>
          <div className="cg-kpi-value">{summary.upcomingNoticeDeadlines60d}</div>
          <div className="cg-kpi-meta">
            {summary.upcomingNoticeDeadlines30d} within 30 days · distinct from expiry dates
          </div>
        </div>
        <div className="cg-card">
          <div className="cg-kpi-label">Pending Approvals</div>
          <div className="cg-kpi-value">{summary.pendingApprovalsCount}</div>
          <div className="cg-kpi-meta">Human reviewer sign-offs awaiting decision</div>
        </div>
      </div>

      {/* Spend Breakdown + Renewal / Notice Timeline */}
      <div className="cg-grid-2" style={{ marginBottom: 18 }}>
        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <DollarSign size={16} color="var(--cg-teal)" /> Vendor Spend by Department
            </span>
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              onClick={() => onNavigate('vendors')}
            >
              Vendor Directory <ArrowRight size={12} />
            </button>
          </h2>
          {summary.spendByDepartment.length === 0 ? (
            <div className="cg-empty">No active contract spend recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {summary.spendByDepartment.map((dept) => {
                const pct = Math.round((dept.annualizedSpend / maxDeptSpend) * 100);
                return (
                  <div key={dept.department}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                      <strong>{dept.department}</strong>
                      <span>
                        {formatMoney(dept.annualizedSpend, summary.currency)} ({dept.contractCount})
                      </span>
                    </div>
                    <div style={{ height: 8, background: '#e2e8f0', borderRadius: 999, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: 'var(--cg-navy)',
                          borderRadius: 999,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <CalendarClock size={16} color="var(--cg-amber)" /> Cancellation Notice vs. Expiry Timeline
            </span>
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              onClick={() => onNavigate('renewal')}
            >
              Renewal Center <ArrowRight size={12} />
            </button>
          </h2>
          {noticeDeadlines.length === 0 ? (
            <div className="cg-empty">No cancellation notice deadlines in the next 90 days.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {noticeDeadlines.slice(0, 5).map((item) => {
                const left = daysUntil(item.dueDate);
                const urgent = left <= 15;
                return (
                  <div
                    key={item.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      border: '1px solid var(--cg-border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{item.contractTitle}</div>
                      <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 2 }}>
                        <span className={`cg-badge ${urgent ? 'cg-badge-red' : 'cg-badge-amber'}`}>
                          Notice {item.deadlineType.replace('NOTICE_', '')}: {item.dueDate}
                        </span>{' '}
                        <span className="cg-badge cg-badge-navy">
                          Expiry: {item.expiryDate}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => onNavigate('vault', { contractId: item.contractId })}
                    >
                      Open
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Pending Approvals + Notifications + Recent Activity */}
      <div className="cg-grid-2">
        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Bell size={16} color="var(--cg-teal)" /> Notifications & Pending Approvals
            </span>
          </h2>
          {pendingApprovals.length > 0 && (
            <div className="cg-alert cg-alert-amber" style={{ marginBottom: 12 }}>
              <ClipboardCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1 }}>
                <strong>{pendingApprovals.length} pending human approval(s)</strong>
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  Next: {pendingApprovals[0]!.contractTitle || pendingApprovals[0]!.contractId} ({pendingApprovals[0]!.requiredRole})
                </div>
              </div>
              <button
                type="button"
                className="cg-btn cg-btn-primary cg-btn-sm"
                onClick={() => onNavigate('review')}
              >
                Queue
              </button>
            </div>
          )}
          {notifications.length === 0 ? (
            <div className="cg-empty">No notifications yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {notifications.slice(0, 5).map((n) => (
                <div
                  key={n.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: n.isRead ? '#f8fafc' : 'var(--cg-teal-soft)',
                    border: '1px solid var(--cg-border)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    alignItems: 'flex-start',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{n.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 2 }}>
                      {n.message}
                    </div>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => handleMarkRead(n.id)}
                      title="Mark as read"
                    >
                      <CheckCircle2 size={13} /> Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <History size={16} color="var(--cg-navy)" /> Recent Audit Activity
            </span>
          </h2>
          {auditEvents.length === 0 ? (
            <div className="cg-empty">No recent contract audit events recorded.</div>
          ) : (
            <div className="cg-table-wrap">
              <table className="cg-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Role</th>
                    <th>Entity</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td>
                        <span className="cg-badge cg-badge-navy">{ev.action}</span>
                      </td>
                      <td>{ev.actorRole}</td>
                      <td>{ev.entityType}</td>
                      <td style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                        {new Date(ev.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
