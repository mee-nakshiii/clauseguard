import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type { ApprovalRequest, ChecklistItem, Contract } from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import { formatRoleLabel } from '../utils/formatters';

interface Props {
  client: ClauseGuardApiClient;
  activeRole: string;
  onOpenContract: (contractId: string) => void;
}

export const ReviewApprovalsScreen: React.FC<Props> = ({
  client,
  activeRole,
  onOpenContract,
}) => {
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [selectedContractId, setSelectedContractId] = useState<string>('');
  const [checklists, setChecklists] = useState<ChecklistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState<{ type: 'teal' | 'red'; text: string } | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    approval: ApprovalRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [notes, setNotes] = useState('');

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const [appRes, cRes] = await Promise.all([
          client.listPendingApprovals(),
          client.listContracts(),
        ]);
        setApprovals(appRes.approvals);
        setContracts(cRes.contracts);
        const firstId = appRes.approvals[0]?.contractId || cRes.contracts[0]?.id || '';
        setSelectedContractId((prev) => prev || firstId);
      } catch (err) {
        setBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Unable to load pending approvals.',
        });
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

  useEffect(() => {
    if (!selectedContractId) return;
    client
      .listChecklists(selectedContractId)
      .then((res) => setChecklists(res.checklists))
      .catch(() => setChecklists([]));
  }, [client, selectedContractId]);

  const handleConfirmDecision = async () => {
    if (!decisionTarget) return;
    try {
      await client.decideApproval(decisionTarget.approval.id, {
        decision: decisionTarget.decision,
        decisionNotes: notes.trim(),
      });
      setDecisionTarget(null);
      setNotes('');
      setBanner({
        type: 'teal',
        text: `Human ${decisionTarget.decision.toLowerCase()} recorded.`,
      });
      await loadData();
    } catch (err) {
      setDecisionTarget(null);
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Approval permission denied or request failed.',
      });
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
        <Text style={{ fontSize: 12.5, color: '#115E59' }}>
          Human Review Policy: AI never approves agreements. Signed in as{' '}
          <Text style={{ fontWeight: '700' }}>{formatRoleLabel(activeRole)}</Text>. Only reviewers
          holding the matching required role can approve or reject.
        </Text>
      </View>

      {banner && (
        <View style={banner.type === 'red' ? sharedStyles.alertRed : sharedStyles.alertTeal}>
          <Text style={{ color: banner.type === 'red' ? colors.red : '#115E59' }}>
            {banner.text}
          </Text>
        </View>
      )}

      {loading ? (
        <ActivityIndicator size="large" color={colors.teal} style={{ marginTop: 24 }} />
      ) : (
        <>
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>
              Pending Approval Queue ({approvals.length})
            </Text>
            {approvals.length === 0 ? (
              <Text style={sharedStyles.mutedText}>No pending approvals across organization.</Text>
            ) : (
              approvals.map((app) => {
                const canDecide = activeRole === app.requiredRole;
                return (
                  <View key={app.id} style={sharedStyles.dividerRow}>
                    <Pressable onPress={() => onOpenContract(app.contractId)}>
                      <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 14 }}>
                        {app.contractTitle}
                      </Text>
                    </Pressable>
                    <Text style={sharedStyles.subtleText}>
                      {app.department} · Required: {formatRoleLabel(app.requiredRole)}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                      <Pressable
                        onPress={() => {
                          setNotes('');
                          setDecisionTarget({ approval: app, decision: 'APPROVED' });
                        }}
                        style={[sharedStyles.accentBtn, { flex: 1, opacity: canDecide ? 1 : 0.65 }]}
                      >
                        <Text style={sharedStyles.btnTextLight}>Approve</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setNotes('');
                          setDecisionTarget({ approval: app, decision: 'REJECTED' });
                        }}
                        style={[sharedStyles.dangerBtn, { flex: 1, opacity: canDecide ? 1 : 0.65 }]}
                      >
                        <Text style={{ color: colors.red, fontWeight: '600' }}>Reject</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </View>

          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>Clause Review Checklist</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {contracts.slice(0, 8).map((c) => {
                  const active = selectedContractId === c.id;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => setSelectedContractId(c.id)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: active ? colors.teal : colors.borderStrong,
                        backgroundColor: active ? colors.tealSoft : colors.surface,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '600', color: colors.navy }}>
                        {c.contractNumber}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            {checklists.length === 0 ? (
              <Text style={sharedStyles.mutedText}>
                No checklist items recorded for selected contract.
              </Text>
            ) : (
              checklists.map((chk) => (
                <View key={chk.id} style={sharedStyles.dividerRow}>
                  <View style={sharedStyles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '600', color: colors.text }}>{chk.title}</Text>
                      <Text style={sharedStyles.subtleText}>
                        {chk.clauseCategory} · {formatRoleLabel(chk.assignedRole)}
                      </Text>
                    </View>
                    <View style={sharedStyles.badge}>
                      <Text style={sharedStyles.badgeText}>{chk.status}</Text>
                    </View>
                  </View>
                </View>
              ))
            )}
          </View>
        </>
      )}

      <Modal
        visible={Boolean(decisionTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setDecisionTarget(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>
              {decisionTarget?.decision === 'APPROVED' ? 'Approve Contract' : 'Reject Contract'}
            </Text>
            <Text style={[sharedStyles.mutedText, { marginBottom: 10 }]}>
              {decisionTarget?.approval.contractTitle} · Requires{' '}
              {decisionTarget ? formatRoleLabel(decisionTarget.approval.requiredRole) : ''}
            </Text>
            <TextInput
              style={[sharedStyles.input, { minHeight: 72, marginBottom: 12 }]}
              placeholder="Decision notes..."
              multiline
              value={notes}
              onChangeText={setNotes}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                onPress={() => setDecisionTarget(null)}
                style={[sharedStyles.secondaryBtn, { flex: 1 }]}
              >
                <Text style={sharedStyles.btnTextDark}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleConfirmDecision()}
                style={[
                  decisionTarget?.decision === 'APPROVED'
                    ? sharedStyles.accentBtn
                    : sharedStyles.dangerBtn,
                  { flex: 1 },
                ]}
              >
                <Text
                  style={
                    decisionTarget?.decision === 'APPROVED'
                      ? sharedStyles.btnTextLight
                      : { color: colors.red, fontWeight: '600' }
                  }
                >
                  Confirm
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};
