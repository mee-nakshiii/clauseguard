import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CalendarClock, CheckCircle2, RefreshCw } from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { MfeMountProps, NotificationItem, RenewalDeadline } from '@clauseguard/domain';

function daysDelta(isoDate: string): number {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const [y, m, d] = isoDate.split('-').map(Number);
  return Math.round((Date.UTC(y!, m! - 1, d!) - todayUtc) / 86_400_000);
}

export const RenewalAlertsApp: React.FC<MfeMountProps> = ({
  token,
  organizationId,
  bffBaseUrl,
  onUnauthorized,
  onNavigate,
}) => {
  const client = useMemo(
    () =>
      new ClauseGuardApiClient({
        baseUrl: bffBaseUrl,
        getToken: () => token,
        getOrganizationId: () => organizationId,
        onUnauthorized,
      }),
    [bffBaseUrl, token, organizationId, onUnauthorized]
  );

  const [daysWindow, setDaysWindow] = useState(90);
  const [deadlines, setDeadlines] = useState<RenewalDeadline[]>([]);
  const [cacheStatus, setCacheStatus] = useState<string>('');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dlRes, nRes] = await Promise.all([
        client.listUpcomingDeadlines(daysWindow),
        client.listNotifications(),
      ]);
      setDeadlines(dlRes.deadlines);
      setCacheStatus(dlRes.cacheStatus || '');
      setNotifications(nRes.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load renewal deadlines.');
    } finally {
      setLoading(false);
    }
  }, [client, daysWindow]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleMarkRead = async (id: string) => {
    try {
      await client.markNotificationRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Renewal & Notice Deadline Center</h1>
          <p className="cg-page-subtitle">
            Tracks 60/30/15-day cancellation notice milestones separately from contract expiry dates.
            {cacheStatus && (
              <>
                {' '}
                · Redis cache: <span className="cg-badge cg-badge-teal">{cacheStatus}</span>
              </>
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            className="cg-select"
            style={{ width: 140 }}
            value={daysWindow}
            onChange={(e) => setDaysWindow(Number(e.target.value))}
          >
            <option value={30}>Next 30 days</option>
            <option value={60}>Next 60 days</option>
            <option value={90}>Next 90 days</option>
            <option value={180}>Next 180 days</option>
            <option value={365}>Next 365 days</option>
          </select>
          <button type="button" className="cg-btn cg-btn-secondary" onClick={loadData}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="cg-alert cg-alert-red" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      <div className="cg-split-pane">
        {/* Deadlines List */}
        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <CalendarClock size={16} color="var(--cg-amber)" /> Upcoming Deadlines ({deadlines.length})
            </span>
          </h2>
          {loading ? (
            <div className="cg-skeleton" style={{ height: 140 }} />
          ) : deadlines.length === 0 ? (
            <div className="cg-empty">No upcoming deadlines within {daysWindow} days.</div>
          ) : (
            <div className="cg-table-wrap">
              <table className="cg-table">
                <thead>
                  <tr>
                    <th>Contract</th>
                    <th>Milestone</th>
                    <th>Due / Countdown</th>
                    <th>Notice vs. Expiry</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {deadlines.map((d) => {
                    const delta = daysDelta(d.dueDate);
                    const isNotice = d.deadlineType !== 'EXPIRY_DATE';
                    const countdownLabel =
                      delta < 0
                        ? `Overdue by ${Math.abs(delta)}d`
                        : delta === 0
                          ? 'Due today'
                          : `In ${delta}d`;
                    return (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.contractTitle}</strong>
                          <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                            {d.vendorName} · {d.autoRenew ? 'Auto-renew' : 'Manual'}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`cg-badge ${
                              isNotice ? 'cg-badge-amber' : 'cg-badge-navy'
                            }`}
                          >
                            {d.deadlineType}
                          </span>
                        </td>
                        <td>
                          <strong>{d.dueDate}</strong>
                          <div>
                            <span
                              className={`cg-badge ${
                                delta <= 0
                                  ? 'cg-badge-red'
                                  : delta <= 15
                                    ? 'cg-badge-amber'
                                    : 'cg-badge-teal'
                              }`}
                            >
                              {countdownLabel}
                            </span>
                          </div>
                        </td>
                        <td style={{ fontSize: 12 }}>
                          <div>
                            Notice cutoff: <strong>{d.cancellationNoticeDeadline}</strong>
                          </div>
                          <div>
                            Expiry date: <strong>{d.expiryDate}</strong>
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="cg-btn cg-btn-primary cg-btn-sm"
                            onClick={() => onNavigate('vault', { contractId: d.contractId })}
                          >
                            Contract
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Notifications Panel */}
        <div className="cg-card">
          <h2 className="cg-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Bell size={16} color="var(--cg-teal)" /> In-App Notifications
            </span>
            <span className="cg-badge cg-badge-navy">{unreadCount} unread</span>
          </h2>
          {notifications.length === 0 ? (
            <div className="cg-empty">No notifications recorded for your user yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {notifications.map((n) => (
                <div
                  key={n.id}
                  style={{
                    padding: 11,
                    borderRadius: 8,
                    border: '1px solid var(--cg-border)',
                    background: n.isRead ? '#f8fafc' : 'var(--cg-teal-soft)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{n.title}</strong>
                    <span className={`cg-badge ${n.isRead ? 'cg-badge-navy' : 'cg-badge-teal'}`}>
                      {n.isRead ? 'Read' : 'Unread'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--cg-text-muted)', marginTop: 4 }}>
                    {n.message}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    {!n.isRead && (
                      <button
                        type="button"
                        className="cg-btn cg-btn-secondary cg-btn-sm"
                        onClick={() => handleMarkRead(n.id)}
                      >
                        <CheckCircle2 size={12} /> Mark as Read
                      </button>
                    )}
                    {n.contractId && (
                      <button
                        type="button"
                        className="cg-btn cg-btn-primary cg-btn-sm"
                        onClick={() => onNavigate('vault', { contractId: n.contractId! })}
                      >
                        View Contract
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default RenewalAlertsApp;
