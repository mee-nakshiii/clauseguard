import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSearch,
  HelpCircle,
  Languages,
  MessageCircleQuestion,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ClauseLensAnalysisDto,
  ClauseLensDocumentSummary,
  ClauseLensQaDto,
  MfeMountProps,
} from '@clauseguard/domain';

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const [banner, setBanner] = useState<{ type: 'teal' | 'red' | 'amber'; text: string } | null>(
    null
  );

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await client.listClauseLensDocuments();
      setDocuments(res.documents);
      if (!selectedId && res.documents[0]) {
        setSelectedId(res.documents[0].id);
      }
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to load personal documents.',
      });
    } finally {
      setLoadingList(false);
    }
  }, [client, selectedId]);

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
      setBanner({ type: 'amber', text: 'Please select a PDF document to upload.' });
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
        text: `Uploaded "${res.document.title}" (${res.document.pageCount} page(s)). Choose English or Malayalam and click Analyze.`,
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Upload failed.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleAnalyze = async (langOverride?: 'en' | 'ml') => {
    if (!activeDoc) return;
    const targetLang = langOverride ?? language;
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
          ? `ClauseLens ${targetLang === 'ml' ? 'Malayalam' : 'English'} explanation ready (${res.analysis.model}).`
          : 'Live AI key not configured; deterministic fallback shown.',
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Analysis failed. Please retry.',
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
        text: err instanceof Error ? err.message : 'Unable to answer question right now.',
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

  return (
    <div>
      <div className="cg-page-header">
        <div>
          <h1 className="cg-page-title">ClauseLens — Understand Before You Sign</h1>
          <p className="cg-page-subtitle">
            Personal, strictly isolated document helper translating legal jargon into plain English
            or Malayalam with everyday examples.
          </p>
        </div>
        <span className="cg-badge cg-badge-teal">Personal Workspace (Isolated from Enterprise)</span>
      </div>

      <div className="cg-alert cg-alert-amber" style={{ marginBottom: 16 }}>
        <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Important Legal-Information Notice:</strong> ClauseLens helps you understand
          commitments, risks, and questions to ask before signing. It is{' '}
          <strong>not legal advice</strong>, does not guarantee outcomes, and never tells you
          whether to sign. Consult a qualified lawyer or financial advisor for high-impact loans,
          property liens, or binding contracts.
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
          style={{ marginBottom: 16 }}
        >
          {banner.text}
        </div>
      )}

      <div className="cg-split-pane" style={{ gridTemplateColumns: 'minmax(280px, 340px) minmax(0, 1fr)' }}>
        {/* Left Column: Upload & Personal Document History */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="cg-card">
            <h2 className="cg-card-title">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Upload size={16} color="var(--cg-teal)" /> Upload Personal Document
              </span>
            </h2>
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
                  <option value="EMPLOYMENT">Employment Agreement</option>
                  <option value="INSURANCE">Insurance / Financial Policy</option>
                  <option value="GENERAL">Other Legal Document</option>
                </select>
              </div>
              <div className="cg-field">
                <label className="cg-label">PDF File</label>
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
                <Upload size={14} /> {uploading ? 'Uploading & Extracting...' : 'Upload PDF'}
              </button>
            </form>
          </div>

          <div className="cg-card">
            <h2 className="cg-card-title">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <FileSearch size={16} color="var(--cg-navy)" /> My Documents ({documents.length})
              </span>
            </h2>
            {loadingList ? (
              <div className="cg-skeleton" style={{ height: 90 }} />
            ) : documents.length === 0 ? (
              <div className="cg-empty" style={{ padding: 14 }}>
                Upload a loan, lease, or personal agreement PDF to get started.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {documents.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedId(d.id)}
                    style={{
                      textAlign: 'left',
                      padding: 10,
                      borderRadius: 8,
                      border:
                        selectedId === d.id
                          ? '2px solid var(--cg-teal)'
                          : '1px solid var(--cg-border)',
                      background: selectedId === d.id ? 'var(--cg-teal-soft)' : '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--cg-navy)' }}>
                      {d.title}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)', marginTop: 3 }}>
                      {d.documentType} · {d.pageCount} page(s) ·{' '}
                      {d.hasAnalysis ? 'Analyzed' : 'Not analyzed'}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Plain-Language Breakdown & Q&A */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!activeDoc ? (
            <div className="cg-card">
              <div className="cg-empty">
                Select or upload a personal PDF document on the left to inspect consequential clauses
                in plain English or Malayalam.
              </div>
            </div>
          ) : loadingDoc ? (
            <div className="cg-card">
              <div className="cg-skeleton" style={{ height: 140 }} />
            </div>
          ) : (
            <>
              {/* Header & Language Controls */}
              <div className="cg-card">
                <div className="cg-page-header" style={{ marginBottom: 8 }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 18, color: 'var(--cg-navy)' }}>
                      {activeDoc.title}
                    </h2>
                    <div style={{ fontSize: 12.5, color: 'var(--cg-text-muted)', marginTop: 4 }}>
                      {activeDoc.originalFileName || 'Metadata only'} · {activeDoc.pageCount}{' '}
                      page(s)
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Languages size={15} color="var(--cg-navy)" />
                      <select
                        className="cg-select"
                        style={{ width: 155 }}
                        value={language}
                        onChange={(e) => setLanguage(e.target.value as 'en' | 'ml')}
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
                          ? `Re-analyze (${language.toUpperCase()})`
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
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>
                    Translating legal terms into plain{' '}
                    {language === 'ml' ? 'Malayalam' : 'English'}...
                  </div>
                  <div className="cg-skeleton" style={{ height: 90 }} />
                </div>
              )}

              {!analyzing && analysis && (
                <>
                  {/* Must-Know Summary + Before-You-Sign Checklist */}
                  <div className="cg-card" style={{ borderLeft: '4px solid var(--cg-teal)' }}>
                    <div className="cg-card-title">
                      <span>Must-Know Summary</span>
                      <span
                        className={`cg-badge ${
                          analysis.isLiveAi ? 'cg-badge-green' : 'cg-badge-amber'
                        }`}
                      >
                        {analysis.isLiveAi ? `LIVE_AI · ${analysis.model}` : 'FALLBACK'} ·{' '}
                        {analysis.language.toUpperCase()}
                      </span>
                    </div>
                    <p style={{ margin: '0 0 14px', fontSize: 14, lineHeight: 1.65 }}>
                      {analysis.mustKnowSummary}
                    </p>

                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: '#f8fafc',
                        border: '1px solid var(--cg-border)',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--cg-navy)', marginBottom: 8 }}>
                        Before-You-Sign Checklist
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {analysis.beforeYouSignChecklist.map((item, idx) => (
                          <label
                            key={idx}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 8,
                              fontSize: 13,
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(checkedItems[idx])}
                              onChange={(e) =>
                                setCheckedItems({ ...checkedItems, [idx]: e.target.checked })
                              }
                              style={{ marginTop: 3 }}
                            />
                            <span
                              style={{
                                textDecoration: checkedItems[idx] ? 'line-through' : 'none',
                              }}
                            >
                              {item}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* High-Impact Clauses */}
                  <div className="cg-card">
                    <h3 className="cg-card-title">
                      <span>Key Clauses Explained ({analysis.clauses.length})</span>
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {analysis.clauses.map((c, idx) => (
                        <div
                          key={`${c.clauseTitle}-${idx}`}
                          style={{
                            padding: 14,
                            borderRadius: 10,
                            border: '1px solid var(--cg-border)',
                            borderLeft:
                              c.impactLevel === 'HIGH'
                                ? '4px solid var(--cg-red)'
                                : c.impactLevel === 'MEDIUM'
                                  ? '4px solid var(--cg-amber)'
                                  : '4px solid var(--cg-teal)',
                          }}
                        >
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                            <strong style={{ fontSize: 15, color: 'var(--cg-navy)' }}>
                              {c.clauseTitle}
                            </strong>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <span
                                className={`cg-badge ${
                                  c.impactLevel === 'HIGH'
                                    ? 'cg-badge-red'
                                    : c.impactLevel === 'MEDIUM'
                                      ? 'cg-badge-amber'
                                      : 'cg-badge-teal'
                                }`}
                              >
                                {c.impactLevel} IMPACT
                              </span>
                              <span
                                className={`cg-badge ${
                                  c.citationVerified ? 'cg-badge-green' : 'cg-badge-amber'
                                }`}
                              >
                                {c.citationVerified ? (
                                  <CheckCircle2 size={11} />
                                ) : (
                                  <AlertTriangle size={11} />
                                )}
                                Page {c.pageNumber} ({c.citationVerified ? 'Verified' : 'Unverified'})
                              </span>
                            </div>
                          </div>

                          <div style={{ fontSize: 13.5, lineHeight: 1.6, marginBottom: 10 }}>
                            <strong>Plain-Language Meaning:</strong> {c.plainLanguageExplanation}
                          </div>
                          <div style={{ fontSize: 13, color: 'var(--cg-text-muted)', marginBottom: 10 }}>
                            <strong>Why It Matters to You:</strong> {c.whyItMatters}
                          </div>

                          <div
                            style={{
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: '#f8fafc',
                              borderLeft: '3px solid var(--cg-navy)',
                              fontSize: 12,
                              marginBottom: 10,
                            }}
                          >
                            <strong>Original Document Text (Page {c.pageNumber}):</strong> “{c.originalText}”
                          </div>

                          <div className="cg-grid-2" style={{ gap: 10, marginBottom: 10 }}>
                            <div
                              style={{
                                padding: 10,
                                borderRadius: 8,
                                background: 'var(--cg-teal-soft)',
                                border: '1px solid #99f6e4',
                                fontSize: 12.5,
                              }}
                            >
                              <strong>Hypothetical Example (Not Actual Contract Terms):</strong>
                              <div style={{ marginTop: 4 }}>{c.relatableExample}</div>
                            </div>
                            <div
                              style={{
                                padding: 10,
                                borderRadius: 8,
                                background: 'var(--cg-amber-bg)',
                                border: '1px solid var(--cg-amber-border)',
                                fontSize: 12.5,
                              }}
                            >
                              <strong>Conditional What-If Scenario:</strong>
                              <div style={{ marginTop: 4 }}>{c.whatIfScenario}</div>
                            </div>
                          </div>

                          {c.obligations.length > 0 && (
                            <div style={{ fontSize: 12.5, marginBottom: 8 }}>
                              <strong>Potential Financial / Property Obligations:</strong>
                              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                                {c.obligations.map((o, i) => (
                                  <li key={i}>{o}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {c.questionsToAsk.length > 0 && (
                            <div style={{ fontSize: 12.5, marginBottom: 8 }}>
                              <strong>
                                <HelpCircle size={12} style={{ verticalAlign: 'middle' }} /> Questions to Ask Before Signing:
                              </strong>
                              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                                {c.questionsToAsk.map((q, i) => (
                                  <li key={i}>{q}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div style={{ fontSize: 12, color: 'var(--cg-text-subtle)' }}>
                            <strong>Uncertainty / Limitations:</strong> {c.uncertaintyOrLimitations}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Document-Specific Q&A */}
              <div className="cg-card">
                <h3 className="cg-card-title">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <MessageCircleQuestion size={16} color="var(--cg-teal)" /> Ask a Question About
                    This Document
                  </span>
                </h3>
                <form onSubmit={handleAsk} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  <input
                    className="cg-input"
                    style={{ flex: 1, minWidth: 220 }}
                    placeholder={
                      language === 'ml'
                        ? 'Ask about penalties, collateral, fees, or exit terms (answered in Malayalam)...'
                        : 'e.g., What happens if I repay early or miss one payment?'
                    }
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    required
                    minLength={3}
                  />
                  <button type="submit" className="cg-btn cg-btn-primary" disabled={asking}>
                    {asking ? 'Answering...' : 'Ask AI'}
                  </button>
                </form>

                {activeDoc.qaHistory.length === 0 ? (
                  <div className="cg-empty" style={{ padding: 14 }}>
                    Ask any question about fees, collateral, interest changes, or cancellation rights.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {[...activeDoc.qaHistory].reverse().map((qa, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          border: '1px solid var(--cg-border)',
                          background: '#f8fafc',
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--cg-navy)', marginBottom: 6 }}>
                          Q: {qa.question}
                        </div>
                        <div style={{ fontSize: 13.5, lineHeight: 1.6, marginBottom: 8 }}>
                          {qa.answer}
                        </div>
                        {qa.citations.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                            {qa.citations.map((cit, i) => (
                              <span
                                key={i}
                                className={`cg-badge ${
                                  cit.citationVerified ? 'cg-badge-green' : 'cg-badge-amber'
                                }`}
                              >
                                Page {cit.pageNumber}: “{cit.excerpt.slice(0, 75)}...”
                              </span>
                            ))}
                          </div>
                        )}
                        <div style={{ fontSize: 11.5, color: 'var(--cg-text-subtle)' }}>
                          Uncertainty: {qa.uncertaintyNote}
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
