import React, { useCallback, useEffect, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiClientError, ClauseGuardApiClient } from '@clauseguard/api-client';
import type {
  ClauseLensAnalysisDto,
  ClauseLensDocumentSummary,
  ClauseLensQaDto,
  ClauseLensSampleSummary,
} from '@clauseguard/domain';
import { colors, sharedStyles } from '../theme';
import {
  openProtectedPdf,
  prepareSampleUploadInput,
  toUploadablePdfInput,
} from '../utils/pdfPlatform';

interface Props {
  client: ClauseGuardApiClient;
}

const DOC_TYPES = [
  { key: 'LOAN_AGREEMENT', label: 'Loan' },
  { key: 'LEASE', label: 'Lease' },
  { key: 'EMPLOYMENT', label: 'Job Offer' },
  { key: 'INSURANCE', label: 'Insurance' },
  { key: 'GENERAL', label: 'Other' },
] as const;

function formatLanguageLabel(lang: 'en' | 'ml'): string {
  return lang === 'ml' ? 'Malayalam (മലയാളം)' : 'English';
}

export const ClauseLensScreen: React.FC<Props> = ({ client }) => {
  const [documents, setDocuments] = useState<ClauseLensDocumentSummary[]>([]);
  const [samples, setSamples] = useState<ClauseLensSampleSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<{
    id: string;
    title: string;
    documentType: string;
    originalFileName: string | null;
    pageCount: number;
    analysis: ClauseLensAnalysisDto | null;
    qaHistory: ClauseLensQaDto[];
  } | null>(null);

  const [language, setLanguage] = useState<'en' | 'ml'>('en');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadType, setUploadType] = useState('LOAN_AGREEMENT');
  const [pickedFile, setPickedFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [expandedEvidence, setExpandedEvidence] = useState<Record<number, boolean>>({});
  const [question, setQuestion] = useState('');

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'teal' | 'amber' | 'red';
    text: string;
    retryLang?: 'en' | 'ml';
  } | null>(null);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const [docsRes, samplesRes] = await Promise.all([
        client.listClauseLensDocuments(),
        client.listClauseLensSamples().catch(() => ({ samples: [] })),
      ]);
      setDocuments(docsRes.documents);
      setSamples(samplesRes.samples);
      setSelectedId((prev) => {
        if (prev && docsRes.documents.some((d) => d.id === prev)) return prev;
        return docsRes.documents[0]?.id ?? null;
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

  const loadDetail = useCallback(
    async (docId: string) => {
      setLoadingDoc(true);
      setCheckedItems({});
      setExpandedEvidence({});
      try {
        const res = await client.getClauseLensDocument(docId);
        setActiveDoc(res.document);
        if (res.document.analysis?.language) {
          setLanguage(res.document.analysis.language);
        }
      } catch (err) {
        setBanner({
          type: 'red',
          text: err instanceof Error ? err.message : 'Unable to open document.',
        });
      } finally {
        setLoadingDoc(false);
      }
    },
    [client]
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setActiveDoc(null);
    }
  }, [selectedId, loadDetail]);

  const handlePickPdf = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });
      if (!res.canceled && res.assets[0]) {
        setPickedFile(res.assets[0]);
        if (!uploadTitle.trim()) {
          setUploadTitle(res.assets[0].name.replace(/\.pdf$/i, ''));
        }
      }
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Unable to pick PDF file.',
      });
    }
  };

  const handleUpload = async () => {
    if (!pickedFile) {
      setBanner({ type: 'amber', text: 'Select a PDF document first.' });
      return;
    }
    setUploading(true);
    setBanner(null);
    try {
      const res = await client.uploadClauseLensDocument({
        title: uploadTitle.trim() || pickedFile.name.replace(/\.pdf$/i, ''),
        documentType: uploadType,
        file: toUploadablePdfInput(pickedFile),
        fileName: pickedFile.name,
      });
      setUploadTitle('');
      setPickedFile(null);
      await loadList();
      setSelectedId(res.document.id);
      setBanner({
        type: 'teal',
        text: `Uploaded "${res.document.title}" (${res.document.pageCount} page(s)). Choose a language and tap Explain Document.`,
      });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'PDF upload failed.',
      });
    } finally {
      setUploading(false);
    }
  };

  const runAnalysis = async (
    docId: string,
    targetLang: 'en' | 'ml',
    previousAnalysis: ClauseLensAnalysisDto | null
  ) => {
    setAnalyzing(true);
    setBanner(null);
    try {
      const res = await client.analyzeClauseLensDocument(docId, targetLang);
      await Promise.all([loadDetail(docId), loadList()]);
      setBanner({
        type: res.analysis.isLiveAi ? 'teal' : 'amber',
        text: res.analysis.isLiveAi
          ? `${formatLanguageLabel(targetLang)} explanation ready (${res.analysis.model}).`
          : 'Live AI key not configured; deterministic fallback notice displayed.',
      });
    } catch (err) {
      const friendlyReason =
        err instanceof ApiClientError
          ? err.message
          : 'The AI service is temporarily unavailable. Please retry.';
      const preservationNote = previousAnalysis
        ? ` Your previous ${formatLanguageLabel(previousAnalysis.language)} analysis (${new Date(previousAnalysis.generatedAt).toLocaleString()}) is preserved below.`
        : '';
      setBanner({
        type: 'red',
        text: `${formatLanguageLabel(targetLang)} analysis failed: ${friendlyReason}${preservationNote}`,
        retryLang: targetLang,
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleUseSample = async (sample: ClauseLensSampleSummary) => {
    setLoadingSampleId(sample.id);
    setBanner(null);
    try {
      const fileInput = await prepareSampleUploadInput(client, sample.id, sample.fileName);
      const uploaded = await client.uploadClauseLensDocument({
        title: sample.title,
        documentType: sample.documentType,
        file: fileInput,
        fileName: sample.fileName,
      });
      await loadList();
      setSelectedId(uploaded.document.id);
      await runAnalysis(uploaded.document.id, language, null);
    } catch (err) {
      setBanner({
        type: 'red',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to import sample document through the upload pipeline.',
      });
    } finally {
      setLoadingSampleId(null);
    }
  };

  const handleAsk = async () => {
    if (!activeDoc || !question.trim()) return;
    setAsking(true);
    setBanner(null);
    try {
      await client.askClauseLensQuestion(activeDoc.id, question.trim(), language);
      setQuestion('');
      await loadDetail(activeDoc.id);
    } catch (err) {
      setBanner({
        type: 'red',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to answer your question right now.',
      });
    } finally {
      setAsking(false);
    }
  };

  const handleOpenPdf = async () => {
    if (!activeDoc) return;
    try {
      const msg = await openProtectedPdf(
        client,
        `/api/v1/clauselens/documents/${activeDoc.id}/document`,
        activeDoc.originalFileName || `${activeDoc.title}.pdf`
      );
      setBanner({ type: 'teal', text: msg });
    } catch (err) {
      setBanner({
        type: 'red',
        text: err instanceof Error ? err.message : 'Could not open personal PDF.',
      });
    }
  };

  const analysis = activeDoc?.analysis ?? null;

  return (
    <ScrollView
      style={sharedStyles.screenContainer}
      contentContainerStyle={sharedStyles.scrollContent}
      refreshControl={<RefreshControl refreshing={loadingList} onRefresh={() => void loadList()} />}
    >
      <View style={sharedStyles.alertAmber}>
        <Text style={{ fontSize: 12.5, color: '#92400E', lineHeight: 18 }}>
          Legal Information Notice: ClauseLens translates legal terms into plain English or
          Malayalam and prepares questions to ask. It is not legal advice and never tells you
          whether to sign. Personal documents are strictly isolated from enterprise records.
        </Text>
      </View>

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
          {banner.retryLang && activeDoc && (
            <Pressable
              onPress={() => void runAnalysis(activeDoc.id, banner.retryLang!, activeDoc.analysis)}
              style={[sharedStyles.secondaryBtn, { marginTop: 8 }]}
            >
              <Text style={sharedStyles.btnTextDark}>Retry</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Upload Personal PDF */}
      <View style={sharedStyles.panel}>
        <Text style={sharedStyles.sectionHeading}>Upload Personal PDF</Text>
        <TextInput
          style={[sharedStyles.input, { marginBottom: 10 }]}
          placeholder="Document title (e.g., Home Loan Agreement)"
          value={uploadTitle}
          onChangeText={setUploadTitle}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {DOC_TYPES.map((t) => {
            const active = uploadType === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setUploadType(t.key)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: active ? colors.teal : colors.borderStrong,
                  backgroundColor: active ? colors.tealSoft : colors.surface,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: active ? colors.tealHover : colors.textMuted,
                  }}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={() => void handlePickPdf()} style={[sharedStyles.secondaryBtn, { marginBottom: 10 }]}>
          <Text style={sharedStyles.btnTextDark}>
            {pickedFile ? `Selected: ${pickedFile.name}` : 'Choose PDF File'}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => void handleUpload()}
          disabled={uploading}
          style={[sharedStyles.accentBtn, uploading && { opacity: 0.6 }]}
        >
          <Text style={sharedStyles.btnTextLight}>
            {uploading ? 'Uploading...' : 'Upload Document'}
          </Text>
        </Pressable>
      </View>

      {/* Try a Sample Document */}
      <View style={sharedStyles.panel}>
        <Text style={sharedStyles.sectionHeading}>Try a Sample Document</Text>
        {samples.length === 0 ? (
          <Text style={sharedStyles.mutedText}>No sample PDFs available.</Text>
        ) : (
          samples.map((s) => (
            <View key={s.id} style={sharedStyles.dividerRow}>
              <View style={sharedStyles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 13.5 }}>
                    {s.title}
                  </Text>
                  <Text style={[sharedStyles.subtleText, { marginTop: 2 }]}>{s.summary}</Text>
                </View>
                <Pressable
                  onPress={() => void handleUseSample(s)}
                  disabled={loadingSampleId !== null || uploading || analyzing}
                  style={sharedStyles.secondaryBtn}
                >
                  <Text style={sharedStyles.btnTextDark}>
                    {loadingSampleId === s.id ? 'Loading...' : 'Try Sample'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Personal Document History */}
      <View style={sharedStyles.panel}>
        <Text style={sharedStyles.sectionHeading}>My Documents ({documents.length})</Text>
        {documents.length === 0 ? (
          <Text style={sharedStyles.mutedText}>
            Upload a personal PDF or try a sample document above to get started.
          </Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {documents.map((d) => {
                const active = selectedId === d.id;
                return (
                  <Pressable
                    key={d.id}
                    onPress={() => setSelectedId(d.id)}
                    style={{
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      borderRadius: 6,
                      borderWidth: active ? 2 : 1,
                      borderColor: active ? colors.teal : colors.borderStrong,
                      backgroundColor: active ? colors.tealSoft : colors.surface,
                      maxWidth: 220,
                    }}
                  >
                    <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 12.5 }} numberOfLines={1}>
                      {d.title}
                    </Text>
                    <Text style={sharedStyles.subtleText}>
                      {d.pageCount}p · {d.hasAnalysis ? 'Explained' : 'Ready'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>

      {/* Active Document Reading & Analysis */}
      {loadingDoc ? (
        <ActivityIndicator size="large" color={colors.teal} style={{ marginVertical: 20 }} />
      ) : (
        activeDoc && (
          <>
            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>{activeDoc.title}</Text>
              <Text style={[sharedStyles.subtleText, { marginBottom: 10 }]}>
                {activeDoc.originalFileName || 'No PDF'} · {activeDoc.pageCount} page(s)
              </Text>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                <Pressable
                  onPress={() => setLanguage('en')}
                  style={[
                    language === 'en' ? sharedStyles.primaryBtn : sharedStyles.secondaryBtn,
                    { flex: 1 },
                  ]}
                >
                  <Text style={language === 'en' ? sharedStyles.btnTextLight : sharedStyles.btnTextDark}>
                    English
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setLanguage('ml')}
                  style={[
                    language === 'ml' ? sharedStyles.primaryBtn : sharedStyles.secondaryBtn,
                    { flex: 1 },
                  ]}
                >
                  <Text style={language === 'ml' ? sharedStyles.btnTextLight : sharedStyles.btnTextDark}>
                    Malayalam (മലയാളം)
                  </Text>
                </Pressable>
              </View>

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={() => void runAnalysis(activeDoc.id, language, activeDoc.analysis)}
                  disabled={analyzing}
                  style={[sharedStyles.accentBtn, { flex: 1 }]}
                >
                  <Text style={sharedStyles.btnTextLight}>
                    {analyzing
                      ? 'Explaining...'
                      : analysis
                        ? `Explain in ${language === 'ml' ? 'Malayalam' : 'English'}`
                        : 'Explain Document'}
                  </Text>
                </Pressable>
                {activeDoc.originalFileName && (
                  <Pressable onPress={() => void handleOpenPdf()} style={sharedStyles.secondaryBtn}>
                    <Text style={sharedStyles.btnTextDark}>Open PDF</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {analysis && (
              <>
                <View style={[sharedStyles.panel, { borderLeftWidth: 4, borderLeftColor: colors.teal }]}>
                  <Text style={sharedStyles.sectionHeading}>What You Need to Know Before Signing</Text>
                  <Text style={[sharedStyles.subtleText, { marginBottom: 8 }]}>
                    Showing: {formatLanguageLabel(analysis.language)} ·{' '}
                    {new Date(analysis.generatedAt).toLocaleString()} ·{' '}
                    {analysis.isLiveAi ? `Live AI (${analysis.model})` : 'Deterministic fallback'}
                  </Text>
                  <Text style={{ fontSize: 14, lineHeight: 22, marginBottom: 12 }}>
                    {analysis.mustKnowSummary}
                  </Text>

                  <Text style={sharedStyles.sectionSubheading}>Before-You-Sign Checklist</Text>
                  {analysis.beforeYouSignChecklist.map((item, idx) => (
                    <Pressable
                      key={idx}
                      onPress={() =>
                        setCheckedItems((prev) => ({ ...prev, [idx]: !prev[idx] }))
                      }
                      style={{ flexDirection: 'row', gap: 8, paddingVertical: 5, alignItems: 'flex-start' }}
                    >
                      <Text style={{ fontSize: 15 }}>{checkedItems[idx] ? '☑' : '☐'}</Text>
                      <Text
                        style={{
                          flex: 1,
                          fontSize: 13.5,
                          textDecorationLine: checkedItems[idx] ? 'line-through' : 'none',
                          color: checkedItems[idx] ? colors.textSubtle : colors.text,
                        }}
                      >
                        {item}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <View style={sharedStyles.panel}>
                  <Text style={sharedStyles.sectionHeading}>
                    High-Impact Clauses &amp; Consequences ({analysis.clauses.length})
                  </Text>
                  {analysis.clauses.map((c, idx) => {
                    const showEv = Boolean(expandedEvidence[idx]);
                    return (
                      <View key={idx} style={sharedStyles.dividerRow}>
                        <View style={sharedStyles.rowBetween}>
                          <Text style={{ fontWeight: '700', color: colors.navy, flex: 1, fontSize: 14.5 }}>
                            {c.clauseTitle}
                          </Text>
                          <Text
                            style={{
                              fontSize: 11.5,
                              fontWeight: '700',
                              color:
                                c.impactLevel === 'HIGH'
                                  ? colors.red
                                  : c.impactLevel === 'MEDIUM'
                                    ? colors.amber
                                    : colors.teal,
                            }}
                          >
                            {c.impactLevel}
                          </Text>
                        </View>

                        <Text style={{ fontSize: 14, lineHeight: 21, marginTop: 6 }}>
                          {c.plainLanguageExplanation}
                        </Text>
                        <Text style={[sharedStyles.mutedText, { marginTop: 6 }]}>
                          <Text style={{ fontWeight: '700' }}>Why it matters: </Text>
                          {c.whyItMatters}
                        </Text>

                        <View style={[sharedStyles.alertTeal, { marginTop: 8, marginBottom: 6 }]}>
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.tealHover }}>
                            Hypothetical Example (Not Actual Contract Terms)
                          </Text>
                          <Text style={{ fontSize: 13, marginTop: 2 }}>{c.relatableExample}</Text>
                        </View>

                        <View style={[sharedStyles.alertAmber, { marginBottom: 8 }]}>
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.amber }}>
                            Conditional What-If Scenario
                          </Text>
                          <Text style={{ fontSize: 13, marginTop: 2 }}>{c.whatIfScenario}</Text>
                        </View>

                        {c.obligations.length > 0 && (
                          <View style={{ marginBottom: 6 }}>
                            <Text style={sharedStyles.sectionSubheading}>Obligations</Text>
                            {c.obligations.map((o, i) => (
                              <Text key={i} style={sharedStyles.mutedText}>
                                • {o}
                              </Text>
                            ))}
                          </View>
                        )}

                        {c.questionsToAsk.length > 0 && (
                          <View style={{ marginBottom: 8 }}>
                            <Text style={sharedStyles.sectionSubheading}>
                              Questions to Ask Before Signing
                            </Text>
                            {c.questionsToAsk.map((q, i) => (
                              <Text key={i} style={sharedStyles.mutedText}>
                                • {q}
                              </Text>
                            ))}
                          </View>
                        )}

                        <Pressable
                          onPress={() =>
                            setExpandedEvidence((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                          style={sharedStyles.secondaryBtn}
                        >
                          <Text style={sharedStyles.btnTextDark}>
                            {showEv ? 'Hide' : 'Show'} Original Clause Evidence (Page {c.pageNumber}{' '}
                            · {c.citationVerified ? 'Verified' : 'Unverified'})
                          </Text>
                        </Pressable>

                        {showEv && (
                          <View style={{ marginTop: 8, padding: 10, backgroundColor: colors.surfaceSubtle }}>
                            <Text style={{ fontStyle: 'italic', fontSize: 12.5, lineHeight: 19 }}>
                              “{c.originalText}”
                            </Text>
                            <Text style={[sharedStyles.subtleText, { marginTop: 4 }]}>
                              Uncertainty: {c.uncertaintyOrLimitations}
                            </Text>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              </>
            )}

            {/* Document-Specific Q&A */}
            <View style={sharedStyles.panel}>
              <Text style={sharedStyles.sectionHeading}>Ask a Question About This Document</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                <TextInput
                  style={[sharedStyles.input, { flex: 1 }]}
                  placeholder={
                    language === 'ml'
                      ? 'Ask about collateral, penalties, or fees (Malayalam)...'
                      : 'e.g., What happens if I miss one payment?'
                  }
                  value={question}
                  onChangeText={setQuestion}
                />
                <Pressable
                  onPress={() => void handleAsk()}
                  disabled={asking}
                  style={sharedStyles.primaryBtn}
                >
                  <Text style={sharedStyles.btnTextLight}>{asking ? '...' : 'Ask'}</Text>
                </Pressable>
              </View>

              {activeDoc.qaHistory.length === 0 ? (
                <Text style={sharedStyles.mutedText}>
                  Ask any document question to receive a page-cited answer.
                </Text>
              ) : (
                [...activeDoc.qaHistory].reverse().map((qa, idx) => (
                  <View key={idx} style={sharedStyles.dividerRow}>
                    <Text style={{ fontWeight: '700', color: colors.navy, fontSize: 13.5 }}>
                      Q: {qa.question}
                    </Text>
                    <Text style={{ fontSize: 13.5, lineHeight: 20, marginTop: 4 }}>{qa.answer}</Text>
                    {qa.citations.map((cit, i) => (
                      <Text key={i} style={[sharedStyles.subtleText, { marginTop: 4 }]}>
                        Page {cit.pageNumber} ({cit.citationVerified ? 'Verified' : 'Unverified'}): “
                        {cit.excerpt.slice(0, 75)}”
                      </Text>
                    ))}
                  </View>
                ))
              )}
            </View>
          </>
        )
      )}
    </ScrollView>
  );
};
