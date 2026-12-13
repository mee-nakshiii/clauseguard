import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Download,
  Edit3,
  FileText,
  Flag,
  FolderLock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import {
  type ApprovalRequest,
  type BillingCycle,
  type ChecklistItem,
  type ChecklistStatus,
  type Contract,
  type ContractStatus,
  type EnterpriseAnalysisDto,
  type ExtractedDocumentView,
  type MfeMountProps,
  type RenewalDeadline,
  type ReviewComment,
  type ReviewerRole,
  type Vendor,
  calculateCancellationNoticeDeadline,
} from '@clauseguard/domain';

type DetailTab = 'overview' | 'analysis' | 'review' | 'renewal';

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Draft';
    case 'IN_REVIEW':
      return 'In Review';
    case 'ACTIVE':
      return 'Active';
    case 'EXPIRED':
      return 'Expired';
    case 'TERMINATED':
      return 'Terminated';
    case 'PENDING':
      return 'Pending';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'REVIEWED':
      return 'Reviewed';
    case 'FLAGGED':
      return 'Flagged';
    default:
      return status;
  }
}

function formatRoleLabel(role: string): string {
  switch (role) {
    case 'LEGAL_REVIEWER':
      return 'Legal Reviewer';
    case 'FINANCE_REVIEWER':
      return 'Finance Reviewer';
    case 'DEPARTMENT_OWNER':
      return 'Department Owner';
    case 'ADMIN':
      return 'Administrator';
    default:
      return role;
  }
}

function formatDeadlineLabel(type: string): string {
  switch (type) {
    case 'NOTICE_60D':
      return '60-Day Notice Reminder';
    case 'NOTICE_30D':
      return '30-Day Notice Reminder';
    case 'NOTICE_15D':
      return '15-Day Notice Reminder';
    case 'CANCELLATION_DEADLINE':
      return 'Cancellation Notice Cutoff';
    case 'EXPIRY_DATE':
      return 'Contract Expiry / Renewal Date';
    default:
      return type;
  }
}

function daysUntil(isoDate: string): number {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const [y, m, d] = isoDate.split('-').map(Number);
  return Math.round((Date.UTC(y!, m! - 1, d!) - todayUtc) / 86_400_000);
}

