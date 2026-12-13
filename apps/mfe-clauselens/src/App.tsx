import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  HelpCircle,
  Languages,
  MessageCircleQuestion,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ClauseLensAnalysisDto,
  ClauseLensDocumentSummary,
  ClauseLensQaDto,
  ClauseLensSampleSummary,
  MfeMountProps,
} from '@clauseguard/domain';

function formatLanguageLabel(lang: 'en' | 'ml'): string {
  return lang === 'ml' ? 'Malayalam (മലയാളം)' : 'English';
}

function formatDocType(type: string): string {
  switch (type) {
    case 'LOAN_AGREEMENT':
      return 'Loan Agreement';
    case 'LEASE':
      return 'Rental / Property Lease';
    case 'EMPLOYMENT':
      return 'Employment Agreement';
    case 'INSURANCE':
      return 'Insurance Policy';
    default:
      return 'Personal Document';
  }
}

export const ClauseLensApp: React.FC<MfeMountProps> = ({
  token,
  bffBaseUrl,
  onUnauthorized,
}) => {
  const client = useMemo(
    () =>
      new ClauseGuardApiClient({
        baseUrl: bffBaseUrl,
        getToken: () => token,
        onUnauthorized,
      }),
    [bffBaseUrl, token, onUnauthorized]
  );

  const [documents, setDocuments] = useState<ClauseLensDocumentSummary[]>([]);
  const [samples, setSamples] = useState<ClauseLensSampleSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<{
    id: string;
    title: string;
    documentType: string;
    originalFileName: string | null;
    pageCount: number;
    pages: Array<{ pageNumber: number; text: string }>;
    analysis: ClauseLensAnalysisDto | null;
    qaHistory: ClauseLensQaDto[];
  } | null>(null);

  const [language, setLanguage] = useState<'en' | 'ml'>('en');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadType, setUploadType] = useState('LOAN_AGREEMENT');
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const [question, setQuestion] = useState('');
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'teal' | 'red' | 'amber';
    text: string;
    retryLang?: 'en' | 'ml';
  } | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const [res, samplesRes] = await Promise.all([
        client.listClauseLensDocuments(),
        client.listClauseLensSamples().catch(() => ({ samples: [] })),
      ]);
      setDocuments(res.documents);
      setSamples(samplesRes.samples);
      setSelectedId((prev) => {
        if (prev && res.documents.some((d) => d.id === prev)) return prev;
        return res.documents[0]?.id ?? null;
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to load your personal documents.',
      });
    } finally {
      setLoadingList(false);
    }
  }, [client]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDocumentDetail = useCallback(
    async (id: string) => {
      setLoadingDoc(true);
      setBanner(null);
      setCheckedItems({});
      try {
        const res = await client.getClauseLensDocument(id);
        setActiveDoc(res.document);
        if (res.document.analysis?.language) {
          setLanguage(res.document.analysis.language);
        }
      } catch (err) {
        setBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Unable to load selected document.',
        });
      } finally {
        setLoadingDoc(false);
      }
    },
    [client]
  );

  useEffect(() => {
    if (selectedId) {
      void loadDocumentDetail(selectedId);
    }
  }, [selectedId, loadDocumentDetail]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      setBanner({ type: 'amber', text: 'Select a PDF file to upload.' });
      return;
    }
    setUploading(true);
    setBanner(null);
    try {
      const res = await client.uploadClauseLensDocument({
        title: uploadTitle.trim() || uploadFile.name.replace(/\.pdf$/i, ''),
        documentType: uploadType,
        file: uploadFile,
      });
      setUploadTitle('');
      setUploadFile(null);
      await loadList();
      setSelectedId(res.document.id);
      setBanner({
        type: 'teal',
        text: `Uploaded "${res.document.title}" (${res.document.pageCount} page(s)). Choose English or Malayalam and click Explain Document.`,
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Upload failed. Please verify the PDF file.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleUseSample = async (sample: ClauseLensSampleSummary) => {
    setLoadingSampleId(sample.id);
    setBanner(null);
    try {
      const blob = await client.fetchClauseLensSamplePdfBlob(sample.id);
      const res = await client.uploadClauseLensDocument({
        title: sample.title,
        documentType: sample.documentType,
        file: blob,
        fileName: sample.fileName,
      });
      await loadList();
      setSelectedId(res.document.id);
      setAnalyzing(true);
      try {
        const analysisRes = await client.analyzeClauseLensDocument(res.document.id, language);
        await Promise.all([loadDocumentDetail(res.document.id), loadList()]);
        setBanner({
          type: analysisRes.analysis.isLiveAi ? 'teal' : 'amber',
          text: analysisRes.analysis.isLiveAi
            ? `Sample "${sample.title}" uploaded and explained in ${formatLanguageLabel(language)}.`
            : 'Sample uploaded. Live AI key not configured; deterministic fallback notice displayed.',
        });
      } catch (err) {
        const friendlyReason =
          err instanceof ApiClientError
            ? err.message
            : 'Sample uploaded, but AI explanation failed. Click Explain Document to retry.';
        setBanner({
          type: 'red',
          text: `${formatLanguageLabel(language)} analysis failed: ${friendlyReason}`,
          retryLang: language,
        });
      } finally {
        setAnalyzing(false);
      }
    } catch (err) {
      setBanner({
        type: 'red',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load sample document through the upload pipeline.',
      });
    } finally {
      setLoadingSampleId(null);
    }
  };

  const handleAnalyze = async (langOverride?: 'en' | 'ml') => {
    if (!activeDoc) return;
    const targetLang = langOverride ?? language;
    const previousAnalysis = activeDoc.analysis;
    setLanguage(targetLang);
    setAnalyzing(true);
    setBanner(null);
    try {
      const res = await client.analyzeClauseLensDocument(activeDoc.id, targetLang);
      setActiveDoc((prev) => (prev ? { ...prev, analysis: res.analysis } : prev));
      await loadList();
      setBanner({
        type: res.analysis.isLiveAi ? 'teal' : 'amber',
        text: res.analysis.isLiveAi
          ? `${formatLanguageLabel(targetLang)} explanation ready.`
          : 'Live AI key not configured; deterministic fallback notice displayed.',
      });
    } catch (err) {
      const friendlyReason =
        err instanceof ApiClientError
          ? err.message
          : 'The AI service is temporarily unavailable. Please retry.';

      let preservationNote = '';
      if (previousAnalysis) {
        const prevLangLabel = formatLanguageLabel(previousAnalysis.language);
        const prevTime = new Date(previousAnalysis.generatedAt).toLocaleString();
        preservationNote =
          previousAnalysis.language !== targetLang
            ? ` Your previous ${prevLangLabel} analysis from ${prevTime} is retained below.`
            : ` Your previous ${prevLangLabel} analysis from ${prevTime} is preserved below.`;
      }

      setBanner({
        type: 'red',
        text: `${formatLanguageLabel(targetLang)} analysis failed: ${friendlyReason}${preservationNote}`,
        retryLang: targetLang,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc || !question.trim()) return;
    setAsking(true);
    setBanner(null);
    try {
      const res = await client.askClauseLensQuestion(activeDoc.id, question.trim(), language);
      setActiveDoc((prev) =>
        prev ? { ...prev, qaHistory: [...prev.qaHistory, res.qa] } : prev
      );
      setQuestion('');
    } catch (err) {
      setBanner({
        type: 'red',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to answer your question right now. Please retry.',
      });
    } finally {
      setAsking(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!activeDoc) return;
    try {
      const blob = await client.fetchClauseLensPdfBlob(activeDoc.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeDoc.originalFileName || `${activeDoc.title}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Could not download personal PDF.',
      });
    }
  };

  const analysis = activeDoc?.analysis ?? null;
  const isMalayalam = analysis?.language === 'ml';

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">ClauseLens — Understand Before You Sign</h1>
          <p className="cg-page-subtitle">
            Private, plain-language legal literacy assistant for loans, leases, and personal
            agreements. Strictly isolated from enterprise records.
          </p>
        </div>
      </div>

      {/* Concise Legal-Information Safeguard */}
      <div className="cg-alert cg-alert-amber" style={{ marginBottom: 16 }}>
        <ShieldAlert size={17} style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ fontSize: 12.5 }}>
          <strong>Legal Information Notice:</strong> ClauseLens translates legal language and
          highlights consequences to help you prepare questions. It does <strong>not</strong>{' '}
          provide legal advice, guarantee outcomes, or tell you whether to sign. Consult a
          qualified lawyer or financial advisor before signing high-impact commitments.
        </div>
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
          style={{ marginBottom: 16, justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>{banner.text}</span>
          {banner.retryLang && (
            <button
              type="button"
              className="cg-btn cg-btn-secondary cg-btn-sm"
              disabled={analyzing}
              onClick={() => handleAnalyze(banner.retryLang)}
            >
              <RefreshCw size={12} /> Retry
            </button>
          )}
        </div>
      )}

      <div
        className="cg-split-pane"
        style={{ gridTemplateColumns: 'minmax(270px, 320px) minmax(0, 1fr)' }}
      >
        {/* Left Sidebar: Upload & Saved Personal Documents */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="cg-card">
            <div className="cg-section-header">
              <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Upload size={15} color="var(--cg-teal)" /> Upload Personal PDF
              </h2>
            </div>
            <form onSubmit={handleUpload}>
              <div className="cg-field">
                <label className="cg-label">Document Title</label>
                <input
                  className="cg-input"
                  placeholder="e.g., Home Loan Agreement"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                />
              </div>
              <div className="cg-field">
                <label className="cg-label">Document Type</label>
                <select
                  className="cg-select"
                  value={uploadType}
                  onChange={(e) => setUploadType(e.target.value)}
                >
                  <option value="LOAN_AGREEMENT">Bank / Personal Loan</option>
                  <option value="LEASE">Rental / Property Lease</option>
                  <option value="EMPLOYMENT">Employment Offer</option>
                  <option value="INSURANCE">Insurance Policy</option>
                  <option value="GENERAL">Other Agreement</option>
                </select>
              </div>
              <div className="cg-field">
                <label className="cg-label">Select PDF</label>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="cg-input"
                  onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                  required
                />
              </div>
              <button
                type="submit"
                className="cg-btn cg-btn-accent"
                style={{ width: '100%' }}
                disabled={uploading}
              >
                <Upload size={13} /> {uploading ? 'Uploading...' : 'Upload Document'}
              </button>
            </form>
          </div>

          <div className="cg-card">
            <div className="cg-section-header">
              <h2>Try a Sample Document</h2>
            </div>
            {samples.length === 0 ? (
              <div className="cg-empty" style={{ padding: 12 }}>
                No sample PDFs available.
              </div>
            ) : (
              <div>
                {samples.map((s) => (
                  <div key={s.id} className="cg-list-row" style={{ alignItems: 'center' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--cg-navy)' }}>
                        {s.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--cg-text-muted)', marginTop: 2 }}>
                        {s.summary}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="cg-btn cg-btn-secondary cg-btn-sm"
                      disabled={loadingSampleId !== null || uploading || analyzing}
                      onClick={() => handleUseSample(s)}
                      style={{ flexShrink: 0 }}
                    >
                      {loadingSampleId === s.id ? 'Loading...' : 'Try Sample'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="cg-card">
            <div className="cg-section-header">
              <h2>My Documents ({documents.length})</h2>
            </div>
            {loadingList ? (
              <div className="cg-skeleton" style={{ height: 80 }} />
            ) : documents.length === 0 ? (
              <div className="cg-empty" style={{ padding: 14 }}>
                Upload a loan, lease, or agreement PDF above to see plain-language explanations.
              </div>
            ) : (
              <div>
                {documents.map((d) => {
                  const isSel = selectedId === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedId(d.id)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 10px',
                        marginBottom: 4,
                        borderRadius: 6,
                        border: isSel ? '1px solid var(--cg-teal)' : '1px solid transparent',
                        background: isSel ? 'var(--cg-teal-soft)' : 'transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--cg-navy)' }}>
                        {d.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)', marginTop: 2 }}>
                        {formatDocType(d.documentType)} · {d.pageCount} page(s) ·{' '}
                        {d.hasAnalysis ? 'Explained' : 'Ready to explain'}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Reading Workspace */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!activeDoc ? (
            <div className="cg-card">
              <div className="cg-empty" style={{ padding: '48px 20px' }}>
                <FileText size={28} color="var(--cg-text-subtle)" style={{ marginBottom: 8 }} />
                <div style={{ fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 4 }}>
                  Understand your agreement before you sign
                </div>
                Upload or choose a personal PDF document on the left to review collateral, fees,
                penalties, and questions to ask in English or Malayalam.
              </div>
            </div>
          ) : loadingDoc ? (
            <div className="cg-card">
              <div className="cg-skeleton" style={{ height: 140 }} />
            </div>
          ) : (
            <>
              {/* Document Header & Language Action */}
              <div className="cg-card">
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <div>
                    <h2 style={{ margin: 0, fontSize: 18, color: 'var(--cg-navy)' }}>
                      {activeDoc.title}
                    </h2>
                    <div style={{ fontSize: 12.5, color: 'var(--cg-text-muted)', marginTop: 3 }}>
                      {formatDocType(activeDoc.documentType)} ·{' '}
                      {activeDoc.originalFileName || 'No file'} · {activeDoc.pageCount} page(s)
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Languages size={15} color="var(--cg-navy)" />
                      <select
                        className="cg-select"
                        style={{ width: 165 }}
                        value={language}
                        onChange={(e) => setLanguage(e.target.value as 'en' | 'ml')}
                        aria-label="Explanation language"
                      >
                        <option value="en">English (Plain)</option>
                        <option value="ml">Malayalam (മലയാളം)</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      className="cg-btn cg-btn-accent"
                      disabled={analyzing}
                      onClick={() => handleAnalyze()}
                    >
                      <Sparkles size={14} />
                      {analyzing
                        ? 'Explaining...'
                        : analysis
                          ? `Explain in ${language === 'ml' ? 'Malayalam' : 'English'}`
                          : 'Explain Document'}
                    </button>
                    {activeDoc.originalFileName && (
                      <button
                        type="button"
                        className="cg-btn cg-btn-secondary cg-btn-sm"
                        onClick={handleDownloadPdf}
                      >
                        <Download size={13} /> PDF
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {analyzing && (
                <div className="cg-card">
                  <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--cg-text-muted)', marginBottom: 10 }}>
                    Preparing plain-language {formatLanguageLabel(language)} breakdown...
                  </div>
                  <div className="cg-skeleton" style={{ height: 100 }} />
                </div>
              )}

              {analysis && (
                <>
                  {/* 1. What You Need to Know Before Signing */}
                  <div
                    className={`cg-card ${isMalayalam ? 'cg-lang-ml' : ''}`}
                    style={{ borderLeft: '4px solid var(--cg-teal)' }}
                  >
                    <div className="cg-section-header">
                      <h2>What You Need to Know Before Signing</h2>
                      <div style={{ fontSize: 12, color: 'var(--cg-text-muted)' }}>
                        Showing: <strong>{formatLanguageLabel(analysis.language)}</strong> ·{' '}
                        {new Date(analysis.generatedAt).toLocaleString()} ·{' '}
                        <span className={analysis.isLiveAi ? '' : 'cg-badge cg-badge-amber'}>
                          {analysis.isLiveAi ? 'Live AI' : 'Fallback'}
                        </span>
                      </div>
                    </div>

                    <p style={{ margin: '0 0 16px', fontSize: 14.5, lineHeight: isMalayalam ? 1.8 : 1.65 }}>
                      {analysis.mustKnowSummary}
                    </p>

                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: 6,
                        background: 'var(--cg-surface-subtle)',
                        border: '1px solid var(--cg-border)',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--cg-navy)', marginBottom: 8 }}>
                        Before-You-Sign Checklist
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                        {analysis.beforeYouSignChecklist.map((item, idx) => (
                          <label
                            key={idx}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 8,
                              fontSize: 13.5,
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(checkedItems[idx])}
                              onChange={(e) =>
                                setCheckedItems({ ...checkedItems, [idx]: e.target.checked })
                              }
                              style={{ marginTop: 4 }}
                            />
                            <span
                              style={{
                                textDecoration: checkedItems[idx] ? 'line-through' : 'none',
                                color: checkedItems[idx] ? 'var(--cg-text-subtle)' : 'var(--cg-text)',
                              }}
                            >
                              {item}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 2. High-Impact Clauses & Consequences */}
                  <div className={`cg-card ${isMalayalam ? 'cg-lang-ml' : ''}`}>
                    <div className="cg-section-header">
                      <h2>High-Impact Clauses &amp; Consequences ({analysis.clauses.length})</h2>
                    </div>
                    <div>
                      {analysis.clauses.map((c, idx) => (
                        <div
                          key={`${c.clauseTitle}-${idx}`}
                          style={{
                            padding: '16px 0',
                            borderBottom:
                              idx < analysis.clauses.length - 1
                                ? '1px solid var(--cg-border)'
                                : 'none',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 8,
                              marginBottom: 8,
                            }}
                          >
                            <strong style={{ fontSize: 15, color: 'var(--cg-navy)' }}>
                              {c.clauseTitle}
                            </strong>
                            <span
                              className={`cg-badge ${
                                c.impactLevel === 'HIGH'
                                  ? 'cg-badge-red'
                                  : c.impactLevel === 'MEDIUM'
                                    ? 'cg-badge-amber'
                                    : 'cg-badge-teal'
                              }`}
                            >
                              {c.impactLevel === 'HIGH'
                                ? 'High Impact'
                                : c.impactLevel === 'MEDIUM'
                                  ? 'Moderate Impact'
                                  : 'Standard Term'}
                            </span>
                          </div>

                          <p style={{ margin: '0 0 8px', fontSize: 14, lineHeight: isMalayalam ? 1.8 : 1.6 }}>
                            {c.plainLanguageExplanation}
                          </p>
                          <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--cg-text-muted)' }}>
                            <strong>Why it matters:</strong> {c.whyItMatters}
                          </p>

                          <div className="cg-grid-2" style={{ gap: 10, marginBottom: 12 }}>
                            <div
                              style={{
                                padding: 11,
                                borderRadius: 6,
                                background: 'var(--cg-teal-soft)',
                                border: '1px solid #99f6e4',
                                fontSize: 13,
                              }}
                            >
                              <div style={{ fontSize: 11.5, fontWeight: 700, color: '#0f766e', marginBottom: 4 }}>
                                Hypothetical Example (Not Actual Contract Terms)
                              </div>
                              <div>{c.relatableExample}</div>
                            </div>
                            <div
                              style={{
                                padding: 11,
                                borderRadius: 6,
                                background: 'var(--cg-amber-bg)',
                                border: '1px solid var(--cg-amber-border)',
                                fontSize: 13,
                              }}
                            >
                              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--cg-amber)', marginBottom: 4 }}>
                                Conditional What-If Scenario
                              </div>
                              <div>{c.whatIfScenario}</div>
                            </div>
                          </div>

                          {c.obligations.length > 0 && (
                            <div style={{ fontSize: 13, marginBottom: 8 }}>
                              <strong>Financial, Property, or Other Obligations:</strong>
                              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                                {c.obligations.map((o, i) => (
                                  <li key={i}>{o}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {c.questionsToAsk.length > 0 && (
                            <div style={{ fontSize: 13, marginBottom: 10 }}>
                              <strong>
                                <HelpCircle size={13} style={{ verticalAlign: 'middle' }} /> Questions
                                to Ask Before Signing:
                              </strong>
                              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                                {c.questionsToAsk.map((q, i) => (
                                  <li key={i}>{q}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* Progressive Disclosure for Legal Evidence & Uncertainty */}
                          <details
                            style={{
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: 'var(--cg-surface-subtle)',
                              border: '1px solid var(--cg-border)',
                              fontSize: 12.5,
                            }}
                          >
                            <summary
                              style={{
                                cursor: 'pointer',
                                fontWeight: 600,
                                color: 'var(--cg-navy)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <ChevronRight size={13} /> Original Clause Evidence (Page {c.pageNumber})
                              · {c.citationVerified ? 'Verified Quote' : 'Unverified Citation'}
                            </summary>
                            <div style={{ marginTop: 8 }}>
                              <blockquote
                                style={{
                                  margin: '0 0 8px',
                                  padding: '7px 10px',
                                  borderLeft: '2px solid var(--cg-navy)',
                                  background: '#ffffff',
                                }}
                              >
                                “{c.originalText}”
                              </blockquote>
                              <div style={{ color: 'var(--cg-text-muted)' }}>
                                <strong>Uncertainty / Limitations:</strong> {c.uncertaintyOrLimitations}
                              </div>
                              {c.citationWarning && (
                                <div style={{ color: 'var(--cg-amber)', marginTop: 4 }}>
                                  {c.citationWarning}
                                </div>
                              )}
                            </div>
                          </details>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* 3. Document-Specific Q&A */}
              <div className="cg-card">
                <div className="cg-section-header">
                  <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <MessageCircleQuestion size={15} color="var(--cg-teal)" /> Ask a Question
                    About This Document
                  </h3>
                </div>
                <form
                  onSubmit={handleAsk}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}
                >
                  <input
                    className="cg-input"
                    style={{ flex: 1, minWidth: 220 }}
                    placeholder={
                      language === 'ml'
                        ? 'Ask about penalties, property collateral, or fees (answered in Malayalam)...'
                        : 'e.g., What happens if I miss a payment or repay early?'
                    }
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    required
                    minLength={3}
                  />
                  <button type="submit" className="cg-btn cg-btn-primary" disabled={asking}>
                    {asking ? 'Answering...' : 'Ask'}
                  </button>
                </form>

                {activeDoc.qaHistory.length === 0 ? (
                  <div className="cg-empty" style={{ padding: 14 }}>
                    Ask a specific question to get a grounded answer with page citations.
                  </div>
                ) : (
                  <div>
                    {[...activeDoc.qaHistory].reverse().map((qa, idx) => (
                      <div
                        key={idx}
                        className={qa.language === 'ml' ? 'cg-lang-ml' : ''}
                        style={{
                          padding: '12px 0',
                          borderBottom:
                            idx < activeDoc.qaHistory.length - 1
                              ? '1px solid var(--cg-border)'
                              : 'none',
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--cg-navy)' }}>
                          Q: {qa.question}
                        </div>
                        <div style={{ fontSize: 13.5, marginTop: 4, lineHeight: 1.65 }}>
                          {qa.answer}
                        </div>
                        {qa.citations.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                            {qa.citations.map((cit, i) => (
                              <span
                                key={i}
                                className={`cg-badge ${
                                  cit.citationVerified ? 'cg-badge-green' : 'cg-badge-amber'
                                }`}
                              >
                                {cit.citationVerified ? (
                                  <CheckCircle2 size={11} />
                                ) : (
                                  <AlertTriangle size={11} />
                                )}
                                Page {cit.pageNumber}: “{cit.excerpt.slice(0, 70)}”
                              </span>
                            ))}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)', marginTop: 6 }}>
                          Limitation: {qa.uncertaintyNote}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClauseLensApp;
