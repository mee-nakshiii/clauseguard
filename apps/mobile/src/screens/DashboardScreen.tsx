import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ApprovalRequest,
  AuditEvent,
  DashboardSummary,
  NotificationItem,
  RenewalDeadline,
} from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import { daysUntilUtc, formatDeadlineType, formatMoney, formatRoleLabel } from '../utils/formatters';

interface Props {
  client: ClauseGuardApiClient;
  onOpenContract: (contractId: string) => void;
  onSwitchTab: (tab: 'vault' | 'approvals' | 'renewals' | 'vendors') => void;
}

export const DashboardScreen: React.FC<Props> = ({ client, onOpenContract, onSwitchTab }) => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [deadlines, setDeadlines] = useState<RenewalDeadline[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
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
        setDeadlines(dlRes.deadlines.filter((d) => d.deadlineType !== 'EXPIRY_DATE'));
        setPendingApprovals(appRes.approvals);
        setNotifications(notifRes.notifications);
        setAuditEvents(auditRes.events.slice(0, 5));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load enterprise dashboard.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client]
  );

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
      <View style={[sharedStyles.screenContainer, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={colors.teal} />
        <Text style={[sharedStyles.mutedText, { marginTop: 10 }]}>Loading enterprise summary...</Text>
      </View>
    );
  }

  if (error || !summary) {
    return (
      <ScrollView contentContainerStyle={sharedStyles.scrollContent}>
        <View style={sharedStyles.alertRed}>
          <Text style={{ color: colors.red }}>{error || 'Dashboard unavailable.'}</Text>
        </View>
        <Pressable onPress={() => void loadData()} style={sharedStyles.primaryBtn}>
          <Text style={sharedStyles.btnTextLight}>Retry</Text>
        </Pressable>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={sharedStyles.screenContainer}
      contentContainerStyle={sharedStyles.scrollContent}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} />
      }
    >
      {/* Integrated 2x2 Metrics Grid */}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <View style={[sharedStyles.panel, { width: '48%', marginBottom: 0 }]}>
          <Text style={sharedStyles.subtleText}>Active Contracts</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.navy, marginTop: 4 }}>
            {summary.activeContractsCount}
          </Text>
          <Text style={sharedStyles.subtleText}>{summary.totalContractsCount} total in vault</Text>
        </View>

        <View style={[sharedStyles.panel, { width: '48%', marginBottom: 0 }]}>
          <Text style={sharedStyles.subtleText}>Annualized Spend</Text>
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.navy, marginTop: 4 }}>
            {formatMoney(summary.annualizedVendorSpend, summary.currency)}
          </Text>
          <Text style={sharedStyles.subtleText}>Active &amp; in review</Text>
        </View>

        <View style={[sharedStyles.panel, { width: '48%', marginBottom: 0 }]}>
          <Text style={sharedStyles.subtleText}>Notice Deadlines</Text>
          <Text
            style={{
              fontSize: 22,
              fontWeight: '700',
              color: summary.upcomingNoticeDeadlines30d > 0 ? colors.amber : colors.navy,
              marginTop: 4,
            }}
          >
            {summary.upcomingNoticeDeadlines60d}
          </Text>
          <Text style={sharedStyles.subtleText}>
            {summary.upcomingNoticeDeadlines30d} within 30 days
          </Text>
        </View>

        <View style={[sharedStyles.panel, { width: '48%', marginBottom: 0 }]}>
          <Text style={sharedStyles.subtleText}>Pending Approvals</Text>
          <Text style={{ fontSize: 22, fontWeight: '700', color: colors.navy, marginTop: 4 }}>
            {summary.pendingApprovalsCount}
          </Text>
          <Text style={sharedStyles.subtleText}>Human sign-offs</Text>
        </View>
      </View>

      {pendingApprovals.length > 0 && (
        <View style={sharedStyles.alertAmber}>
          <View style={sharedStyles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: colors.amber, fontSize: 13.5 }}>
                {pendingApprovals.length} approval(s) awaiting human sign-off
              </Text>
              <Text style={[sharedStyles.mutedText, { marginTop: 2 }]}>
                Next: {pendingApprovals[0]!.contractTitle} ({formatRoleLabel(pendingApprovals[0]!.requiredRole)})
              </Text>
            </View>
            <Pressable
              onPress={() => onSwitchTab('approvals')}
              style={sharedStyles.primaryBtn}
            >
              <Text style={sharedStyles.btnTextLight}>Review</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Upcoming Cancellation Cutoffs */}
      <View style={sharedStyles.panel}>
        <View style={sharedStyles.rowBetween}>
          <Text style={sharedStyles.sectionHeading}>Cancellation Notice vs. Expiry</Text>
          <Pressable onPress={() => onSwitchTab('renewals')}>
            <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 13 }}>All</Text>
          </Pressable>
        </View>
        {deadlines.length === 0 ? (
          <Text style={sharedStyles.mutedText}>No notice deadlines in the next 90 days.</Text>
        ) : (
          deadlines.slice(0, 4).map((d) => {
            const left = daysUntilUtc(d.dueDate);
            return (
              <Pressable
                key={d.id}
                onPress={() => onOpenContract(d.contractId)}
                style={sharedStyles.dividerRow}
              >
                <View style={sharedStyles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '600', color: colors.navy, fontSize: 13.5 }}>
                      {d.contractTitle}
                    </Text>
                    <Text
                      style={{
                        color: left <= 15 ? colors.red : colors.amber,
                        fontWeight: '600',
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {formatDeadlineType(d.deadlineType)}: {d.dueDate}
                    </Text>
                    <Text style={sharedStyles.subtleText}>Expiry date: {d.expiryDate}</Text>
                  </View>
                  <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 12.5 }}>Open</Text>
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      {/* Department Spend */}
      <View style={sharedStyles.panel}>
        <View style={sharedStyles.rowBetween}>
          <Text style={sharedStyles.sectionHeading}>Vendor Spend by Department</Text>
          <Pressable onPress={() => onSwitchTab('vendors')}>
            <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 13 }}>Vendors</Text>
          </Pressable>
        </View>
        {summary.spendByDepartment.length === 0 ? (
          <Text style={sharedStyles.mutedText}>No department spend recorded.</Text>
        ) : (
          summary.spendByDepartment.map((dept) => (
            <View key={dept.department} style={sharedStyles.dividerRow}>
              <View style={sharedStyles.rowBetween}>
                <Text style={{ fontWeight: '600', color: colors.text }}>{dept.department}</Text>
                <Text style={sharedStyles.mutedText}>
                  {formatMoney(dept.annualizedSpend, summary.currency)} ({dept.contractCount})
                </Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Notifications */}
      <View style={sharedStyles.panel}>
        <Text style={sharedStyles.sectionHeading}>Notifications</Text>
        {notifications.length === 0 ? (
          <Text style={sharedStyles.mutedText}>No notifications yet.</Text>
        ) : (
          notifications.slice(0, 4).map((n) => (
            <View key={n.id} style={sharedStyles.dividerRow}>
              <View style={sharedStyles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontWeight: n.isRead ? '500' : '700',
                      color: colors.navy,
                      fontSize: 13,
                    }}
                  >
                    {n.title}
                  </Text>
                  <Text style={[sharedStyles.subtleText, { marginTop: 2 }]}>{n.message}</Text>
                </View>
                {!n.isRead && (
                  <Pressable
                    onPress={() => void handleMarkRead(n.id)}
                    style={sharedStyles.secondaryBtn}
                  >
                    <Text style={sharedStyles.btnTextDark}>Read</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))
        )}
      </View>

      {/* Recent Audit Events */}
      <View style={sharedStyles.panel}>
        <Text style={sharedStyles.sectionHeading}>Recent Activity</Text>
        {auditEvents.length === 0 ? (
          <Text style={sharedStyles.mutedText}>No audit events recorded.</Text>
        ) : (
          auditEvents.map((ev) => (
            <View key={ev.id} style={sharedStyles.dividerRow}>
              <Text style={{ fontWeight: '600', fontSize: 13, color: colors.text }}>
                {ev.action.replace(/_/g, ' ')}
              </Text>
              <Text style={sharedStyles.subtleText}>
                {formatRoleLabel(ev.actorRole)} · {new Date(ev.createdAt).toLocaleString()}
              </Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
};
