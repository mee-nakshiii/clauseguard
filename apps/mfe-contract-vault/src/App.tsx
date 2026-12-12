import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit3,
  FileText,
  FolderLock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import {
  type BillingCycle,
  type Contract,
  type ContractStatus,
  type EnterpriseAnalysisDto,
  type ExtractedDocumentView,
  type MfeMountProps,
  type Vendor,
  calculateCancellationNoticeDeadline,
} from '@clauseguard/domain';

export const ContractVaultApp: React.FC<MfeMountProps> = ({
  token,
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

  const [contracts, setContracts] = useState<Contract[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  const [activeId, setActiveId] = useState<string | null>(selectedContractId ?? null);
  const [activeContract, setActiveContract] = useState<Contract | null>(null);
  const [pagesView, setPagesView] = useState<ExtractedDocumentView | null>(null);
  const [analysis, setAnalysis] = useState<EnterpriseAnalysisDto | null>(null);
  const [highlightedPage, setHighlightedPage] = useState<number>(1);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [showPdfIframe, setShowPdfIframe] = useState(false);

  const [detailLoading, setDetailLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [createChecklistsOnAnalyze, setCreateChecklistsOnAnalyze] = useState(true);
  const [actionBanner, setActionBanner] = useState<{ type: 'teal' | 'red' | 'amber'; text: string } | null>(null);

  // Create / Edit Contract Modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [showInlineVendor, setShowInlineVendor] = useState(false);
  const [newVendorName, setNewVendorName] = useState('');
  const [newVendorCategory, setNewVendorCategory] = useState('SaaS');
  const [savingContract, setSavingContract] = useState(false);
  const [form, setForm] = useState({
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
  });

  useEffect(() => {
    if (selectedContractId) {
      setActiveId(selectedContractId);
    }
  }, [selectedContractId]);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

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
      if (!activeId && cRes.contracts[0]) {
        setActiveId(cRes.contracts[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contracts.');
    } finally {
      setLoading(false);
    }
  }, [client, statusFilter, search, activeId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadContractDetail = useCallback(
    async (id: string) => {
      setDetailLoading(true);
      setActionBanner(null);
      setShowPdfIframe(false);
      if (pdfPreviewUrl) {
        URL.revokeObjectURL(pdfPreviewUrl);
        setPdfPreviewUrl(null);
      }
      try {
        const cRes = await client.getContract(id);
        setActiveContract(cRes.contract);

        const [pagesResult, analysisResult] = await Promise.allSettled([
          cRes.contract.hasPdf ? client.getContractPages(id) : Promise.resolve(null),
          client.getContractAnalysis(id),
        ]);

        setPagesView(pagesResult.status === 'fulfilled' ? pagesResult.value : null);
        setAnalysis(
          analysisResult.status === 'fulfilled' ? analysisResult.value.analysis : null
        );
        setHighlightedPage(1);
      } catch (err) {
        setActionBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Failed to load contract details.',
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [client, pdfPreviewUrl]
  );

  useEffect(() => {
    if (activeId) {
      void loadContractDetail(activeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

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
        setActiveId(res.contract.id);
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
        setActionBanner({ type: 'teal', text: 'Contract updated and deadlines recalculated.' });
        await loadContractDetail(activeContract.id);
      }
      await loadList();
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
      setActionBanner({
        type: 'teal',
        text: `Uploaded ${file.name} (${res.extraction.pageCount} page(s), extraction: ${res.extraction.extractionStatus}).`,
      });
      await loadList();
      await loadContractDetail(activeContract.id);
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
        if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
        setPdfPreviewUrl(url);
        setShowPdfIframe(true);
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
    try {
      const res = await client.analyzeContract(activeContract.id, createChecklistsOnAnalyze);
      setAnalysis(res.analysis);
      setActionBanner({
        type: res.analysis.isLiveAi ? 'teal' : 'amber',
        text: res.analysis.isLiveAi
          ? `Live AI analysis completed (${res.analysis.model}). Suggestions require human confirmation.`
          : 'Live AI key not configured; deterministic fallback shown.',
      });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'AI analysis request failed. You can retry safely.';
      setActionBanner({ type: 'red', text: msg });
    } finally {
      setAnalyzing(false);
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

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">Contract Vault & Document Intelligence</h1>
          <p className="cg-page-subtitle">
            Searchable enterprise repository with protected PDFs, page-aware extraction, and grounded AI risk analysis.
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

      {/* Search & Filter */}
      <div className="cg-card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 220, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Search size={16} color="var(--cg-text-subtle)" />
            <input
              className="cg-input"
              placeholder="Search by contract title, number, or vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="cg-select"
            style={{ width: 180 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            <option value="DRAFT">DRAFT</option>
            <option value="IN_REVIEW">IN_REVIEW</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="EXPIRED">EXPIRED</option>
            <option value="TERMINATED">TERMINATED</option>
          </select>
          <button type="button" className="cg-btn cg-btn-secondary" onClick={loadList}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {/* Contract Directory Table */}
      <div className="cg-card" style={{ marginBottom: 18 }}>
        <h2 className="cg-card-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <FolderLock size={16} color="var(--cg-navy)" /> Contracts ({contracts.length})
          </span>
        </h2>
        {loading ? (
          <div className="cg-skeleton" style={{ height: 110 }} />
        ) : contracts.length === 0 ? (
          <div className="cg-empty">No contracts match your filter. Create a contract to get started.</div>
        ) : (
          <div className="cg-table-wrap">
            <table className="cg-table">
              <thead>
                <tr>
                  <th>Contract</th>
                  <th>Vendor</th>
                  <th>Annualized Value</th>
                  <th>Notice Deadline</th>
                  <th>Expiry / Renewal</th>
                  <th>PDF</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setActiveId(c.id)}
                    style={{
                      cursor: 'pointer',
                      background: activeId === c.id ? 'var(--cg-teal-soft)' : undefined,
                    }}
                  >
                    <td>
                      <strong>{c.title}</strong>
                      <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                        {c.contractNumber} · {c.department}
                      </div>
                    </td>
                    <td>{c.vendorName || '—'}</td>
                    <td>
                      {c.currency} {c.annualizedValue.toLocaleString()}
                      <div style={{ fontSize: 11, color: 'var(--cg-text-subtle)' }}>{c.billingCycle}</div>
                    </td>
                    <td>
                      <span className="cg-badge cg-badge-amber">{c.cancellationNoticeDeadline}</span>
                      <div style={{ fontSize: 11, color: 'var(--cg-text-subtle)' }}>
                        {c.noticePeriodDays}d notice
                      </div>
                    </td>
                    <td>
                      <span className="cg-badge cg-badge-navy">{c.expiryDate}</span>
                      <div style={{ fontSize: 11, color: 'var(--cg-text-subtle)' }}>
                        {c.autoRenew ? 'Auto-renew ON' : 'Manual renewal'}
                      </div>
                    </td>
                    <td>{c.hasPdf ? 'Uploaded' : 'Missing'}</td>
                    <td>
                      <span
                        className={`cg-badge ${
                          c.status === 'ACTIVE'
                            ? 'cg-badge-green'
                            : c.status === 'IN_REVIEW'
                              ? 'cg-badge-amber'
                              : 'cg-badge-navy'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Contract Detail + Split-Pane Intelligence */}
      {activeContract && (
        <div>
          <div className="cg-card" style={{ marginBottom: 16 }}>
            <div className="cg-page-header" style={{ marginBottom: 10 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18, color: 'var(--cg-navy)' }}>
                  {activeContract.title}
                </h2>
                <div style={{ fontSize: 13, color: 'var(--cg-text-muted)', marginTop: 4 }}>
                  {activeContract.contractNumber} · {activeContract.vendorName} · {activeContract.department} ·
                  Start {activeContract.startDate} · Notice Deadline{' '}
                  <strong>{activeContract.cancellationNoticeDeadline}</strong> · Expiry{' '}
                  <strong>{activeContract.expiryDate}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary cg-btn-sm"
                  onClick={() => openEditModal(activeContract)}
                >
                  <Edit3 size={13} /> Edit Contract
                </button>
                <button
                  type="button"
                  className="cg-btn cg-btn-secondary cg-btn-sm"
                  onClick={() => onNavigate('review', { contractId: activeContract.id })}
                >
                  Review & Approval
                </button>
                <label className="cg-btn cg-btn-primary cg-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> {uploading ? 'Uploading...' : activeContract.hasPdf ? 'Replace PDF' : 'Upload PDF'}
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    hidden
                    disabled={uploading}
                    onChange={handleUploadPdf}
                  />
                </label>
                {activeContract.hasPdf && (
                  <>
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => handleDownloadOrPreviewPdf(false)}
                    >
                      <FileText size={13} /> {showPdfIframe ? 'Reload PDF View' : 'View PDF Binary'}
                    </button>
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      onClick={() => handleDownloadOrPreviewPdf(true)}
                    >
                      <Download size={13} /> Download PDF
                    </button>
                  </>
                )}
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
              >
                {actionBanner.text}
              </div>
            )}
          </div>

          {detailLoading ? (
            <div className="cg-card">
              <div className="cg-skeleton" style={{ height: 140 }} />
            </div>
          ) : (
            <div className="cg-split-pane">
              {/* Left Pane: Original Document */}
              <div className="cg-card">
                <h3 className="cg-card-title">
                  <span>Original Contract Document</span>
                  {pagesView && (
                    <span className="cg-badge cg-badge-navy">
                      {pagesView.pageCount} page(s) · {pagesView.extractionStatus}
                    </span>
                  )}
                </h3>

                {showPdfIframe && pdfPreviewUrl && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 600 }}>Protected PDF Preview</span>
                      <button
                        type="button"
                        className="cg-btn cg-btn-secondary cg-btn-sm"
                        onClick={() => setShowPdfIframe(false)}
                      >
                        Hide PDF Frame
                      </button>
                    </div>
                    <iframe
                      title="Protected Contract PDF"
                      src={pdfPreviewUrl}
                      style={{ width: '100%', height: 340, border: '1px solid var(--cg-border)', borderRadius: 8 }}
                    />
                  </div>
                )}

                {!activeContract.hasPdf ? (
                  <div className="cg-empty">
                    No PDF uploaded yet. Upload a contract PDF to inspect extracted pages and run AI analysis.
                  </div>
                ) : !pagesView || pagesView.pages.length === 0 ? (
                  <div className="cg-alert cg-alert-amber">
                    No extractable text found in {activeContract.pdfOriginalName || 'this PDF'} (status:{' '}
                    {pagesView?.extractionStatus || 'FAILED'}). It may be a scanned/image-only PDF.
                  </div>
                ) : (
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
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
                    <div
                      style={{
                        maxHeight: 520,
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
                            borderRadius: 8,
                            border:
                              highlightedPage === p.pageNumber
                                ? '2px solid var(--cg-teal)'
                                : '1px solid var(--cg-border)',
                            background:
                              highlightedPage === p.pageNumber ? 'var(--cg-teal-soft)' : '#f8fafc',
                          }}
                        >
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 6 }}>
                            PAGE {p.pageNumber}
                          </div>
                          <pre
                            style={{
                              margin: 0,
                              whiteSpace: 'pre-wrap',
                              fontFamily: 'inherit',
                              fontSize: 12.5,
                              lineHeight: 1.55,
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

              {/* Right Pane: Structured AI Intelligence */}
              <div className="cg-card">
                <div className="cg-card-title">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Sparkles size={16} color="var(--cg-teal)" /> Contract Intelligence
                  </span>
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

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: 'var(--cg-text-muted)',
                    marginBottom: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={createChecklistsOnAnalyze}
                    onChange={(e) => setCreateChecklistsOnAnalyze(e.target.checked)}
                  />
                  Generate AI-suggested review checklist items (requires human sign-off)
                </label>

                {analyzing ? (
                  <div>
                    <div className="cg-skeleton" style={{ width: '60%', marginBottom: 10 }} />
                    <div className="cg-skeleton" style={{ height: 80, marginBottom: 10 }} />
                    <div className="cg-skeleton" style={{ height: 80 }} />
                  </div>
                ) : !analysis ? (
                  <div className="cg-empty">
                    {activeContract.hasPdf
                      ? 'Click "Run Live AI Analysis" to extract metadata suggestions, risks, and verified page citations.'
                      : 'Upload a PDF document first to run AI analysis.'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <span className={`cg-badge ${analysis.isLiveAi ? 'cg-badge-green' : 'cg-badge-amber'}`}>
                        {analysis.isLiveAi ? `LIVE_AI · ${analysis.model}` : 'FALLBACK_DETERMINISTIC'}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                        Generated {new Date(analysis.generatedAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="cg-alert cg-alert-teal" style={{ fontSize: 12 }}>
                      {analysis.disclaimer}
                    </div>

                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 4 }}>
                        Executive Summary
                      </div>
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>{analysis.summary}</p>
                    </div>

                    {/* Suggested Metadata */}
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        border: '1px solid var(--cg-amber-border)',
                        background: 'var(--cg-amber-bg)',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--cg-amber)', marginBottom: 6 }}>
                        AI-Suggested Metadata (Human Confirmation Required — Authoritative Record Unchanged)
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, fontSize: 12 }}>
                        <div><strong>Vendor:</strong> {analysis.suggestedMetadata.vendorName || '—'}</div>
                        <div><strong>Start Date:</strong> {analysis.suggestedMetadata.startDate || '—'}</div>
                        <div><strong>Expiry Date:</strong> {analysis.suggestedMetadata.expiryDate || '—'}</div>
                        <div><strong>Notice Days:</strong> {analysis.suggestedMetadata.noticePeriodDays ?? '—'}</div>
                        <div><strong>Auto-Renew:</strong> {analysis.suggestedMetadata.autoRenew === null ? '—' : String(analysis.suggestedMetadata.autoRenew)}</div>
                        <div><strong>Payment Terms:</strong> {analysis.suggestedMetadata.paymentTerms || '—'}</div>
                      </div>
                    </div>

                    {/* Findings with Verified Page References */}
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 8 }}>
                        Risk Findings & Clause Citations ({analysis.findings.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {analysis.findings.map((f, idx) => (
                          <div
                            key={`${f.title}-${idx}`}
                            style={{
                              padding: 12,
                              borderRadius: 8,
                              border: '1px solid var(--cg-border)',
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                              <strong style={{ fontSize: 13 }}>{f.title}</strong>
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
                                  onClick={() => setHighlightedPage(f.pageNumber)}
                                  title="Jump to page in Original Document pane"
                                >
                                  {f.citationVerified ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                                  Page {f.pageNumber} ({f.citationVerified ? 'Verified' : 'Unverified'})
                                </button>
                              </div>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)', marginBottom: 4 }}>
                              Category: {f.category}
                            </div>
                            <p style={{ margin: '0 0 8px', fontSize: 13, lineHeight: 1.5 }}>{f.explanation}</p>
                            <blockquote
                              style={{
                                margin: 0,
                                padding: '8px 10px',
                                borderLeft: '3px solid var(--cg-navy)',
                                background: '#f8fafc',
                                fontSize: 12,
                              }}
                            >
                              “{f.excerpt}”
                            </blockquote>
                            {f.citationWarning && (
                              <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--cg-amber)' }}>
                                ⚠ {f.citationWarning}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    {analysis.missingOrAmbiguousClauses.length > 0 && (
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 6 }}>
                          Missing or Ambiguous Clauses
                        </div>
                        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>
                          {analysis.missingOrAmbiguousClauses.map((m, i) => (
                            <li key={i} style={{ marginBottom: 4 }}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {analysis.suggestedChecklistItems.length > 0 && (
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 6 }}>
                          Suggested Checklist Items
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {analysis.suggestedChecklistItems.map((item, i) => (
                            <div
                              key={i}
                              style={{
                                padding: '8px 10px',
                                borderRadius: 6,
                                background: '#f8fafc',
                                border: '1px solid var(--cg-border)',
                                fontSize: 12,
                              }}
                            >
                              <strong>{item.title}</strong> ({item.clauseCategory} · {item.assignedRole})
                              <div style={{ color: 'var(--cg-text-muted)', marginTop: 2 }}>{item.reason}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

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
                    <option value="ANNUAL">ANNUAL</option>
                    <option value="MONTHLY">MONTHLY</option>
                    <option value="ONE_TIME">ONE_TIME</option>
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
                    <option value="DRAFT">DRAFT</option>
                    <option value="IN_REVIEW">IN_REVIEW</option>
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="EXPIRED">EXPIRED</option>
                    <option value="TERMINATED">TERMINATED</option>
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
                <span className="cg-badge cg-badge-amber">
                  Calculated Cancellation Notice Deadline: {previewNoticeDeadline}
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
    </div>
  );
};

export default ContractVaultApp;
