import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Flag,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ApprovalRequest,
  ChecklistItem,
  ChecklistStatus,
  Contract,
  MfeMountProps,
  ReviewComment,
  ReviewerRole,
} from '@clauseguard/domain';

export const ReviewApprovalApp: React.FC<MfeMountProps> = ({
  token,
  user,
  organizationId,
  bffBaseUrl,
  selectedContractId,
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

  const activeRole =
    user.memberships.find((m) => m.organizationId === organizationId)?.role ?? user.defaultRole;

  const [contracts, setContracts] = useState<Contract[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [activeContractId, setActiveContractId] = useState<string>(selectedContractId || '');
  const [checklists, setChecklists] = useState<ChecklistItem[]>([]);
  const [contractApprovals, setContractApprovals] = useState<ApprovalRequest[]>([]);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'teal' | 'red' | 'amber'; text: string } | null>(
    null
  );

  // Forms
  const [newCheckTitle, setNewCheckTitle] = useState('');
  const [newCheckCategory, setNewCheckCategory] = useState('Liability');
  const [newCheckRole, setNewCheckRole] = useState<ReviewerRole>('LEGAL_REVIEWER');
  const [newReqDept, setNewReqDept] = useState('Engineering');
  const [newReqRole, setNewReqRole] = useState<ReviewerRole>('LEGAL_REVIEWER');
  const [newComment, setNewComment] = useState('');
  const [newCommentPage, setNewCommentPage] = useState('');

  // Human confirmation modal for approval decision
  const [decisionTarget, setDecisionTarget] = useState<{
    approval: ApprovalRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, pRes] = await Promise.all([
        client.listContracts(),
        client.listPendingApprovals(),
      ]);
      setContracts(cRes.contracts);
      setPendingApprovals(pRes.approvals);
      if (!activeContractId) {
        const defaultId =
          selectedContractId || pRes.approvals[0]?.contractId || cRes.contracts[0]?.id || '';
        setActiveContractId(defaultId);
      }
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Failed to load review queues.',
      });
    } finally {
      setLoading(false);
    }
  }, [client, activeContractId, selectedContractId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const loadContractDetails = useCallback(
    async (contractId: string) => {
      if (!contractId) return;
      try {
        const [chkRes, appRes, cmtRes] = await Promise.all([
          client.listChecklists(contractId),
          client.listApprovals(contractId),
          client.listContractComments(contractId),
        ]);
        setChecklists(chkRes.checklists);
        setContractApprovals(appRes.approvals);
        setComments(cmtRes.comments);
      } catch (err) {
        setBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Failed to load contract review details.',
        });
      }
    },
    [client]
  );

  useEffect(() => {
    if (activeContractId) {
      void loadContractDetails(activeContractId);
    }
  }, [activeContractId, loadContractDetails]);

  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContractId || !newCheckTitle.trim()) return;
    setBanner(null);
    try {
      await client.createChecklistItem(activeContractId, {
        clauseCategory: newCheckCategory,
        title: newCheckTitle.trim(),
        assignedRole: newCheckRole,
      });
      setNewCheckTitle('');
      await loadContractDetails(activeContractId);
      setBanner({ type: 'teal', text: 'Checklist item added.' });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to add checklist item.',
      });
    }
  };

  const handleChecklistStatus = async (itemId: string, status: ChecklistStatus) => {
    setBanner(null);
    try {
      await client.updateChecklistItem(itemId, { status });
      await loadContractDetails(activeContractId);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to update checklist item.',
      });
    }
  };

  const handleCreateApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContractId) return;
    setBanner(null);
    try {
      await client.createApprovalRequest(activeContractId, {
        department: newReqDept,
        requiredRole: newReqRole,
      });
      await Promise.all([loadWorkspace(), loadContractDetails(activeContractId)]);
      setBanner({ type: 'teal', text: `Approval requested from ${newReqRole}.` });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Failed to request approval.',
      });
    }
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    setSubmittingDecision(true);
    setBanner(null);
    try {
      await client.decideApproval(decisionTarget.approval.id, {
        decision: decisionTarget.decision,
        decisionNotes: decisionNotes.trim(),
      });
      setDecisionTarget(null);
      setDecisionNotes('');
      await Promise.all([loadWorkspace(), loadContractDetails(activeContractId)]);
      setBanner({
        type: 'teal',
        text: `Human ${decisionTarget.decision} decision recorded and audited.`,
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Approval decision rejected.',
      });
      setDecisionTarget(null);
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContractId || !newComment.trim()) return;
    setBanner(null);
    try {
      await client.addContractComment(activeContractId, {
        comment: newComment.trim(),
        pageNumber: newCommentPage ? Number(newCommentPage) : null,
      });
      setNewComment('');
      setNewCommentPage('');
      await loadContractDetails(activeContractId);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Failed to post review comment.',
      });
    }
  };

  const selectedContract = contracts.find((c) => c.id === activeContractId);

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Review & Approval Workflows</h1>
          <p className="cg-page-subtitle">
            Human-only department approval gates (Legal, Finance, Department Owner) and clause checklists.
            Your role: <span className="cg-badge cg-badge-navy">{activeRole}</span>
          </p>
        </div>
        {selectedContract && (
          <button
            type="button"
            className="cg-btn cg-btn-secondary"
            onClick={() => onNavigate('vault', { contractId: selectedContract.id })}
          >
            Open in Contract Vault
          </button>
        )}
      </div>

      <div className="cg-alert cg-alert-teal" style={{ marginBottom: 14 }}>
        <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          <strong>Human Review Policy:</strong> AI never approves contracts. Only an authenticated
          reviewer holding the matching <code>requiredRole</code> can approve or reject an approval
          request.
        </span>
      </div>

      {banner && (
        <div
          className={`cg-alert ${
            banner.type === 'red'
              ? 'cg-alert-red'
              : banner.type === 'amber'
                ? 'cg-alert-amber'
                : 'cg-alert-teal'
          }`}
          style={{ marginBottom: 14 }}
        >
          {banner.text}
        </div>
      )}

      {/* Pending Approvals Queue */}
      <div className="cg-card" style={{ marginBottom: 18 }}>
        <h2 className="cg-card-title">
          <span>Organization Pending Approval Queue ({pendingApprovals.length})</span>
        </h2>
        {loading ? (
          <div className="cg-skeleton" style={{ height: 80 }} />
        ) : pendingApprovals.length === 0 ? (
          <div className="cg-empty" style={{ padding: 18 }}>No pending approvals across the organization.</div>
        ) : (
          <div className="cg-table-wrap">
            <table className="cg-table">
              <thead>
                <tr>
                  <th>Contract</th>
                  <th>Department</th>
                  <th>Required Role</th>
                  <th>Requested</th>
                  <th>Human Decision</th>
                </tr>
              </thead>
              <tbody>
                {pendingApprovals.map((app) => {
                  const canDecide = activeRole === app.requiredRole;
                  return (
                    <tr
                      key={app.id}
                      style={{
                        background:
                          activeContractId === app.contractId ? 'var(--cg-teal-soft)' : undefined,
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          onClick={() => setActiveContractId(app.contractId)}
                          style={{
                            background: 'none',
                            border: 0,
                            padding: 0,
                            color: 'var(--cg-navy)',
                            fontWeight: 600,
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          {app.contractTitle || app.contractId}
                        </button>
                      </td>
                      <td>{app.department}</td>
                      <td>
                        <span className="cg-badge cg-badge-amber">{app.requiredRole}</span>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {new Date(app.createdAt).toLocaleDateString()}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="cg-btn cg-btn-accent cg-btn-sm"
                            onClick={() => {
                              setDecisionNotes('');
                              setDecisionTarget({ approval: app, decision: 'APPROVED' });
                            }}
                            title={
                              canDecide
                                ? 'Approve as authorized reviewer'
                                : `Requires ${app.requiredRole} (will return 403 if attempted)`
                            }
                          >
                            <CheckCircle2 size={13} /> Approve
                          </button>
                          <button
                            type="button"
                            className="cg-btn cg-btn-danger cg-btn-sm"
                            onClick={() => {
                              setDecisionNotes('');
                              setDecisionTarget({ approval: app, decision: 'REJECTED' });
                            }}
                          >
                            <XCircle size={13} /> Reject
                          </button>
                          {!canDecide && (
                            <span style={{ fontSize: 11, color: 'var(--cg-text-subtle)' }}>
                              Requires {app.requiredRole}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Contract Selector */}
      <div className="cg-card" style={{ marginBottom: 16 }}>
        <div className="cg-field" style={{ marginBottom: 0 }}>
          <label className="cg-label">Inspect Contract Review Workspace</label>
          <select
            className="cg-select"
            value={activeContractId}
            onChange={(e) => setActiveContractId(e.target.value)}
          >
            <option value="">Select contract...</option>
            {contracts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.contractNumber} · {c.status})
              </option>
            ))}
          </select>
        </div>
      </div>

      {activeContractId && (
        <div className="cg-grid-2">
          {/* Checklists */}
          <div className="cg-card">
            <h3 className="cg-card-title">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <CheckSquare size={16} color="var(--cg-teal)" /> Clause Review Checklist ({checklists.length})
              </span>
            </h3>
            <form onSubmit={handleAddChecklist} style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <select
                  className="cg-select"
                  value={newCheckCategory}
                  onChange={(e) => setNewCheckCategory(e.target.value)}
                >
                  <option value="Payment">Payment</option>
                  <option value="Liability">Liability</option>
                  <option value="Data Privacy">Data Privacy</option>
                  <option value="Auto-Renewal">Auto-Renewal</option>
                  <option value="Termination">Termination</option>
                </select>
                <select
                  className="cg-select"
                  value={newCheckRole}
                  onChange={(e) => setNewCheckRole(e.target.value as ReviewerRole)}
                >
                  <option value="LEGAL_REVIEWER">LEGAL_REVIEWER</option>
                  <option value="FINANCE_REVIEWER">FINANCE_REVIEWER</option>
                  <option value="DEPARTMENT_OWNER">DEPARTMENT_OWNER</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="cg-input"
                  placeholder="Add checklist item..."
                  value={newCheckTitle}
                  onChange={(e) => setNewCheckTitle(e.target.value)}
                  required
                />
                <button type="submit" className="cg-btn cg-btn-primary">
                  <Plus size={14} /> Add
                </button>
              </div>
            </form>

            {checklists.length === 0 ? (
              <div className="cg-empty" style={{ padding: 16 }}>No checklist items yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {checklists.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      border: '1px solid var(--cg-border)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ fontSize: 13 }}>{item.title}</strong>
                      <span
                        className={`cg-badge ${
                          item.status === 'REVIEWED'
                            ? 'cg-badge-green'
                            : item.status === 'FLAGGED'
                              ? 'cg-badge-red'
                              : 'cg-badge-amber'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 4 }}>
                      {item.clauseCategory} · Assigned: {item.assignedRole}
                    </div>
                    {item.notes && (
                      <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)', marginTop: 4 }}>
                        {item.notes}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <button
                        type="button"
                        className="cg-btn cg-btn-secondary cg-btn-sm"
                        onClick={() => handleChecklistStatus(item.id, 'REVIEWED')}
                      >
                        <CheckCircle2 size={12} /> Mark Reviewed
                      </button>
                      <button
                        type="button"
                        className="cg-btn cg-btn-danger cg-btn-sm"
                        onClick={() => handleChecklistStatus(item.id, 'FLAGGED')}
                      >
                        <Flag size={12} /> Flag Risk
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Contract Approvals + Review Comments */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="cg-card">
              <h3 className="cg-card-title">
                <span>Contract Approval History ({contractApprovals.length})</span>
              </h3>
              <form
                onSubmit={handleCreateApproval}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}
              >
                <input
                  className="cg-input"
                  style={{ flex: 1, minWidth: 120 }}
                  value={newReqDept}
                  onChange={(e) => setNewReqDept(e.target.value)}
                  placeholder="Department"
                  required
                />
                <select
                  className="cg-select"
                  style={{ width: 175 }}
                  value={newReqRole}
                  onChange={(e) => setNewReqRole(e.target.value as ReviewerRole)}
                >
                  <option value="LEGAL_REVIEWER">LEGAL_REVIEWER</option>
                  <option value="FINANCE_REVIEWER">FINANCE_REVIEWER</option>
                  <option value="DEPARTMENT_OWNER">DEPARTMENT_OWNER</option>
                </select>
                <button type="submit" className="cg-btn cg-btn-accent">
                  <Send size={13} /> Request
                </button>
              </form>

              {contractApprovals.length === 0 ? (
                <div className="cg-empty" style={{ padding: 14 }}>No approvals requested for this contract.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {contractApprovals.map((a) => (
                    <div
                      key={a.id}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: '1px solid var(--cg-border)',
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <strong>
                          {a.department} · {a.requiredRole}
                        </strong>
                        <span
                          className={`cg-badge ${
                            a.status === 'APPROVED'
                              ? 'cg-badge-green'
                              : a.status === 'REJECTED'
                                ? 'cg-badge-red'
                                : 'cg-badge-amber'
                          }`}
                        >
                          {a.status}
                        </span>
                      </div>
                      {a.decisionNotes && (
                        <div style={{ marginTop: 4, color: 'var(--cg-text-muted)' }}>
                          Decision notes: {a.decisionNotes}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="cg-card">
              <h3 className="cg-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <MessageSquare size={16} color="var(--cg-navy)" /> Reviewer Comments ({comments.length})
                </span>
              </h3>
              <form onSubmit={handleAddComment} style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="cg-input"
                    placeholder="Add review note..."
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    required
                  />
                  <input
                    type="number"
                    min="1"
                    className="cg-input"
                    style={{ width: 90 }}
                    placeholder="Page #"
                    value={newCommentPage}
                    onChange={(e) => setNewCommentPage(e.target.value)}
                  />
                  <button type="submit" className="cg-btn cg-btn-primary">
                    Post
                  </button>
                </div>
              </form>
              {comments.length === 0 ? (
                <div className="cg-empty" style={{ padding: 14 }}>No review comments yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {comments.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        padding: 9,
                        borderRadius: 8,
                        background: '#f8fafc',
                        border: '1px solid var(--cg-border)',
                        fontSize: 12.5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                        <strong>{c.authorRole}</strong>
                        <span style={{ color: 'var(--cg-text-subtle)', fontSize: 11 }}>
                          {c.pageNumber ? `Page ${c.pageNumber} · ` : ''}
                          {new Date(c.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div>{c.comment}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {decisionTarget && (
        <div className="cg-modal-backdrop">
          <div className="cg-modal">
            <h3 className="cg-card-title">
              <span>
                Confirm Human {decisionTarget.decision} Decision
              </span>
            </h3>
            <p style={{ fontSize: 13, color: 'var(--cg-text-muted)' }}>
              Contract: <strong>{decisionTarget.approval.contractTitle}</strong>
              <br />
              Required Reviewer Role: <strong>{decisionTarget.approval.requiredRole}</strong> (Your
              role: <strong>{activeRole}</strong>)
            </p>
            {activeRole !== decisionTarget.approval.requiredRole && (
              <div className="cg-alert cg-alert-amber" style={{ marginBottom: 12 }}>
                <AlertTriangle size={16} />
                <span>
                  Your current role ({activeRole}) does not match {decisionTarget.approval.requiredRole}.
                  Submitting will verify backend 403 enforcement.
                </span>
              </div>
            )}
            <form onSubmit={handleConfirmDecision}>
              <div className="cg-field">
                <label className="cg-label">Decision Notes (Required for Audit Trail)</label>
                <textarea
                  className="cg-textarea"
                  rows={3}
                  value={decisionNotes}
                  onChange={(e) => setDecisionNotes(e.target.value)}
                  placeholder="Document your human review rationale..."
                  required
                  minLength={3}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary"
                  onClick={() => setDecisionTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`cg-btn ${
                    decisionTarget.decision === 'APPROVED' ? 'cg-btn-accent' : 'cg-btn-danger'
                  }`}
                  disabled={submittingDecision}
                >
                  {submittingDecision ? 'Submitting...' : `Confirm ${decisionTarget.decision}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReviewApprovalApp;