export const ContractVaultApp: React.FC<MfeMountProps> = ({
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
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  // Active individual contract workspace state
  const [activeId, setActiveId] = useState<string | null>(selectedContractId ?? null);
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [activeContract, setActiveContract] = useState<Contract | null>(null);
  const [pagesView, setPagesView] = useState<ExtractedDocumentView | null>(null);
  const [analysis, setAnalysis] = useState<EnterpriseAnalysisDto | null>(null);
  const [checklists, setChecklists] = useState<ChecklistItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [contractDeadlines, setContractDeadlines] = useState<RenewalDeadline[]>([]);
  const [highlightedPage, setHighlightedPage] = useState<number>(1);
  const [docPaneMode, setDocPaneMode] = useState<'text' | 'pdf'>('text');
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [createChecklistsOnAnalyze, setCreateChecklistsOnAnalyze] = useState(true);
  const [actionBanner, setActionBanner] = useState<{
    type: 'teal' | 'red' | 'amber';
    text: string;
    canRetryAi?: boolean;
  } | null>(null);

  // Review & Approval inline forms
  const [newCheckTitle, setNewCheckTitle] = useState('');
  const [newCheckCategory, setNewCheckCategory] = useState('Liability');
  const [newCheckRole, setNewCheckRole] = useState<ReviewerRole>('LEGAL_REVIEWER');
  const [newReqDept, setNewReqDept] = useState('Engineering');
  const [newReqRole, setNewReqRole] = useState<ReviewerRole>('LEGAL_REVIEWER');
  const [newComment, setNewComment] = useState('');
  const [newCommentPage, setNewCommentPage] = useState('');
  const [decisionTarget, setDecisionTarget] = useState<{
    approval: ApprovalRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);

  // Create / Edit Contract Modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [showInlineVendor, setShowInlineVendor] = useState(false);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorCategory, setNewVendorCategory] = useState('SaaS');
  const [savingContract, setSavingContract] = useState(false);
  const [form, setForm] = useState(() => ({
    vendorId: '',
    title: '',
    contractNumber: '',
    department: 'Engineering',
    status: 'DRAFT' as ContractStatus,
    contractValue: '24000',
    currency: 'USD',
    billingCycle: 'ANNUAL' as BillingCycle,
    startDate: new Date().toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
    autoRenew: true,
    noticePeriodDays: '30',
  }));

  // Sync incoming navigation contractId from shell
  useEffect(() => {
    setActiveId(selectedContractId ?? null);
    if (selectedContractId) {
      setActiveTab('overview');
    }
  }, [selectedContractId]);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  // Directory loader: independent of activeId so selecting a contract never reloads the directory
  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, vRes] = await Promise.all([
        client.listContracts({
          status: statusFilter || undefined,
          search: search.trim() || undefined,
        }),
        client.listVendors(),
      ]);
      setContracts(cRes.contracts);
      setVendors(vRes.vendors);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contracts.');
    } finally {
      setLoading(false);
    }
  }, [client, statusFilter, search]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadContractDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      setDetailError(null);
      setActionBanner(null);
      setDocPaneMode('text');
      setPdfPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      try {
        const cRes = await client.getContract(id);
        setActiveContract(cRes.contract);
        setNewReqDept(cRes.contract.department || 'Engineering');

        const [pagesRes, analysisRes, chkRes, appRes, cmtRes, dlRes] = await Promise.allSettled([
          cRes.contract.hasPdf ? client.getContractPages(id) : Promise.resolve(null),
          client.getContractAnalysis(id),
          client.listChecklists(id),
          client.listApprovals(id),
          client.listContractComments(id),
          client.listUpcomingDeadlines(365),
        ]);

        setPagesView(pagesRes.status === 'fulfilled' ? pagesRes.value : null);
        setAnalysis(analysisRes.status === 'fulfilled' ? analysisRes.value.analysis : null);
        setChecklists(chkRes.status === 'fulfilled' ? chkRes.value.checklists : []);
        setApprovals(appRes.status === 'fulfilled' ? appRes.value.approvals : []);
        setComments(cmtRes.status === 'fulfilled' ? cmtRes.value.comments : []);
        setContractDeadlines(
          dlRes.status === 'fulfilled'
            ? dlRes.value.deadlines.filter((d) => d.contractId === id)
            : []
        );
        setHighlightedPage(1);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Failed to load contract details.');
        setActiveContract(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    if (activeId) {
      void loadContractDetail(activeId);
    } else {
      setActiveContract(null);
    }
  }, [activeId, loadContractDetail]);

  const handleOpenContract = (id: string) => {
    setActiveId(id);
    setActiveTab('overview');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBackToDirectory = () => {
    setActiveId(null);
    setActiveContract(null);
    onNavigate('vault', {});
  };

  const openCreateModal = () => {
    setForm({
      vendorId: vendors[0]?.id || '',
      title: '',
      contractNumber: `CG-${Math.floor(1000 + Math.random() * 9000)}`,
      department: 'Engineering',
      status: 'DRAFT',
      contractValue: '24000',
      currency: 'USD',
      billingCycle: 'ANNUAL',
      startDate: new Date().toISOString().slice(0, 10),
      expiryDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
      autoRenew: true,
      noticePeriodDays: '30',
    });
    setShowInlineVendor(vendors.length === 0);
    setModalMode('create');
  };

  const openEditModal = (c: Contract) => {
    setForm({
      vendorId: c.vendorId,
      title: c.title,
      contractNumber: c.contractNumber,
      department: c.department,
      status: c.status,
      contractValue: String(c.contractValue),
      currency: c.currency,
      billingCycle: c.billingCycle,
      startDate: c.startDate,
      expiryDate: c.expiryDate,
      autoRenew: c.autoRenew,
      noticePeriodDays: String(c.noticePeriodDays),
    });
    setShowInlineVendor(false);
    setModalMode('edit');
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingContract(true);
    setActionBanner(null);
    try {
      let vendorId = form.vendorId;
      if (modalMode === 'create' && showInlineVendor && newVendorName.trim()) {
        const vRes = await client.createVendor({
          name: newVendorName.trim(),
          category: newVendorCategory.trim() || 'General',
        });
        vendorId = vRes.vendor.id;
      }

      if (modalMode === 'create') {
        const res = await client.createContract({
          vendorId,
          title: form.title,
          contractNumber: form.contractNumber,
          department: form.department,
          status: form.status,
          contractValue: Number(form.contractValue),
          currency: form.currency,
          billingCycle: form.billingCycle,
          startDate: form.startDate,
          expiryDate: form.expiryDate,
          autoRenew: form.autoRenew,
          noticePeriodDays: Number(form.noticePeriodDays),
        });
        setModalMode(null);
        await loadList();
        handleOpenContract(res.contract.id);
        setActionBanner({ type: 'teal', text: `Created contract ${res.contract.contractNumber}.` });
      } else if (modalMode === 'edit' && activeContract) {
        await client.updateContract(activeContract.id, {
          title: form.title,
          department: form.department,
          status: form.status,
          contractValue: Number(form.contractValue),
          currency: form.currency,
          billingCycle: form.billingCycle,
          startDate: form.startDate,
          expiryDate: form.expiryDate,
          autoRenew: form.autoRenew,
          noticePeriodDays: Number(form.noticePeriodDays),
        });
        setModalMode(null);
        await Promise.all([loadList(), loadContractDetail(activeContract.id)]);
        setActionBanner({ type: 'teal', text: 'Contract updated and deadlines recalculated.' });
      }
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to save contract.',
      });
    } finally {
      setSavingContract(false);
    }
  };

  const handleUploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeContract) return;
    setUploading(true);
    setActionBanner(null);
    try {
      const res = await client.uploadContractPdf(activeContract.id, file);
      await Promise.all([loadList(), loadContractDetail(activeContract.id)]);
      setActionBanner({
        type: 'teal',
        text: `Uploaded ${file.name} (${res.extraction.pageCount} page(s), extraction: ${res.extraction.extractionStatus}).`,
      });
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'PDF upload failed.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadOrPreviewPdf = async (download: boolean) => {
    if (!activeContract) return;
    try {
      const blob = await client.fetchContractPdfBlob(activeContract.id);
      const url = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement('a');
        a.href = url;
        a.download = activeContract.pdfOriginalName || `${activeContract.contractNumber}.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        setPdfPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        setDocPaneMode('pdf');
      }
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to retrieve protected PDF.',
      });
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!activeContract) return;
    setAnalyzing(true);
    setActionBanner(null);
    setActiveTab('analysis');
    try {
      const res = await client.analyzeContract(activeContract.id, createChecklistsOnAnalyze);
      setAnalysis(res.analysis);
      if (createChecklistsOnAnalyze) {
        const chkRes = await client.listChecklists(activeContract.id);
        setChecklists(chkRes.checklists);
      }
      setActionBanner({
        type: res.analysis.isLiveAi ? 'teal' : 'amber',
        text: res.analysis.isLiveAi
          ? `Live AI analysis completed (${res.analysis.model}). Suggested metadata requires human confirmation.`
          : 'Live AI key not configured; deterministic fallback notice displayed.',
      });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'AI analysis request failed. Please retry.';
      setActionBanner({
        type: 'red',
        text: analysis
          ? `${msg} Your previous analysis from ${new Date(analysis.generatedAt).toLocaleString()} is preserved below.`
          : msg,
        canRetryAi: true,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContract || !newCheckTitle.trim()) return;
    try {
      await client.createChecklistItem(activeContract.id, {
        clauseCategory: newCheckCategory,
        title: newCheckTitle.trim(),
        assignedRole: newCheckRole,
      });
      setNewCheckTitle('');
      const res = await client.listChecklists(activeContract.id);
      setChecklists(res.checklists);
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to add checklist item.',
      });
    }
  };

  const handleChecklistStatus = async (itemId: string, status: ChecklistStatus) => {
    if (!activeContract) return;
    try {
      await client.updateChecklistItem(itemId, { status });
      const res = await client.listChecklists(activeContract.id);
      setChecklists(res.checklists);
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to update checklist item.',
      });
    }
  };

  const handleRequestApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContract) return;
    try {
      await client.createApprovalRequest(activeContract.id, {
        department: newReqDept,
        requiredRole: newReqRole,
      });
      await loadContractDetail(activeContract.id);
      setActionBanner({
        type: 'teal',
        text: `Requested human approval from ${formatRoleLabel(newReqRole)}.`,
      });
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to create approval request.',
      });
    }
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget || !activeContract) return;
    setSubmittingDecision(true);
    try {
      await client.decideApproval(decisionTarget.approval.id, {
        decision: decisionTarget.decision,
        decisionNotes: decisionNotes.trim(),
      });
      setDecisionTarget(null);
      setDecisionNotes('');
      await Promise.all([loadList(), loadContractDetail(activeContract.id)]);
      setActionBanner({
        type: 'teal',
        text: `Human ${formatStatusLabel(decisionTarget.decision)} decision recorded.`,
      });
    } catch (err) {
      setDecisionTarget(null);
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Approval decision rejected.',
      });
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContract || !newComment.trim()) return;
    try {
      await client.addContractComment(activeContract.id, {
        comment: newComment.trim(),
        pageNumber: newCommentPage ? Number(newCommentPage) : null,
      });
      setNewComment('');
      setNewCommentPage('');
      const res = await client.listContractComments(activeContract.id);
      setComments(res.comments);
    } catch (err) {
      setActionBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to add comment.',
      });
    }
  };

  const previewNoticeDeadline = (() => {
    try {
      return calculateCancellationNoticeDeadline(
        form.expiryDate,
        Number(form.noticePeriodDays) || 0
      );
    } catch {
      return '—';
    }
  })();

  const jumpToPage = (pageNum: number) => {
    setDocPaneMode('text');
    setHighlightedPage(pageNum);
  };

  // ============================================================================
  // MODE A: DEDICATED INDIVIDUAL CONTRACT DETAIL WORKSPACE
  // ============================================================================
  const renderDetailWorkspace = () => {
    if (detailLoading) {
      return (
        <div className="cg-card">
          <div style={{ fontSize: 13, color: 'var(--cg-text-muted)', marginBottom: 12 }}>
            Loading contract workspace...
          </div>
          <div className="cg-skeleton" style={{ width: '45%', height: 22, marginBottom: 14 }} />
          <div className="cg-skeleton" style={{ width: '100%', height: 180 }} />
        </div>
      );
    }

    if (detailError || !activeContract) {
      return (
        <div className="cg-card">
          <button
            type="button"
            className="cg-btn cg-btn-secondary cg-btn-sm"
            onClick={handleBackToDirectory}
            style={{ marginBottom: 14 }}
          >
            <ArrowLeft size={13} /> Back to Contract Directory
          </button>
          <div className="cg-alert cg-alert-red">
            <AlertTriangle size={16} />
            <span>{detailError || 'Contract could not be loaded.'}</span>
          </div>
        </div>
      );
    }

    const noticeDaysLeft = daysUntil(activeContract.cancellationNoticeDeadline);

    return (
      <div>
        {/* Workspace Header */}
        <div style={{ marginBottom: 16 }}>
          <button
            type="button"
            className="cg-btn cg-btn-secondary cg-btn-sm"
            onClick={handleBackToDirectory}
            style={{ marginBottom: 12 }}
          >
            <ArrowLeft size={13} /> Back to Contract Directory
          </button>

          <div className="cg-surface" style={{ padding: '18px 20px' }}>
            <div className="cg-page-header" style={{ marginBottom: 12 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <h1 className="cg-page-title">{activeContract.title}</h1>
                  <span
                    className={`cg-status-dot ${
                      activeContract.status === 'ACTIVE'
                        ? 'active'
                        : activeContract.status === 'IN_REVIEW'
                          ? 'review'
                          : ''
                    }`}
                  >
                    {formatStatusLabel(activeContract.status)}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--cg-text-muted)', marginTop: 4 }}>
                  {activeContract.contractNumber} · Vendor:{' '}
                  <strong>{activeContract.vendorName || '—'}</strong> · Department:{' '}
                  {activeContract.department}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary cg-btn-sm"
                  onClick={() => openEditModal(activeContract)}
                >
                  <Edit3 size={13} /> Edit
                </button>
                <label className="cg-btn cg-btn-secondary cg-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} />{' '}
                  {uploading ? 'Uploading...' : activeContract.hasPdf ? 'Replace PDF' : 'Upload PDF'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    hidden
                    disabled={uploading}
                    onChange={handleUploadPdf}
                  />
                </label>
                {activeContract.hasPdf && (
                  <button
                    type="button"
                    className="cg-btn cg-btn-secondary cg-btn-sm"
                    onClick={() => handleDownloadOrPreviewPdf(true)}
                  >
                    <Download size={13} /> Download PDF
                  </button>
                )}
                <button
                  type="button"
                  className="cg-btn cg-btn-accent cg-btn-sm"
                  disabled={!activeContract.hasPdf || analyzing}
                  onClick={handleRunAiAnalysis}
                >
                  <Sparkles size={13} />
                  {analyzing ? 'Analyzing...' : analysis ? 'Re-run AI Analysis' : 'Analyze Contract'}
                </button>
              </div>
            </div>

            {/* Key Dates & Financial Strip */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 12,
                paddingTop: 12,
                borderTop: '1px solid var(--cg-border)',
                fontSize: 12.5,
              }}
            >
              <div>
                <div style={{ color: 'var(--cg-text-subtle)', fontSize: 11, fontWeight: 600 }}>
                  ANNUALIZED VALUE
                </div>
                <div className="cg-tabular" style={{ fontWeight: 600, fontSize: 15, marginTop: 2 }}>
                  {activeContract.currency} {activeContract.annualizedValue.toLocaleString()}
                </div>
                <div style={{ color: 'var(--cg-text-muted)', fontSize: 11.5 }}>
                  {activeContract.currency} {activeContract.contractValue.toLocaleString()} ({activeContract.billingCycle.toLowerCase()})
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--cg-text-subtle)', fontSize: 11, fontWeight: 600 }}>
                  CONTRACT TERM
                </div>
                <div className="cg-tabular" style={{ fontWeight: 600, marginTop: 2 }}>
                  {activeContract.startDate} → {activeContract.expiryDate}
                </div>
                <div style={{ color: 'var(--cg-text-muted)', fontSize: 11.5 }}>
                  {activeContract.autoRenew ? 'Auto-renewal enabled' : 'Manual renewal'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--cg-amber)', fontSize: 11, fontWeight: 700 }}>
                  CANCELLATION NOTICE DEADLINE
                </div>
                <div
                  className="cg-tabular"
                  style={{
                    fontWeight: 700,
                    fontSize: 15,
                    marginTop: 2,
                    color: noticeDaysLeft <= 15 ? 'var(--cg-red)' : 'var(--cg-amber)',
                  }}
                >
                  {activeContract.cancellationNoticeDeadline}
                </div>
                <div style={{ color: 'var(--cg-text-muted)', fontSize: 11.5 }}>
                  {activeContract.noticePeriodDays} days prior to expiry ({noticeDaysLeft >= 0 ? `in ${noticeDaysLeft}d` : `${Math.abs(noticeDaysLeft)}d overdue`})
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--cg-text-subtle)', fontSize: 11, fontWeight: 600 }}>
                  REVIEW PROGRESS
                </div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {checklists.filter((c) => c.status === 'REVIEWED').length}/{checklists.length} checklist items
                </div>
                <div style={{ color: 'var(--cg-text-muted)', fontSize: 11.5 }}>
                  {approvals.filter((a) => a.status === 'PENDING').length} pending approval(s)
                </div>
              </div>
            </div>

            {actionBanner && (
              <div
                className={`cg-alert ${
                  actionBanner.type === 'red'
                    ? 'cg-alert-red'
                    : actionBanner.type === 'amber'
                      ? 'cg-alert-amber'
                      : 'cg-alert-teal'
                }`}
                style={{ marginTop: 12, justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span>{actionBanner.text}</span>
                {actionBanner.canRetryAi && (
                  <button
                    type="button"
                    className="cg-btn cg-btn-secondary cg-btn-sm"
                    onClick={handleRunAiAnalysis}
                  >
                    <RefreshCw size={12} /> Retry
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Split-Pane Document-Centric Workspace */}
        <div className="cg-split-pane">
          {/* LEFT PANE: Original Document */}
          <div className="cg-card">
            <div className="cg-section-header">
              <h2>Original Document</h2>
              {activeContract.hasPdf && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`cg-btn cg-btn-sm ${
                      docPaneMode === 'text' ? 'cg-btn-primary' : 'cg-btn-secondary'
                    }`}
                    onClick={() => setDocPaneMode('text')}
                  >
                    Extracted Pages
                  </button>
                  <button
                    type="button"
                    className={`cg-btn cg-btn-sm ${
                      docPaneMode === 'pdf' ? 'cg-btn-primary' : 'cg-btn-secondary'
                    }`}
                    onClick={() => handleDownloadOrPreviewPdf(false)}
                  >
                    PDF Viewer
                  </button>
                </div>
              )}
            </div>

            {!activeContract.hasPdf ? (
              <div className="cg-empty" style={{ padding: '44px 20px' }}>
                <FileText size={28} color="var(--cg-text-subtle)" style={{ marginBottom: 8 }} />
                <div style={{ fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 4 }}>
                  No PDF uploaded for this contract
                </div>
                <div style={{ marginBottom: 14 }}>
                  Upload the signed or draft agreement PDF to inspect page text and run grounded AI
                  clause analysis.
                </div>
                <label className="cg-btn cg-btn-accent" style={{ cursor: 'pointer' }}>
                  <Upload size={14} /> {uploading ? 'Uploading...' : 'Upload Contract PDF'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    hidden
                    disabled={uploading}
                    onChange={handleUploadPdf}
                  />
                </label>
              </div>
            ) : docPaneMode === 'pdf' && pdfPreviewUrl ? (
              <iframe
                title="Protected Contract PDF"
                src={pdfPreviewUrl}
                style={{
                  width: '100%',
                  height: 600,
                  border: '1px solid var(--cg-border)',
                  borderRadius: 6,
                }}
              />
            ) : !pagesView || pagesView.pages.length === 0 ? (
              <div className="cg-alert cg-alert-amber">
                No extractable text was found in {activeContract.pdfOriginalName || 'this PDF'} (status:{' '}
                {pagesView?.extractionStatus || 'FAILED'}). It may be a scanned/image-only file.
              </div>
            ) : (
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {pagesView.pages.map((p) => (
                      <button
                        key={p.pageNumber}
                        type="button"
                        className={`cg-btn cg-btn-sm ${
                          highlightedPage === p.pageNumber ? 'cg-btn-primary' : 'cg-btn-secondary'
                        }`}
                        onClick={() => setHighlightedPage(p.pageNumber)}
                      >
                        Page {p.pageNumber}
                      </button>
                    ))}
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                    {pagesView.originalFileName}
                  </span>
                </div>

                <div
                  style={{
                    maxHeight: 580,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  {pagesView.pages.map((p) => (
                    <div
                      key={p.pageNumber}
                      style={{
                        padding: 12,
                        borderRadius: 6,
                        border:
                          highlightedPage === p.pageNumber
                            ? '1.5px solid var(--cg-teal)'
                            : '1px solid var(--cg-border)',
                        background:
                          highlightedPage === p.pageNumber ? 'var(--cg-teal-soft)' : '#f8fafc',
                      }}
                    >
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--cg-navy)',
                          marginBottom: 6,
                        }}
                      >
                        PAGE {p.pageNumber}
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          whiteSpace: 'pre-wrap',
                          fontFamily: 'inherit',
                          fontSize: 12.5,
                          lineHeight: 1.6,
                        }}
                      >
                        {p.text}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT PANE: Tabbed Intelligence, Review & Renewal */}
          <div className="cg-card">
            <div className="cg-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'overview'}
                className={`cg-tab ${activeTab === 'overview' ? 'active' : ''}`}
                onClick={() => setActiveTab('overview')}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'analysis'}
                className={`cg-tab ${activeTab === 'analysis' ? 'active' : ''}`}
                onClick={() => setActiveTab('analysis')}
              >
                Clause Analysis {analysis ? `(${analysis.findings.length})` : ''}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'review'}
                className={`cg-tab ${activeTab === 'review' ? 'active' : ''}`}
                onClick={() => setActiveTab('review')}
              >
                Review &amp; Approvals ({checklists.length + approvals.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'renewal'}
                className={`cg-tab ${activeTab === 'renewal' ? 'active' : ''}`}
                onClick={() => setActiveTab('renewal')}
              >
                Renewal ({contractDeadlines.length})
              </button>
            </div>

            {activeTab === 'overview' && (
              <div>
                <div className="cg-section-header">
                  <h3>Authoritative Contract Record</h3>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 13, marginBottom: 16 }}>
                  <div><strong>Vendor:</strong> {activeContract.vendorName || '—'}</div>
                  <div><strong>Department:</strong> {activeContract.department}</div>
                  <div><strong>Contract Number:</strong> {activeContract.contractNumber}</div>
                  <div><strong>Status:</strong> {formatStatusLabel(activeContract.status)}</div>
                  <div><strong>Start Date:</strong> {activeContract.startDate}</div>
                  <div><strong>Expiry Date:</strong> {activeContract.expiryDate}</div>
                  <div><strong>Notice Period:</strong> {activeContract.noticePeriodDays} days</div>
                  <div><strong>Cancellation Cutoff:</strong> {activeContract.cancellationNoticeDeadline}</div>
                </div>

                {analysis ? (
                  <div>
                    <div className="cg-section-header">
                      <h3>AI Summary &amp; Suggested Metadata</h3>
                      <span className={`cg-badge ${analysis.isLiveAi ? 'cg-badge-green' : 'cg-badge-amber'}`}>
                        {analysis.isLiveAi ? `Live AI · ${analysis.model}` : 'Deterministic Fallback'}
                      </span>
                    </div>
                    <p style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.6 }}>
                      {analysis.summary}
                    </p>
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 6,
                        background: 'var(--cg-amber-bg)',
                        border: '1px solid var(--cg-amber-border)',
                        fontSize: 12.5,
                      }}
                    >
                      <strong style={{ color: 'var(--cg-amber)' }}>
                        AI-Suggested Metadata (Human Confirmation Required)
                      </strong>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8 }}>
                        <div>Vendor: {analysis.suggestedMetadata.vendorName || '—'}</div>
                        <div>Start Date: {analysis.suggestedMetadata.startDate || '—'}</div>
                        <div>Expiry Date: {analysis.suggestedMetadata.expiryDate || '—'}</div>
                        <div>Notice Days: {analysis.suggestedMetadata.noticePeriodDays ?? '—'}</div>
                        <div>Auto-Renew: {analysis.suggestedMetadata.autoRenew === null ? '—' : String(analysis.suggestedMetadata.autoRenew)}</div>
                        <div>Payment Terms: {analysis.suggestedMetadata.paymentTerms || '—'}</div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="cg-empty" style={{ padding: 20 }}>
                    {activeContract.hasPdf
                      ? 'Run AI analysis to populate executive summary, risk findings, and suggested metadata.'
                      : 'Upload a PDF to enable AI clause analysis.'}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'analysis' && (
              <div>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    marginBottom: 12,
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={createChecklistsOnAnalyze}
                      onChange={(e) => setCreateChecklistsOnAnalyze(e.target.checked)}
                    />
                    Also create suggested checklist items
                  </label>
                  <button
                    type="button"
                    className="cg-btn cg-btn-accent cg-btn-sm"
                    disabled={!activeContract.hasPdf || analyzing}
                    onClick={handleRunAiAnalysis}
                  >
                    <Sparkles size={13} />
                    {analyzing ? 'Analyzing...' : analysis ? 'Re-run AI Analysis' : 'Run Live AI Analysis'}
                  </button>
                </div>

                {analyzing ? (
                  <div>
                    <div className="cg-skeleton" style={{ width: '65%', marginBottom: 10 }} />
                    <div className="cg-skeleton" style={{ height: 90 }} />
                  </div>
                ) : !analysis ? (
                  <div className="cg-empty">
                    {activeContract.hasPdf
                      ? 'No clause analysis generated yet. Click "Run Live AI Analysis" above.'
                      : 'Upload a PDF document first to analyze clauses.'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 12 }}>
                      <span className={`cg-badge ${analysis.isLiveAi ? 'cg-badge-green' : 'cg-badge-amber'}`}>
                        {analysis.isLiveAi ? `LIVE_AI · ${analysis.model}` : 'FALLBACK_DETERMINISTIC'}
                      </span>
                      <span style={{ color: 'var(--cg-text-subtle)' }}>
                        Generated {new Date(analysis.generatedAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="cg-alert cg-alert-teal" style={{ fontSize: 12 }}>
                      {analysis.disclaimer}
                    </div>

                    {analysis.findings.map((f, idx) => (
                      <div
                        key={`${f.title}-${idx}`}
                        style={{
                          padding: 12,
                          borderRadius: 6,
                          border: '1px solid var(--cg-border)',
                          borderLeft:
                            f.severity === 'HIGH'
                              ? '3px solid var(--cg-red)'
                              : f.severity === 'MEDIUM'
                                ? '3px solid var(--cg-amber)'
                                : '3px solid var(--cg-teal)',
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                          <strong style={{ fontSize: 13.5 }}>{f.title}</strong>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <span
                              className={`cg-badge ${
                                f.severity === 'HIGH'
                                  ? 'cg-badge-red'
                                  : f.severity === 'MEDIUM'
                                    ? 'cg-badge-amber'
                                    : 'cg-badge-teal'
                              }`}
                            >
                              {f.severity}
                            </span>
                            <button
                              type="button"
                              className={`cg-badge ${f.citationVerified ? 'cg-badge-green' : 'cg-badge-amber'}`}
                              style={{ cursor: 'pointer' }}
                              onClick={() => jumpToPage(f.pageNumber)}
                            >
                              {f.citationVerified ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                              Page {f.pageNumber} ({f.citationVerified ? 'Verified' : 'Unverified'})
                            </button>
                          </div>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)', marginBottom: 4 }}>
                          {f.category}
                        </div>
                        <p style={{ margin: '0 0 8px', fontSize: 13 }}>{f.explanation}</p>
                        <blockquote
                          style={{
                            margin: 0,
                            padding: '7px 10px',
                            borderLeft: '2px solid var(--cg-navy)',
                            background: '#f8fafc',
                            fontSize: 12,
                          }}
                        >
                          “{f.excerpt}”
                        </blockquote>
                        {f.citationWarning && (
                          <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--cg-amber)' }}>
                            {f.citationWarning}
                          </div>
                        )}
                      </div>
                    ))}

                    {analysis.missingOrAmbiguousClauses.length > 0 && (
                      <div style={{ paddingTop: 6 }}>
                        <strong style={{ fontSize: 13 }}>Missing or Ambiguous Clauses</strong>
                        <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                          {analysis.missingOrAmbiguousClauses.map((m, i) => (
                            <li key={i} style={{ marginBottom: 4 }}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'review' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {/* Checklist */}
                <div>
                  <div className="cg-section-header">
                    <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <CheckSquare size={14} color="var(--cg-teal)" /> Review Checklist ({checklists.length})
                    </h3>
                  </div>
                  <form onSubmit={handleAddChecklist} style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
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
                        <option value="LEGAL_REVIEWER">Legal Reviewer</option>
                        <option value="FINANCE_REVIEWER">Finance Reviewer</option>
                        <option value="DEPARTMENT_OWNER">Department Owner</option>
                      </select>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="cg-input"
                        placeholder="Add clause check item..."
                        value={newCheckTitle}
                        onChange={(e) => setNewCheckTitle(e.target.value)}
                        required
                      />
                      <button type="submit" className="cg-btn cg-btn-primary btn-sm">
                        Add
                      </button>
                    </div>
                  </form>

                  {checklists.length === 0 ? (
                    <div className="cg-empty" style={{ padding: 14 }}>No checklist items yet.</div>
                  ) : (
                    <div>
                      {checklists.map((item) => (
                        <div key={item.id} className="cg-list-row">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>{item.title}</div>
                            <div style={{ fontSize: 12, color: 'var(--cg-text-muted)' }}>
                              {item.clauseCategory} · {formatRoleLabel(item.assignedRole)} ·{' '}
                              <strong>{formatStatusLabel(item.status)}</strong>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="cg-btn cg-btn-secondary cg-btn-sm"
                              onClick={() => handleChecklistStatus(item.id, 'REVIEWED')}
                            >
                              Reviewed
                            </button>
                            <button
                              type="button"
                              className="cg-btn cg-btn-danger cg-btn-sm"
                              onClick={() => handleChecklistStatus(item.id, 'FLAGGED')}
                            >
                              <Flag size={11} /> Flag
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Human Approval Requests */}
                <div>
                  <div className="cg-section-header">
                    <h3>Human Approval Workflow ({approvals.length})</h3>
                  </div>
                  <form
                    onSubmit={handleRequestApproval}
                    style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}
                  >
                    <input
                      className="cg-input"
                      style={{ flex: 1, minWidth: 120 }}
                      value={newReqDept}
                      onChange={(e) => setNewReqDept(e.target.value)}
                      required
                    />
                    <select
                      className="cg-select"
                      style={{ width: 170 }}
                      value={newReqRole}
                      onChange={(e) => setNewReqRole(e.target.value as ReviewerRole)}
                    >
                      <option value="LEGAL_REVIEWER">Legal Reviewer</option>
                      <option value="FINANCE_REVIEWER">Finance Reviewer</option>
                      <option value="DEPARTMENT_OWNER">Department Owner</option>
                    </select>
                    <button type="submit" className="cg-btn cg-btn-accent cg-btn-sm">
                      <Send size={12} /> Request Approval
                    </button>
                  </form>

                  {approvals.length === 0 ? (
                    <div className="cg-empty" style={{ padding: 14 }}>No approval requests yet.</div>
                  ) : (
                    <div>
                      {approvals.map((a) => (
                        <div key={a.id} className="cg-list-row">
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>
                              {a.department} · {formatRoleLabel(a.requiredRole)}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--cg-text-muted)', marginTop: 2 }}>
                              Status: <strong>{formatStatusLabel(a.status)}</strong>
                              {a.decisionNotes ? ` — ${a.decisionNotes}` : ''}
                            </div>
                          </div>
                          {a.status === 'PENDING' && (
                            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                              <button
                                type="button"
                                className="cg-btn cg-btn-accent cg-btn-sm"
                                onClick={() => {
                                  setDecisionNotes('');
                                  setDecisionTarget({ approval: a, decision: 'APPROVED' });
                                }}
                              >
                                <CheckCircle2 size={12} /> Approve
                              </button>
                              <button
                                type="button"
                                className="cg-btn cg-btn-danger cg-btn-sm"
                                onClick={() => {
                                  setDecisionNotes('');
                                  setDecisionTarget({ approval: a, decision: 'REJECTED' });
                                }}
                              >
                                <XCircle size={12} /> Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Review Comments */}
                <div>
                  <div className="cg-section-header">
                    <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <MessageSquare size={14} /> Review Comments ({comments.length})
                    </h3>
                  </div>
                  <form onSubmit={handleAddComment} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                    <input
                      className="cg-input"
                      placeholder="Add human review note..."
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      required
                    />
                    <input
                      type="number"
                      min="1"
                      className="cg-input"
                      style={{ width: 85 }}
                      placeholder="Page #"
                      value={newCommentPage}
                      onChange={(e) => setNewCommentPage(e.target.value)}
                    />
                    <button type="submit" className="cg-btn cg-btn-primary cg-btn-sm">
                      Post
                    </button>
                  </form>
                  {comments.map((c) => (
                    <div key={c.id} className="cg-list-row">
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600 }}>
                          {formatRoleLabel(c.authorRole)}
                          {c.pageNumber ? ` · Page ${c.pageNumber}` : ''}
                        </div>
                        <div style={{ fontSize: 13, marginTop: 2 }}>{c.comment}</div>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--cg-text-subtle)' }}>
                        {new Date(c.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'renewal' && (
              <div>
                <div className="cg-section-header">
                  <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <CalendarClock size={14} color="var(--cg-amber)" /> Renewal &amp; Notice Schedule
                  </h3>
                </div>
                <div
                  style={{
                    padding: 12,
                    borderRadius: 6,
                    background: 'var(--cg-amber-bg)',
                    border: '1px solid var(--cg-amber-border)',
                    fontSize: 12.5,
                    marginBottom: 14,
                  }}
                >
                  Cancellation Notice Cutoff: <strong>{activeContract.cancellationNoticeDeadline}</strong> ({activeContract.noticePeriodDays} days prior to Contract Expiry on <strong>{activeContract.expiryDate}</strong>).
                </div>
                {contractDeadlines.length === 0 ? (
                  <div className="cg-empty" style={{ padding: 14 }}>
                    No upcoming renewal milestones within the next 365 days.
                  </div>
                ) : (
                  <div>
                    {contractDeadlines.map((d) => {
                      const delta = daysUntil(d.dueDate);
                      return (
                        <div key={d.id} className="cg-list-row">
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>
                              {formatDeadlineLabel(d.deadlineType)}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--cg-text-muted)' }}>
                              Due {d.dueDate}
                            </div>
                          </div>
                          <span
                            className={`cg-badge ${
                              delta <= 0
                                ? 'cg-badge-red'
                                : delta <= 15
                                  ? 'cg-badge-amber'
                                  : 'cg-badge-teal'
                            }`}
                          >
                            {delta < 0
                              ? `Overdue ${Math.abs(delta)}d`
                              : delta === 0
                                ? 'Due today'
                                : `In ${delta}d`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // MODE B: CONTRACT DIRECTORY VIEW
  // ============================================================================
  const renderDirectory = () => (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Contract Vault</h1>
          <p className="cg-page-subtitle">
            Enterprise agreement repository with protected PDFs, AI clause review, and notice tracking.
          </p>
        </div>
        <button type="button" className="cg-btn cg-btn-accent" onClick={openCreateModal}>
          <Plus size={14} /> New Contract
        </button>
      </div>

      {error && (
        <div className="cg-alert cg-alert-red" style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="cg-card" style={{ marginBottom: 14, padding: '12px 16px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 220, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={15} color="var(--cg-text-subtle)" />
            <input
              className="cg-input"
              placeholder="Search by contract title, number, or vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="cg-select"
            style={{ width: 170 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="IN_REVIEW">In Review</option>
            <option value="ACTIVE">Active</option>
            <option value="EXPIRED">Expired</option>
            <option value="TERMINATED">Terminated</option>
          </select>
          <button type="button" className="cg-btn cg-btn-secondary" onClick={loadList}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="cg-surface">
        <div className="cg-section-header" style={{ padding: '14px 18px 10px', marginBottom: 0 }}>
          <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <FolderLock size={15} color="var(--cg-navy)" /> Agreements ({contracts.length})
          </h2>
        </div>

        {loading ? (
          <div style={{ padding: 20 }}>
            <div className="cg-skeleton" style={{ height: 110 }} />
          </div>
        ) : contracts.length === 0 ? (
          <div className="cg-empty">No contracts match your filter. Create a contract to get started.</div>
        ) : (
          <div className="cg-table-wrap">
            <table className="cg-table">
              <thead>
                <tr>
                  <th>Agreement</th>
                  <th>Vendor</th>
                  <th>Annualized Value</th>
                  <th>Notice Cutoff</th>
                  <th>Expiry Date</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => handleOpenContract(c.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--cg-navy)' }}>{c.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                        {c.contractNumber} · {c.department} · {c.hasPdf ? 'PDF attached' : 'No PDF'}
                      </div>
                    </td>
                    <td>{c.vendorName || '—'}</td>
                    <td className="cg-tabular">
                      <strong>
                        {c.currency} {c.annualizedValue.toLocaleString()}
                      </strong>
                      <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)' }}>
                        {c.billingCycle.toLowerCase()}
                      </div>
                    </td>
                    <td className="cg-tabular">
                      <span style={{ color: 'var(--cg-amber)', fontWeight: 600 }}>
                        {c.cancellationNoticeDeadline}
                      </span>
                      <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)' }}>
                        {c.noticePeriodDays}d notice
                      </div>
                    </td>
                    <td className="cg-tabular">
                      <span>{c.expiryDate}</span>
                      <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)' }}>
                        {c.autoRenew ? 'Auto-renew' : 'Manual'}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`cg-status-dot ${
                          c.status === 'ACTIVE'
                            ? 'active'
                            : c.status === 'IN_REVIEW'
                              ? 'review'
                              : ''
                        }`}
                      >
                        {formatStatusLabel(c.status)}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="cg-btn cg-btn-secondary cg-btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenContract(c.id);
                        }}
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div>
      {activeId ? renderDetailWorkspace() : renderDirectory()}

      {/* Create / Edit Contract Modal */}
      {modalMode && (
        <div className="cg-modal-backdrop">
          <div className="cg-modal">
            <div className="cg-card-title">
              <span>{modalMode === 'create' ? 'Create Vendor Contract' : 'Edit Contract'}</span>
              <button
                type="button"
                className="cg-btn cg-btn-secondary cg-btn-sm"
                onClick={() => setModalMode(null)}
              >
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleSaveContract}>
              {modalMode === 'create' && (
                <div className="cg-field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label className="cg-label">Vendor</label>
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => setShowInlineVendor(!showInlineVendor)}
                    >
                      {showInlineVendor ? 'Select Existing Vendor' : '+ New Vendor'}
                    </button>
                  </div>
                  {showInlineVendor ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input
                        className="cg-input"
                        placeholder="New Vendor Name"
                        value={newVendorName}
                        onChange={(e) => setNewVendorName(e.target.value)}
                        required
                      />
                      <input
                        className="cg-input"
                        placeholder="Category"
                        value={newVendorCategory}
                        onChange={(e) => setNewVendorCategory(e.target.value)}
                        required
                      />
                    </div>
                  ) : (
                    <select
                      className="cg-select"
                      value={form.vendorId}
                      onChange={(e) => setForm({ ...form, vendorId: e.target.value })}
                      required
                    >
                      <option value="">Select vendor...</option>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.category})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="cg-field">
                <label className="cg-label">Contract Title</label>
                <input
                  className="cg-input"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Northwind Enterprise Software MSA"
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="cg-field">
                  <label className="cg-label">Contract Number</label>
                  <input
                    className="cg-input"
                    value={form.contractNumber}
                    disabled={modalMode === 'edit'}
                    onChange={(e) => setForm({ ...form, contractNumber: e.target.value })}
                    required
                  />
                </div>
                <div className="cg-field">
                  <label className="cg-label">Department</label>
                  <input
                    className="cg-input"
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div className="cg-field">
                  <label className="cg-label">Value</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="cg-input"
                    value={form.contractValue}
                    onChange={(e) => setForm({ ...form, contractValue: e.target.value })}
                    required
                  />
                </div>
                <div className="cg-field">
                  <label className="cg-label">Billing Cycle</label>
                  <select
                    className="cg-select"
                    value={form.billingCycle}
                    onChange={(e) =>
                      setForm({ ...form, billingCycle: e.target.value as BillingCycle })
                    }
                  >
                    <option value="ANNUAL">Annual</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="ONE_TIME">One-Time</option>
                  </select>
                </div>
                <div className="cg-field">
                  <label className="cg-label">Status</label>
                  <select
                    className="cg-select"
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as ContractStatus })
                    }
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="IN_REVIEW">In Review</option>
                    <option value="ACTIVE">Active</option>
                    <option value="EXPIRED">Expired</option>
                    <option value="TERMINATED">Terminated</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div className="cg-field">
                  <label className="cg-label">Start Date</label>
                  <input
                    type="date"
                    className="cg-input"
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    required
                  />
                </div>
                <div className="cg-field">
                  <label className="cg-label">Expiry / Renewal Date</label>
                  <input
                    type="date"
                    className="cg-input"
                    value={form.expiryDate}
                    onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                    required
                  />
                </div>
                <div className="cg-field">
                  <label className="cg-label">Notice Period (Days)</label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    className="cg-input"
                    value={form.noticePeriodDays}
                    onChange={(e) => setForm({ ...form, noticePeriodDays: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 14,
                  fontSize: 12.5,
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={form.autoRenew}
                    onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
                  />
                  Auto-renew enabled
                </label>
                <span style={{ color: 'var(--cg-amber)', fontWeight: 600 }}>
                  Notice Cutoff: {previewNoticeDeadline}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary"
                  onClick={() => setModalMode(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="cg-btn cg-btn-accent" disabled={savingContract}>
                  {savingContract ? 'Saving...' : 'Save Contract'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Human Approval Confirmation Modal */}
      {decisionTarget && (
        <div className="cg-modal-backdrop">
          <div className="cg-modal">
            <h3 className="cg-card-title">
              <span>Confirm Human {formatStatusLabel(decisionTarget.decision)} Decision</span>
            </h3>
            <p style={{ fontSize: 13, color: 'var(--cg-text-muted)' }}>
              Required role: <strong>{formatRoleLabel(decisionTarget.approval.requiredRole)}</strong> (Your
              role: <strong>{formatRoleLabel(activeRole)}</strong>)
            </p>
            <form onSubmit={handleConfirmDecision}>
              <div className="cg-field">
                <label className="cg-label">Decision Notes</label>
                <textarea
                  className="cg-textarea"
                  rows={3}
                  value={decisionNotes}
                  onChange={(e) => setDecisionNotes(e.target.value)}
                  placeholder="Document your human review decision..."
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
                  {submittingDecision ? 'Submitting...' : `Confirm ${formatStatusLabel(decisionTarget.decision)}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ContractVaultApp;
