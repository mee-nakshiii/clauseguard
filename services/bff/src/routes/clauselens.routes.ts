import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import type { AiProvider } from '@clauseguard/ai-core';
import {
  AnalyzeClauseLensSchema,
  AskClauseLensSchema,
  type ClauseLensDocumentSummary,
  type ClauseLensSampleSummary,
  CreateClauseLensDocumentSchema,
  type ExtractionStatus,
} from '@clauseguard/domain';
import { config } from '../config.js';
import {
  getClauseAnalysesCollection,
  getClauseLensDocumentsCollection,
} from '../db/mongo/client.js';
import type { ClauseLensDocumentRecord } from '../db/mongo/types.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { metrics } from '../metrics.js';
import { requireAuth } from '../middleware/auth.js';
import { pdfUpload } from '../middleware/upload.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';
import {
  extractPdfPages,
  readProtectedPdf,
  saveProtectedPdf,
} from '../services/pdfStorage.js';

export const clauselensRouter = Router();
clauselensRouter.use(requireAuth);

const DEMO_SAMPLES: ClauseLensSampleSummary[] = [
  {
    id: 'kaveri-bank-loan',
    title: 'Kaveri Demo Bank Loan Agreement',
    documentType: 'LOAN_AGREEMENT',
    fileName: '03-kaveri-demo-bank-loan-agreement.pdf',
    summary: 'Secured personal loan covering property collateral, variable interest resets, and prepayment fees.',
    isFictionalDemo: true,
  },
  {
    id: 'northwind-software',
    title: 'Northwind Software Vendor Agreement',
    documentType: 'GENERAL',
    fileName: '01-northwind-software-vendor-agreement.pdf',
    summary: 'Fictional software license with auto-renewal terms and a 60-day cancellation notice rule.',
    isFictionalDemo: true,
  },
  {
    id: 'contoso-cloud',
    title: 'Contoso Cloud Services Agreement',
    documentType: 'GENERAL',
    fileName: '02-contoso-cloud-services-agreement.pdf',
    summary: 'Fictional cloud services terms covering data residency, uptime exclusions, and liability caps.',
    isFictionalDemo: true,
  },
];

clauselensRouter.get('/samples', (_req, res) => {
  res.json({ samples: DEMO_SAMPLES });
});

clauselensRouter.get('/samples/:sampleId/pdf', async (req, res) => {
  const sample = DEMO_SAMPLES.find((s) => s.id === req.params.sampleId);
  if (!sample) {
    throw new AppError(404, 'CLAUSELENS_SAMPLE_NOT_FOUND', 'Requested sample document was not found.');
  }
  const filePath = path.join(config.REPO_ROOT, 'demo', 'pdfs', sample.fileName);
  const buffer = await fs.readFile(filePath);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${sample.fileName}"`);
  res.send(buffer);
});

async function loadOwnedClauseLensDoc(
  docId: string,
  ownerUserId: string
): Promise<ClauseLensDocumentRecord> {
  const doc = await getClauseLensDocumentsCollection().findOne({
    _id: docId,
    workspaceScope: 'CLAUSELENS',
  });

  if (!doc) {
    throw new AppError(404, 'CLAUSELENS_DOC_NOT_FOUND', 'Personal document not found.');
  }

  // Strict personal ownership check (enterprise admins cannot read another user's ClauseLens doc)
  if (doc.ownerUserId !== ownerUserId) {
    metrics.recordAuthFailure('forbidden_ownership');
    logger.warn({
      eventType: 'auth.rejected',
      reason: 'forbidden_ownership',
      workspace: 'clauselens',
    });
    throw new AppError(
      403,
      'DOCUMENT_OWNERSHIP_FORBIDDEN',
      'You do not have permission to access this personal document.'
    );
  }

  return doc;
}

function assertExtractablePages(doc: ClauseLensDocumentRecord) {
  const nonEmptyPages = doc.pages.filter((p) => p.text.trim().length > 0);
  if (doc.extractionStatus !== 'EXTRACTED' || nonEmptyPages.length === 0) {
    throw new AppError(
      422,
      'UNSUPPORTED_SCANNED_PDF',
      'This document has no extractable text (it may be a scanned or image-only PDF). OCR is deferred for this MVP; ClauseLens cannot analyze unreadable scans without risking hallucination.'
    );
  }
  return nonEmptyPages;
}

