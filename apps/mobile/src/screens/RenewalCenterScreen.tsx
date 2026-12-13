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
import type { NotificationItem, RenewalDeadline } from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import { daysUntilUtc, formatDeadlineType } from '../utils/formatters';

interface Props {
  client: ClauseGuardApiClient;
  onOpenContract: (contractId: string) => void;
}

const WINDOWS = [30, 60, 90, 180] as const;

export const RenewalCenterScreen: React.FC<Props> = ({ client, onOpenContract }) => {
  const [daysWindow, setDaysWindow] = useState<number>(90);
  const [deadlines, setDeadlines] = useState<RenewalDeadline[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [dlRes, notifRes] = await Promise.all([
          client.listUpcomingDeadlines(daysWindow),
          client.listNotifications(),
        ]);
        setDeadlines(dlRes.deadlines);
        setNotifications(notifRes.notifications);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load renewal deadlines.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, daysWindow]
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

  return (
    <ScrollView
      style={sharedStyles.screenContainer}
      contentContainerStyle={sharedStyles.scrollContent}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} />
      }
    >
      <View style={sharedStyles.alertTeal}>
        <Text style={{ color: '#115E59', fontSize: 12.5 }}>
          60/30/15-day reminder dates trigger ahead of the cancellation notice cutoff, which precedes
          the contract expiry date.
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        {WINDOWS.map((w) => {
          const active = daysWindow === w;
          return (
            <Pressable
              key={w}
              onPress={() => setDaysWindow(w)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: active ? colors.teal : colors.borderStrong,
                backgroundColor: active ? colors.tealSoft : colors.surface,
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontWeight: '600',
                  color: active ? colors.tealHover : colors.textMuted,
                }}
              >
                Next {w}d
              </Text>
            </Pressable>
          );
        })}
      </View>

      {error && (
        <View style={sharedStyles.alertRed}>
          <Text style={{ color: colors.red }}>{error}</Text>
        </View>
      )}

      {loading ? (
        <ActivityIndicator size="large" color={colors.teal} style={{ marginTop: 24 }} />
      ) : (
        <>
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>Upcoming Deadlines ({deadlines.length})</Text>
            {deadlines.length === 0 ? (
              <Text style={sharedStyles.mutedText}>
                No milestones in the next {daysWindow} days.
              </Text>
            ) : (
              deadlines.map((d) => {
                const delta = daysUntilUtc(d.dueDate);
                const isExpiry = d.deadlineType === 'EXPIRY_DATE';
                return (
                  <Pressable
                    key={d.id}
                    onPress={() => onOpenContract(d.contractId)}
                    style={sharedStyles.dividerRow}
                  >
                    <View style={sharedStyles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 14 }}>
                          {d.contractTitle}
                        </Text>
                        <Text style={sharedStyles.subtleText}>
                          {d.vendorName} · {d.autoRenew ? 'Auto-renew' : 'Manual renewal'}
                        </Text>
                        <Text
                          style={{
                            marginTop: 4,
                            fontSize: 12.5,
                            fontWeight: '600',
                            color: isExpiry ? colors.navy : colors.amber,
                          }}
                        >
                          {formatDeadlineType(d.deadlineType)}: {d.dueDate} (
                          {delta < 0
                            ? `Overdue ${Math.abs(delta)}d`
                            : delta === 0
                              ? 'Due today'
                              : `In ${delta}d`}
                          )
                        </Text>
                        <Text style={sharedStyles.subtleText}>
                          Notice cutoff: {d.cancellationNoticeDeadline} · Expiry: {d.expiryDate}
                        </Text>
                      </View>
                      <Text style={{ color: colors.teal, fontWeight: '600', fontSize: 12.5 }}>
                        Open
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>

          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>
              In-App Notifications ({notifications.filter((n) => !n.isRead).length} unread)
            </Text>
            {notifications.length === 0 ? (
              <Text style={sharedStyles.mutedText}>No notifications yet.</Text>
            ) : (
              notifications.map((n) => (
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
                        <Text style={sharedStyles.btnTextDark}>Mark Read</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
};
