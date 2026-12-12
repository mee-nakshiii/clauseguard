import crypto from 'node:crypto';
import { Router } from 'express';
import {
  type ClauseLensDocumentSummary,
  CreateClauseLensDocumentSchema,
} from '@clauseguard/domain';
import { getClauseLensDocumentsCollection } from '../db/mongo/client.js';
import { AppError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { pdfUpload } from '../middleware/upload.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';
import { extractPdfPages, saveProtectedPdf } from '../services/pdfStorage.js';

export const clauselensRouter = Router();
clauselensRouter.use(requireAuth);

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

    if (req.file) {
      storageKey = await saveProtectedPdf('clauselens', req.file.buffer);
      originalFileName = req.file.originalname;
      const extracted = await extractPdfPages(req.file.buffer);
      pageCount = extracted.pageCount;
      pages = extracted.pages;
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
      analysis: null,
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
      metadata: { documentType: body.documentType, pageCount },
      requestId: req.requestId,
    });

    const summary: ClauseLensDocumentSummary = {
      id: docId,
      ownerUserId,
      title: body.title,
      documentType: body.documentType,
      originalFileName,
      pageCount,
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
      createdAt: d.createdAt,
    })),
  });
});

clauselensRouter.get('/documents/:id', async (req, res) => {
  const ownerUserId = req.authUser!.id;
  const doc = await getClauseLensDocumentsCollection().findOne({
    _id: req.params.id,
    workspaceScope: 'CLAUSELENS',
  });

  if (!doc) {
    throw new AppError(404, 'CLAUSELENS_DOC_NOT_FOUND', 'Personal document not found.');
  }

  // Strict personal ownership check (even enterprise admins cannot read another user's ClauseLens doc)
  if (doc.ownerUserId !== ownerUserId) {
    throw new AppError(
      403,
      'DOCUMENT_OWNERSHIP_FORBIDDEN',
      'You do not have permission to access this personal document.'
    );
  }

  res.json({
    document: {
      id: doc._id,
      ownerUserId: doc.ownerUserId,
      title: doc.title,
      documentType: doc.documentType,
      originalFileName: doc.originalFileName,
      pageCount: doc.pageCount,
      pages: doc.pages,
      createdAt: doc.createdAt,
    },
  });
});