clauselensRouter.post(
  '/documents',
  pdfUpload.single('file'),
  validateBody(CreateClauseLensDocumentSchema),
  async (req, res) => {
    const ownerUserId = req.authUser!.id;
    const body = req.body as { title: string; documentType: string };

    let storageKey: string | null = null;
    let originalFileName: string | null = null;
    let pageCount = 0;
    let pages: Array<{ pageNumber: number; text: string }> = [];
    let extractionStatus: ExtractionStatus = 'PENDING';
    let extractionError: string | null = null;

    if (req.file) {
      storageKey = await saveProtectedPdf('clauselens', req.file.buffer);
      originalFileName = req.file.originalname;
      const extracted = await extractPdfPages(req.file.buffer);
      pageCount = extracted.pageCount;
      pages = extracted.pages;
      extractionStatus = extracted.extractionStatus;
      extractionError = extracted.extractionError;
      const nonEmptyPages = pages.filter((p) => p.text.trim().length > 0);
      metrics.recordPdfUpload(
        'clauselens',
        extractionStatus === 'EXTRACTED' && nonEmptyPages.length > 0
          ? 'extracted'
          : 'scanned_or_failed'
      );
    }

    const docId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    await getClauseLensDocumentsCollection().insertOne({
      _id: docId,
      workspaceScope: 'CLAUSELENS',
      ownerUserId,
      title: body.title,
      documentType: body.documentType,
      storageKey,
      originalFileName,
      pageCount,
      pages,
      extractionStatus,
      extractionError,
      analysis: null,
      qaHistory: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await recordAuditEvent({
      organizationId: null,
      actorUserId: ownerUserId,
      actorRole: req.authUser!.defaultRole,
      workspaceScope: 'CLAUSELENS',
      entityType: 'clauselens_document',
      entityId: docId,
      action: 'CLAUSELENS_DOCUMENT_CREATED',
      metadata: { documentType: body.documentType, pageCount, extractionStatus },
      requestId: req.requestId,
    });

    const summary: ClauseLensDocumentSummary = {
      id: docId,
      ownerUserId,
      title: body.title,
      documentType: body.documentType,
      originalFileName,
      pageCount,
      extractionStatus,
      hasAnalysis: false,
      createdAt: nowIso,
    };

    res.status(201).json({ document: summary });
  }
);

clauselensRouter.get('/documents', async (req, res) => {
  const ownerUserId = req.authUser!.id;
  const docs = await getClauseLensDocumentsCollection()
    .find({ ownerUserId, workspaceScope: 'CLAUSELENS' })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();

  res.json({
    documents: docs.map((d) => ({
      id: d._id,
      ownerUserId: d.ownerUserId,
      title: d.title,
      documentType: d.documentType,
      originalFileName: d.originalFileName,
      pageCount: d.pageCount,
      extractionStatus: d.extractionStatus,
      hasAnalysis: Boolean(d.analysis),
      createdAt: d.createdAt,
    })),
  });
});

clauselensRouter.get('/documents/:id', async (req, res) => {
  const doc = await loadOwnedClauseLensDoc(String(req.params.id), req.authUser!.id);
  res.json({
    document: {
      id: doc._id,
      ownerUserId: doc.ownerUserId,
      title: doc.title,
      documentType: doc.documentType,
      originalFileName: doc.originalFileName,
      pageCount: doc.pageCount,
      extractionStatus: doc.extractionStatus,
      pages: doc.pages,
      analysis: doc.analysis,
      qaHistory: doc.qaHistory ?? [],
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    },
  });
});

clauselensRouter.get('/documents/:id/document', async (req, res) => {
  const doc = await loadOwnedClauseLensDoc(String(req.params.id), req.authUser!.id);
  if (!doc.storageKey) {
    throw new AppError(404, 'PDF_NOT_FOUND', 'No PDF file was uploaded for this document.');
  }

  const buffer = await readProtectedPdf(doc.storageKey);
  const safeName = (doc.originalFileName || 'document.pdf').replace(/["\r\n]/g, '_');

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.send(buffer);
});

clauselensRouter.post(
  '/documents/:id/analyze',
  validateBody(AnalyzeClauseLensSchema),
  async (req, res) => {
    const ownerUserId = req.authUser!.id;
    const doc = await loadOwnedClauseLensDoc(String(req.params.id), ownerUserId);
    const nonEmptyPages = assertExtractablePages(doc);
    const { language } = req.body as { language: 'en' | 'ml' };

    const aiProvider = req.app.locals.aiProvider as AiProvider;
    const aiStartedAt = Date.now();
    let analysis;
    try {
      analysis = await aiProvider.analyzeClauseLensDocument(nonEmptyPages, language);
      metrics.recordAiRequest('clauselens', 'doc_analysis', analysis.analysisOrigin, 'success');
      logger.info(
        {
          eventType: 'ai.clauselens.analyzed',
          requestId: req.requestId,
          correlationId: doc._id,
          language,
          provider: analysis.provider,
          model: analysis.model,
          analysisOrigin: analysis.analysisOrigin,
          durationMs: Date.now() - aiStartedAt,
          status: 'success',
        },
        'ClauseLens document AI analysis completed'
      );
    } catch (err) {
      metrics.recordAiRequest('clauselens', 'doc_analysis', 'ERROR', 'failure');
      logger.error(
        {
          eventType: 'ai.clauselens.failed',
          requestId: req.requestId,
          correlationId: doc._id,
          language,
          durationMs: Date.now() - aiStartedAt,
          status: 'failure',
          errorCode: err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'AI_FAILED',
          err: err instanceof Error ? err.message : String(err),
        },
        'ClauseLens document AI analysis failed'
      );
      throw err;
    }
    const nowIso = new Date().toISOString();

    await getClauseLensDocumentsCollection().updateOne(
      { _id: doc._id, ownerUserId },
      { $set: { analysis, updatedAt: nowIso } }
    );

    const analysisRecordId = crypto.randomUUID();
    await getClauseAnalysesCollection().insertOne({
      _id: analysisRecordId,
      workspaceScope: 'CLAUSELENS',
      organizationId: null,
      ownerUserId,
      contractId: null,
      documentId: doc._id,
      provider: analysis.provider,
      model: analysis.model,
      analysisOrigin: analysis.analysisOrigin,
      isLiveAi: analysis.isLiveAi,
      analysis,
      createdAt: nowIso,
    });

    await recordAuditEvent({
      organizationId: null,
      actorUserId: ownerUserId,
      actorRole: req.authUser!.defaultRole,
      workspaceScope: 'CLAUSELENS',
      entityType: 'clauselens_analysis',
      entityId: analysisRecordId,
      action: 'CLAUSELENS_DOCUMENT_ANALYZED',
      metadata: {
        documentId: doc._id,
        language,
        provider: analysis.provider,
        model: analysis.model,
        analysisOrigin: analysis.analysisOrigin,
        clausesCount: analysis.clauses.length,
      },
      requestId: req.requestId,
    });

    res.status(201).json({
      documentId: doc._id,
      analysis,
    });
  }
);

clauselensRouter.get('/documents/:id/analysis', async (req, res) => {
  const doc = await loadOwnedClauseLensDoc(String(req.params.id), req.authUser!.id);
  if (!doc.analysis) {
    throw new AppError(
      404,
      'ANALYSIS_NOT_FOUND',
      'No ClauseLens analysis exists for this document yet.'
    );
  }
  res.json({
    documentId: doc._id,
    analysis: doc.analysis,
  });
});

clauselensRouter.post(
  '/documents/:id/ask',
  validateBody(AskClauseLensSchema),
  async (req, res) => {
    const ownerUserId = req.authUser!.id;
    const doc = await loadOwnedClauseLensDoc(String(req.params.id), ownerUserId);
    const nonEmptyPages = assertExtractablePages(doc);
    const { question, language } = req.body as { question: string; language: 'en' | 'ml' };

    const aiProvider = req.app.locals.aiProvider as AiProvider;
    const aiStartedAt = Date.now();
    let qaResult;
    try {
      qaResult = await aiProvider.answerClauseLensQuestion(nonEmptyPages, question, language);
      metrics.recordAiRequest('clauselens', 'qa', qaResult.analysisOrigin, 'success');
      logger.info(
        {
          eventType: 'ai.clauselens.qa',
          requestId: req.requestId,
          correlationId: doc._id,
          language,
          provider: qaResult.provider,
          model: qaResult.model,
          analysisOrigin: qaResult.analysisOrigin,
          durationMs: Date.now() - aiStartedAt,
          status: 'success',
        },
        'ClauseLens document Q&A completed'
      );
    } catch (err) {
      metrics.recordAiRequest('clauselens', 'qa', 'ERROR', 'failure');
      logger.error(
        {
          eventType: 'ai.clauselens.qa_failed',
          requestId: req.requestId,
          correlationId: doc._id,
          language,
          durationMs: Date.now() - aiStartedAt,
          status: 'failure',
          errorCode: err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'AI_FAILED',
          err: err instanceof Error ? err.message : String(err),
        },
        'ClauseLens document Q&A failed'
      );
      throw err;
    }
    const nowIso = new Date().toISOString();

    await getClauseLensDocumentsCollection().updateOne(
      { _id: doc._id, ownerUserId },
      {
        $push: { qaHistory: qaResult },
        $set: { updatedAt: nowIso },
      }
    );

    await recordAuditEvent({
      organizationId: null,
      actorUserId: ownerUserId,
      actorRole: req.authUser!.defaultRole,
      workspaceScope: 'CLAUSELENS',
      entityType: 'clauselens_qa',
      entityId: doc._id,
      action: 'CLAUSELENS_QUESTION_ASKED',
      metadata: {
        language,
        provider: qaResult.provider,
        analysisOrigin: qaResult.analysisOrigin,
        citationsCount: qaResult.citations.length,
      },
      requestId: req.requestId,
    });

    res.status(201).json({
      documentId: doc._id,
      qa: qaResult,
    });
  }
);
