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
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ApprovalRequest,
  ChecklistItem,
  ChecklistStatus,
  Contract,
  EnterpriseAnalysisDto,
  ExtractedDocumentView,
  RenewalDeadline,
  ReviewComment,
  ReviewerRole,
} from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import {
  daysUntilUtc,
  formatContractStatus,
  formatDeadlineType,
  formatMoney,
  formatRoleLabel,
} from '../utils/formatters';
import { openProtectedPdf } from '../utils/pdfPlatform';

interface Props {
  client: ClauseGuardApiClient;
  contractId: string;
  userRole: string;
  onBack: () => void;
}

type DetailTab = 'overview' | 'analysis' | 'review' | 'renewal';

const CHECKLIST_CYCLE: Record<ChecklistStatus, ChecklistStatus> = {
  PENDING: 'REVIEWED',
  REVIEWED: 'FLAGGED',
  FLAGGED: 'NOT_APPLICABLE',
  NOT_APPLICABLE: 'PENDING',
};

export const ContractDetailScreen: React.FC<Props> = ({
  client,
  contractId,
  userRole,
  onBack,
}) => {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [contract, setContract] = useState<Contract | null>(null);
  const [pagesView, setPagesView] = useState<ExtractedDocumentView | null>(null);
  const [analysis, setAnalysis] = useState<EnterpriseAnalysisDto | null>(null);
  const [checklists, setChecklists] = useState<ChecklistItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [deadlines, setDeadlines] = useState<RenewalDeadline[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'teal' | 'amber' | 'red';
    text: string;
    canRetryAi?: boolean;
  } | null>(null);

  const [showPagesModal, setShowPagesModal] = useState(false);
  const [newCheckTitle, setNewCheckTitle] = useState('');
  const [newComment, setNewComment] = useState('');
  const [decisionTarget, setDecisionTarget] = useState<{
    approval: ApprovalRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');

  const loadDetail = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const cRes = await client.getContract(contractId);
        setContract(cRes.contract);

        const [pagesRes, analysisRes, chkRes, appRes, cmtRes, dlRes] = await Promise.allSettled([
          cRes.contract.hasPdf ? client.getContractPages(contractId) : Promise.resolve(null),
          client.getContractAnalysis(contractId),
          client.listChecklists(contractId),
          client.listApprovals(contractId),
          client.listContractComments(contractId),
          client.listUpcomingDeadlines(365),
        ]);

        setPagesView(pagesRes.status === 'fulfilled' ? pagesRes.value : null);
        setAnalysis(analysisRes.status === 'fulfilled' ? analysisRes.value.analysis : null);
        setChecklists(chkRes.status === 'fulfilled' ? chkRes.value.checklists : []);
        setApprovals(appRes.status === 'fulfilled' ? appRes.value.approvals : []);
        setComments(cmtRes.status === 'fulfilled' ? cmtRes.value.comments : []);
        setDeadlines(
          dlRes.status === 'fulfilled'
            ? dlRes.value.deadlines.filter((d) => d.contractId === contractId)
            : []
        );
      } catch (err) {
        setBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Unable to load contract details.',
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, contractId]
  );

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleRunAnalysis = async () => {
    if (!contract) return;
    const prevAnalysis = analysis;
    setAnalyzing(true);
    setBanner(null);
    try {
      const res = await client.analyzeContract(contract.id, false);
      setAnalysis(res.analysis);
      setTab('analysis');
      setBanner({
        type: res.analysis.isLiveAi ? 'teal' : 'amber',
        text: res.analysis.isLiveAi
          ? `Live AI analysis ready (${res.analysis.model}). Suggestions require human confirmation.`
          : 'Live AI key not configured; deterministic fallback notice displayed.',
      });
    } catch (err) {
      const msg =
        err instanceof ApiClientError ? err.message : 'AI analysis failed. Please retry.';
      setBanner({
        type: 'red',
        text: prevAnalysis
          ? `${msg} Previous analysis (${new Date(prevAnalysis.generatedAt).toLocaleString()}) preserved below.`
          : msg,
        canRetryAi: true,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleOpenPdf = async () => {
    if (!contract) return;
    setOpeningPdf(true);
    try {
      const statusText = await openProtectedPdf(
        client,
        `/api/v1/contracts/${contract.id}/document`,
        pagesView?.originalFileName || `${contract.contractNumber}.pdf`
      );
      setBanner({ type: 'teal', text: statusText });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to open protected PDF.',
      });
    } finally {
      setOpeningPdf(false);
    }
  };

  const handleCycleChecklist = async (item: ChecklistItem) => {
    try {
      const next = CHECKLIST_CYCLE[item.status];
      await client.updateChecklistItem(item.id, { status: next });
      const res = await client.listChecklists(contractId);
      setChecklists(res.checklists);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to update checklist item.',
      });
    }
  };

  const handleAddChecklist = async () => {
    if (!contract || !newCheckTitle.trim()) return;
    try {
      await client.createChecklistItem(contract.id, {
        clauseCategory: 'General',
        title: newCheckTitle.trim(),
        assignedRole: (userRole === 'LEGAL_REVIEWER' ||
        userRole === 'FINANCE_REVIEWER' ||
        userRole === 'DEPARTMENT_OWNER'
          ? userRole
          : 'LEGAL_REVIEWER') as ReviewerRole,
      });
      setNewCheckTitle('');
      const res = await client.listChecklists(contract.id);
      setChecklists(res.checklists);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to add checklist item.',
      });
    }
  };

  const handleAddComment = async () => {
    if (!contract || !newComment.trim()) return;
    try {
      await client.addContractComment(contract.id, { comment: newComment.trim() });
      setNewComment('');
      const res = await client.listContractComments(contract.id);
      setComments(res.comments);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to post comment.',
      });
    }
  };

  const handleConfirmDecision = async () => {
    if (!decisionTarget) return;
    try {
      await client.decideApproval(decisionTarget.approval.id, {
        decision: decisionTarget.decision,
        decisionNotes: decisionNotes.trim(),
      });
      setDecisionTarget(null);
      setDecisionNotes('');
      await loadDetail();
      setBanner({
        type: 'teal',
        text: `Recorded human ${decisionTarget.decision.toLowerCase()} decision.`,
      });
    } catch (err) {
      setDecisionTarget(null);
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Approval decision rejected by server.',
      });
    }
  };

  if (loading) {
    return (
      <View style={[sharedStyles.screenContainer, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color={colors.teal} />
      </View>
    );
  }

  if (!contract) {
    return (
      <ScrollView contentContainerStyle={sharedStyles.scrollContent}>
        <Pressable onPress={onBack} style={[sharedStyles.secondaryBtn, { marginBottom: 12 }]}>
          <Text style={sharedStyles.btnTextDark}>← Back to Contracts</Text>
        </Pressable>
        <View style={sharedStyles.alertRed}>
          <Text style={{ color: colors.red }}>Contract could not be loaded.</Text>
        </View>
      </ScrollView>
    );
  }

  const noticeDaysLeft = daysUntilUtc(contract.cancellationNoticeDeadline);

  return (
    <View style={sharedStyles.screenContainer}>
      {/* Sticky Detail Header */}
      <View
        style={{
          paddingHorizontal: 16,
          paddingVertical: 10,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <Pressable onPress={onBack} style={sharedStyles.secondaryBtn}>
          <Text style={sharedStyles.btnTextDark}>← Back</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 14 }} numberOfLines={1}>
            {contract.title}
          </Text>
          <Text style={sharedStyles.subtleText} numberOfLines={1}>
            {contract.contractNumber} · {formatContractStatus(contract.status)}
          </Text>
        </View>
      </View>

      {/* Segmented Sub-tabs */}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        {(
          [
            { key: 'overview', label: 'Overview' },
            { key: 'analysis', label: 'AI Clauses' },
            { key: 'review', label: 'Review' },
            { key: 'renewal', label: 'Renewals' },
          ] as const
        ).map((t) => {
          const active = tab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={{
                flex: 1,
                paddingVertical: 10,
                alignItems: 'center',
                borderBottomWidth: 2,
                borderBottomColor: active ? colors.teal : 'transparent',
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontWeight: active ? '700' : '500',
                  color: active ? colors.navy : colors.textSubtle,
                }}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={sharedStyles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadDetail(true)} />
        }
      >
        {banner && (
          <View
            style={
              banner.type === 'red'
                ? sharedStyles.alertRed
                : banner.type === 'amber'
                  ? sharedStyles.alertAmber
                  : sharedStyles.alertTeal
            }
          >
            <Text
              style={{
                fontSize: 13,
                color:
                  banner.type === 'red'
                    ? colors.red
                    : banner.type === 'amber'
                      ? colors.amber
                      : '#115E59',
              }}
            >
              {banner.text}
            </Text>
            {banner.canRetryAi && (
              <Pressable
                onPress={handleRunAnalysis}
                style={[sharedStyles.secondaryBtn, { marginTop: 8 }]}
              >
                <Text style={sharedStyles.btnTextDark}>Retry AI Analysis</Text>
              </Pressable>
            )}
          </View>
        )}

        {tab === 'overview' && (
          <>
            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>Contract Record</Text>
              <View style={sharedStyles.dividerRow}>
                <Text style={sharedStyles.subtleText}>Vendor</Text>
                <Text style={{ fontWeight: '600', color: colors.navy }}>
                  {contract.vendorName || '—'}
                </Text>
              </View>
              <View style={sharedStyles.dividerRow}>
                <Text style={sharedStyles.subtleText}>Department &amp; Status</Text>
                <Text style={{ fontWeight: '600', color: colors.navy }}>
                  {contract.department} · {formatContractStatus(contract.status)}
                </Text>
              </View>
              <View style={sharedStyles.dividerRow}>
                <Text style={sharedStyles.subtleText}>Annualized Value</Text>
                <Text style={{ fontWeight: '700', color: colors.navy }}>
                  {formatMoney(contract.annualizedValue, contract.currency)} (
                  {contract.currency} {contract.contractValue.toLocaleString()} /{' '}
                  {contract.billingCycle.toLowerCase()})
                </Text>
              </View>
              <View style={sharedStyles.dividerRow}>
                <Text style={sharedStyles.subtleText}>Contract Term</Text>
                <Text style={{ fontWeight: '600', color: colors.navy }}>
                  {contract.startDate} → {contract.expiryDate} (
                  {contract.autoRenew ? 'Auto-renew enabled' : 'Manual renewal'})
                </Text>
              </View>
              <View style={[sharedStyles.dividerRow, { borderBottomWidth: 0 }]}>
                <Text style={sharedStyles.subtleText}>Cancellation Notice Deadline</Text>
                <Text
                  style={{
                    fontWeight: '700',
                    color: noticeDaysLeft <= 15 ? colors.red : colors.amber,
                  }}
                >
                  {contract.cancellationNoticeDeadline} ({contract.noticePeriodDays}d notice)
                </Text>
              </View>
            </View>

            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>Document &amp; Actions</Text>
              {contract.hasPdf ? (
                <View style={{ gap: 10 }}>
                  <Pressable
                    onPress={handleOpenPdf}
                    disabled={openingPdf}
                    style={sharedStyles.secondaryBtn}
                  >
                    <Text style={sharedStyles.btnTextDark}>
                      {openingPdf ? 'Opening PDF...' : 'Open / Download Protected PDF'}
                    </Text>
                  </Pressable>
                  {pagesView && (
                    <Pressable
                      onPress={() => setShowPagesModal(true)}
                      style={sharedStyles.secondaryBtn}
                    >
                      <Text style={sharedStyles.btnTextDark}>
                        Read Extracted Pages ({pagesView.pageCount})
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={handleRunAnalysis}
                    disabled={analyzing}
                    style={sharedStyles.accentBtn}
                  >
                    <Text style={sharedStyles.btnTextLight}>
                      {analyzing
                        ? 'Analyzing...'
                        : analysis
                          ? 'Re-run AI Analysis'
                          : 'Analyze Contract with AI'}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={sharedStyles.mutedText}>
                  No PDF uploaded for this contract yet. Upload a PDF in the Contract Vault web app
                  to unlock page extraction and AI analysis.
                </Text>
              )}
            </View>
          </>
        )}

        {tab === 'analysis' && (
          <View style={sharedStyles.panel}>
            <View style={sharedStyles.rowBetween}>
              <Text style={sharedStyles.sectionHeading}>Clause Analysis</Text>
              <Pressable
                onPress={handleRunAnalysis}
                disabled={!contract.hasPdf || analyzing}
                style={sharedStyles.secondaryBtn}
              >
                <Text style={sharedStyles.btnTextDark}>{analyzing ? 'Running...' : 'Run AI'}</Text>
              </Pressable>
            </View>

            {!analysis ? (
              <Text style={sharedStyles.mutedText}>
                No AI analysis stored yet. Tap Run AI to inspect clauses, risks, and cited excerpts.
              </Text>
            ) : (
              <>
                <View style={sharedStyles.alertAmber}>
                  <Text style={{ fontSize: 12, color: colors.amber }}>
                    {analysis.isLiveAi
                      ? `Live AI (${analysis.model})`
                      : 'Deterministic fallback'}
                    : AI suggestions require human confirmation and never approve contracts.
                  </Text>
                </View>
                <Text style={{ fontSize: 13.5, lineHeight: 20, marginBottom: 12 }}>
                  {analysis.summary}
                </Text>

                {analysis.findings.map((f, idx) => (
                  <View key={idx} style={sharedStyles.dividerRow}>
                    <View style={sharedStyles.rowBetween}>
                      <Text style={{ fontWeight: '700', color: colors.navy, flex: 1 }}>
                        {f.title}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '700',
                          color: f.severity === 'HIGH' ? colors.red : colors.amber,
                        }}
                      >
                        {f.severity}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, marginTop: 4, lineHeight: 19 }}>
                      {f.explanation}
                    </Text>
                    <Text style={[sharedStyles.subtleText, { marginTop: 6 }]}>
                      Page {f.pageNumber} · {f.citationVerified ? 'Verified quote' : 'Unverified'}
                    </Text>
                    <Text
                      style={{
                        marginTop: 4,
                        fontSize: 12,
                        fontStyle: 'italic',
                        color: colors.textMuted,
                        backgroundColor: colors.surfaceSubtle,
                        padding: 8,
                        borderLeftWidth: 2,
                        borderLeftColor: colors.navy,
                      }}
                    >
                      “{f.excerpt}”
                    </Text>
                  </View>
                ))}

                {analysis.missingOrAmbiguousClauses.length > 0 && (
                  <View style={{ marginTop: 12 }}>
                    <Text style={sharedStyles.sectionSubheading}>
                      Missing or Ambiguous Clauses
                    </Text>
                    {analysis.missingOrAmbiguousClauses.map((item, idx) => (
                      <Text key={idx} style={[sharedStyles.mutedText, { marginTop: 3 }]}>
                        • {item}
                      </Text>
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        )}

        {tab === 'review' && (
          <>
            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>
                Human Approvals ({approvals.length})
              </Text>
              {approvals.length === 0 ? (
                <Text style={sharedStyles.mutedText}>No approval requests yet.</Text>
              ) : (
                approvals.map((app) => (
                  <View key={app.id} style={sharedStyles.dividerRow}>
                    <View style={sharedStyles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '700', color: colors.navy }}>
                          {formatRoleLabel(app.requiredRole)} · {app.department}
                        </Text>
                        <Text style={sharedStyles.subtleText}>Status: {app.status}</Text>
                        {app.decisionNotes && (
                          <Text style={[sharedStyles.mutedText, { marginTop: 2 }]}>
                            Notes: {app.decisionNotes}
                          </Text>
                        )}
                      </View>
                    </View>
                    {app.status === 'PENDING' && (
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                        <Pressable
                          onPress={() => {
                            setDecisionNotes('');
                            setDecisionTarget({ approval: app, decision: 'APPROVED' });
                          }}
                          style={[sharedStyles.accentBtn, { flex: 1 }]}
                        >
                          <Text style={sharedStyles.btnTextLight}>Approve</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setDecisionNotes('');
                            setDecisionTarget({ approval: app, decision: 'REJECTED' });
                          }}
                          style={[sharedStyles.dangerBtn, { flex: 1 }]}
                        >
                          <Text style={{ color: colors.red, fontWeight: '600' }}>Reject</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>

            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>
                Clause Checklist ({checklists.length})
              </Text>
              {checklists.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => void handleCycleChecklist(item)}
                  style={sharedStyles.dividerRow}
                >
                  <View style={sharedStyles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '600', color: colors.text }}>{item.title}</Text>
                      <Text style={sharedStyles.subtleText}>
                        {item.clauseCategory} · {formatRoleLabel(item.assignedRole)}
                      </Text>
                    </View>
                    <View style={sharedStyles.badge}>
                      <Text style={sharedStyles.badgeText}>{item.status}</Text>
                    </View>
                  </View>
                </Pressable>
              ))}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <TextInput
                  style={[sharedStyles.input, { flex: 1 }]}
                  placeholder="Add checklist item..."
                  value={newCheckTitle}
                  onChangeText={setNewCheckTitle}
                />
                <Pressable onPress={() => void handleAddChecklist()} style={sharedStyles.primaryBtn}>
                  <Text style={sharedStyles.btnTextLight}>Add</Text>
                </Pressable>
              </View>
            </View>

            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>Review Comments ({comments.length})</Text>
              {comments.map((c) => (
                <View key={c.id} style={sharedStyles.dividerRow}>
                  <Text style={{ fontWeight: '600', color: colors.navy, fontSize: 12.5 }}>
                    {formatRoleLabel(c.authorRole)}
                    {c.pageNumber ? ` · Page ${c.pageNumber}` : ''}
                  </Text>
                  <Text style={{ fontSize: 13.5, marginTop: 2 }}>{c.comment}</Text>
                </View>
              ))}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <TextInput
                  style={[sharedStyles.input, { flex: 1 }]}
                  placeholder="Add review comment..."
                  value={newComment}
                  onChangeText={setNewComment}
                />
                <Pressable onPress={() => void handleAddComment()} style={sharedStyles.primaryBtn}>
                  <Text style={sharedStyles.btnTextLight}>Post</Text>
                </Pressable>
              </View>
            </View>
          </>
        )}

        {tab === 'renewal' && (
          <View style={sharedStyles.panel}>
            <Text style={sharedStyles.sectionHeading}>Renewal &amp; Notice Schedule</Text>
            {deadlines.length === 0 ? (
              <Text style={sharedStyles.mutedText}>No upcoming deadlines within 365 days.</Text>
            ) : (
              deadlines.map((d) => {
                const delta = daysUntilUtc(d.dueDate);
                return (
                  <View key={d.id} style={sharedStyles.dividerRow}>
                    <Text style={{ fontWeight: '700', color: colors.navy }}>
                      {formatDeadlineType(d.deadlineType)}
                    </Text>
                    <Text style={sharedStyles.mutedText}>
                      Due: {d.dueDate} ({delta < 0 ? `Overdue ${Math.abs(delta)}d` : `In ${delta}d`})
                    </Text>
                    <Text style={sharedStyles.subtleText}>
                      Notice Cutoff: {d.cancellationNoticeDeadline} · Expiry: {d.expiryDate}
                    </Text>
                  </View>
                );
              })
            )}
          </View>
        )}
      </ScrollView>

      {/* Extracted Pages Modal */}
      <Modal visible={showPagesModal} animationType="slide" onRequestClose={() => setShowPagesModal(false)}>
        <View style={sharedStyles.screenContainer}>
          <View
            style={{
              padding: 16,
              backgroundColor: colors.surface,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <Text style={sharedStyles.sectionHeading}>
              {pagesView?.originalFileName || 'Extracted Pages'}
            </Text>
            <Pressable onPress={() => setShowPagesModal(false)} style={sharedStyles.secondaryBtn}>
              <Text style={sharedStyles.btnTextDark}>Close</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={sharedStyles.scrollContent}>
            {pagesView?.pages.map((p) => (
              <View key={p.pageNumber} style={sharedStyles.panel}>
                <Text style={sharedStyles.sectionSubheading}>PAGE {p.pageNumber}</Text>
                <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>{p.text}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* Approval Decision Modal */}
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
              Confirm {decisionTarget?.decision === 'APPROVED' ? 'Approval' : 'Rejection'}
            </Text>
            <Text style={[sharedStyles.mutedText, { marginBottom: 10 }]}>
              Requires role: {decisionTarget ? formatRoleLabel(decisionTarget.approval.requiredRole) : ''}
            </Text>
            <TextInput
              style={[sharedStyles.input, { minHeight: 72, marginBottom: 12 }]}
              placeholder="Optional human review notes..."
              multiline
              value={decisionNotes}
              onChangeText={setDecisionNotes}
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
    </View>
  );
};
