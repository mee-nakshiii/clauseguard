import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  FileText,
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
  onNavigate: (view: string, params?: { contractId?: string | null }) => void;
}

function formatMoney(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDeadlineType(type: string): string {
  switch (type) {
    case 'NOTICE_60D':
      return '60-Day Notice Reminder';
    case 'NOTICE_30D':
      return '30-Day Notice Reminder';
    case 'NOTICE_15D':
      return '15-Day Notice Reminder';
    case 'CANCELLATION_DEADLINE':
      return 'Cancellation Cutoff';
    case 'EXPIRY_DATE':
      return 'Contract Expiry';
    default:
      return type;
  }
}

function formatRole(role: string): string {
  switch (role) {
    case 'LEGAL_REVIEWER':
      return 'Legal Reviewer';
    case 'FINANCE_REVIEWER':
      return 'Finance Reviewer';
    case 'DEPARTMENT_OWNER':
      return 'Department Owner';
    case 'ADMIN':
      return 'Admin';
    default:
      return role;
  }
}

function daysUntil(isoDate: string): number {
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const [y, m, d] = isoDate.split('-').map(Number);
  return Math.round((Date.UTC(y!, m! - 1, d!) - todayUtc) / 86_400_000);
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
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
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
            <p className="cg-page-subtitle">Loading portfolio summary...</p>
          </div>
        </div>
        <div className="cg-metric-strip">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="cg-metric-cell">
              <div className="cg-skeleton" style={{ width: '50%', marginBottom: 10 }} />
              <div className="cg-skeleton" style={{ width: '40%', height: 24 }} />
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
          <AlertTriangle size={16} />
          <span>{error || 'Dashboard data unavailable.'}</span>
        </div>
        <button type="button" className="cg-btn cg-btn-primary" onClick={loadData}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  const maxDeptSpend = Math.max(...summary.spendByDepartment.map((d) => d.annualizedSpend), 1);
  const noticeDeadlines = deadlines.filter((d) => d.deadlineType !== 'EXPIRY_DATE');

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Enterprise Contract Overview</h1>
          <p className="cg-page-subtitle">
            Portfolio obligations, upcoming cancellation cutoffs, and active vendor spend.
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="cg-btn cg-btn-secondary" onClick={loadData}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button
            type="button"
            className="cg-btn cg-btn-secondary"
            onClick={() => onNavigate('review')}
          >
            <ClipboardCheck size={13} /> Pending Approvals ({summary.pendingApprovalsCount})
          </button>
          <button
            type="button"
            className="cg-btn cg-btn-accent"
            onClick={() => onNavigate('vault', { contractId: null })}
          >
            <FileText size={13} /> Open Contract Vault
          </button>
        </div>
      </div>

      {/* Restrained 4-column metric bar */}
      <div className="cg-metric-strip">
        <div className="cg-metric-cell">
          <div className="cg-kpi-label">Active Contracts</div>
          <div className="cg-kpi-value">{summary.activeContractsCount}</div>
          <div className="cg-kpi-meta">{summary.totalContractsCount} total in vault</div>
        </div>
        <div className="cg-metric-cell">
          <div className="cg-kpi-label">Annualized Vendor Spend</div>
          <div className="cg-kpi-value">
            {formatMoney(summary.annualizedVendorSpend, summary.currency)}
          </div>
          <div className="cg-kpi-meta">Active &amp; in-review agreements</div>
        </div>
        <div className="cg-metric-cell">
          <div className="cg-kpi-label">Upcoming Notice Deadlines</div>
          <div className="cg-kpi-value" style={{ color: summary.upcomingNoticeDeadlines30d > 0 ? 'var(--cg-amber)' : 'var(--cg-navy)' }}>
            {summary.upcomingNoticeDeadlines60d}
          </div>
          <div className="cg-kpi-meta">
            {summary.upcomingNoticeDeadlines30d} within 30 days (before expiry)
          </div>
        </div>
        <div className="cg-metric-cell">
          <div className="cg-kpi-label">Pending Approvals</div>
          <div className="cg-kpi-value">{summary.pendingApprovalsCount}</div>
          <div className="cg-kpi-meta">Human reviewer sign-offs</div>
        </div>
      </div>

      {/* Two-column operational workspace */}
      <div className="cg-grid-2" style={{ marginBottom: 18 }}>
        <div className="cg-card">
          <div className="cg-section-header">
            <h2>Vendor Spend by Department</h2>
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              onClick={() => onNavigate('vendors')}
            >
              Directory <ArrowRight size={12} />
            </button>
          </div>
          {summary.spendByDepartment.length === 0 ? (
            <div className="cg-empty">No active contract spend recorded.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {summary.spendByDepartment.map((dept) => {
                const pct = Math.round((dept.annualizedSpend / maxDeptSpend) * 100);
                return (
                  <div key={dept.department}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 13,
                        marginBottom: 5,
                      }}
                    >
                      <span style={{ fontWeight: 500 }}>{dept.department}</span>
                      <span className="cg-tabular" style={{ color: 'var(--cg-text-muted)' }}>
                        {formatMoney(dept.annualizedSpend, summary.currency)} · {dept.contractCount} contract(s)
                      </span>
                    </div>
                    <div
                      style={{
                        height: 6,
                        background: '#e2e8f0',
                        borderRadius: 999,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: 'var(--cg-navy)',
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
          <div className="cg-section-header">
            <h2>Cancellation Notice vs. Expiry Timeline</h2>
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              onClick={() => onNavigate('renewal')}
            >
              Renewal Center <ArrowRight size={12} />
            </button>
          </div>
          {noticeDeadlines.length === 0 ? (
            <div className="cg-empty">No cancellation notice milestones in the next 90 days.</div>
          ) : (
            <div>
              {noticeDeadlines.slice(0, 5).map((item) => {
                const left = daysUntil(item.dueDate);
                const urgent = left <= 15;
                return (
                  <div key={item.id} className="cg-list-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--cg-navy)' }}>
                        {item.contractTitle}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 3 }}>
                        <span
                          style={{
                            color: urgent ? 'var(--cg-red)' : 'var(--cg-amber)',
                            fontWeight: 600,
                          }}
                        >
                          {formatDeadlineType(item.deadlineType)}: {item.dueDate}
                        </span>{' '}
                        · Contract Expiry: <span className="cg-tabular">{item.expiryDate}</span>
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

      {/* Notifications + Recent Activity */}
      <div className="cg-grid-2">
        <div className="cg-card">
          <div className="cg-section-header">
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Bell size={15} color="var(--cg-teal)" /> Notifications &amp; Pending Queue
            </h2>
          </div>

          {pendingApprovals.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 6,
                background: 'var(--cg-amber-bg)',
                border: '1px solid var(--cg-amber-border)',
                marginBottom: 12,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                fontSize: 12.5,
              }}
            >
              <div>
                <strong>{pendingApprovals.length} approval(s) awaiting human sign-off</strong>
                <div style={{ color: 'var(--cg-text-muted)' }}>
                  Next: {pendingApprovals[0]!.contractTitle} ({formatRole(pendingApprovals[0]!.requiredRole)})
                </div>
              </div>
              <button
                type="button"
                className="cg-btn cg-btn-primary cg-btn-sm"
                onClick={() => onNavigate('review')}
              >
                Review
              </button>
            </div>
          )}

          {notifications.length === 0 ? (
            <div className="cg-empty">No notifications yet.</div>
          ) : (
            <div>
              {notifications.slice(0, 5).map((n) => (
                <div key={n.id} className="cg-list-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: n.isRead ? 500 : 600 }}>
                      {!n.isRead && (
                        <span
                          style={{
                            display: 'inline-block',
                            width: 7,
                            height: 7,
                            borderRadius: 999,
                            background: 'var(--cg-teal)',
                            marginRight: 6,
                          }}
                        />
                      )}
                      {n.title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 2 }}>
                      {n.message}
                    </div>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => handleMarkRead(n.id)}
                    >
                      <CheckCircle2 size={12} /> Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cg-card">
          <div className="cg-section-header">
            <h2>Recent Audit Activity</h2>
          </div>
          {auditEvents.length === 0 ? (
            <div className="cg-empty">No recent contract audit events.</div>
          ) : (
            <div className="cg-table-wrap">
              <table className="cg-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Actor Role</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{ev.action.replace(/_/g, ' ')}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)' }}>
                          {ev.entityType}
                        </div>
                      </td>
                      <td>{formatRole(ev.actorRole)}</td>
                      <td className="cg-tabular" style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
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
