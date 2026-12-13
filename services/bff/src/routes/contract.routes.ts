import crypto from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import type { AiProvider } from '@clauseguard/ai-core';
import {
  type ApprovalRequest,
  type ChecklistItem,
  type Contract,
  CreateApprovalRequestSchema,
  CreateChecklistItemSchema,
  CreateContractSchema,
  CreateReviewCommentSchema,
  EnterpriseAnalysisRequestSchema,
  UpdateContractSchema,
  calculateAnnualizedValue,
  computeContractDeadlines,
} from '@clauseguard/domain';
import {
  getClauseAnalysesCollection,
  getExtractedDocumentsCollection,
  getReviewDataCollection,
} from '../db/mongo/client.js';
import { pool } from '../db/postgres/pool.js';
import { publishEvent } from '../db/rabbitmq/client.js';
import { invalidateOrganizationCache } from '../db/redis/client.js';
import { AppError } from '../errors.js';
import { logger } from '../logger.js';
import { metrics } from '../metrics.js';
import { requireAuth, requireEnterpriseMember } from '../middleware/auth.js';
import { pdfUpload } from '../middleware/upload.js';
import { validateBody } from '../middleware/validate.js';
import { recordAuditEvent } from '../services/audit.js';
import {
  deleteProtectedPdfQuietly,
  extractPdfPages,
  readProtectedPdf,
  saveProtectedPdf,
} from '../services/pdfStorage.js';

export const contractRouter = Router();
contractRouter.use(requireAuth, requireEnterpriseMember);

const UuidParamSchema = z.object({ id: z.string().uuid() });

function mapContract(row: Record<string, unknown>): Contract {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    vendorId: String(row.vendor_id),
    vendorName: row.vendor_name ? String(row.vendor_name) : undefined,
    title: String(row.title),
    contractNumber: String(row.contract_number),
    department: String(row.department),
    status: row.status as Contract['status'],
    contractValue: Number(row.contract_value),
    currency: String(row.currency),
    billingCycle: row.billing_cycle as Contract['billingCycle'],
    annualizedValue: Number(row.annualized_value),
    startDate: String(row.start_date),
    expiryDate: String(row.expiry_date),
    renewalDate: String(row.expiry_date),
    autoRenew: Boolean(row.auto_renew),
    noticePeriodDays: Number(row.notice_period_days),
    cancellationNoticeDeadline: String(row.cancellation_notice_deadline),
    hasPdf: Boolean(row.pdf_storage_key),
    pdfOriginalName: row.pdf_original_name ? String(row.pdf_original_name) : null,
    pdfSizeBytes: row.pdf_size_bytes !== null && row.pdf_size_bytes !== undefined
      ? Number(row.pdf_size_bytes)
      : null,
    mongoDocumentId: row.mongo_document_id ? String(row.mongo_document_id) : null,
    createdBy: String(row.created_by),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

async function syncRenewalDeadlines(
  client: pg.Pool | pg.PoolClient,
  organizationId: string,
  contractId: string,
  expiryDate: string,
  noticePeriodDays: number
): Promise<string> {
  const { cancellationNoticeDeadline, milestones } = computeContractDeadlines(
    expiryDate,
    noticePeriodDays
  );

  for (const m of milestones) {
    await client.query(
      `INSERT INTO renewal_deadlines (organization_id, contract_id, deadline_type, due_date, status)
       VALUES ($1, $2, $3, $4, 'UPCOMING')
       ON CONFLICT (contract_id, deadline_type)
       DO UPDATE SET due_date = EXCLUDED.due_date`,
      [organizationId, contractId, m.deadlineType, m.dueDate]
    );
  }

  return cancellationNoticeDeadline;
}

contractRouter.post('/', validateBody(CreateContractSchema), async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;
  const body = req.body as z.infer<typeof CreateContractSchema>;

  const vendorCheck = await pool.query(
    'SELECT id, name FROM vendors WHERE id = $1 AND organization_id = $2',
    [body.vendorId, orgId]
  );
  if (!vendorCheck.rows[0]) {
    throw new AppError(404, 'VENDOR_NOT_FOUND', 'Vendor not found in this organization.');
  }

  const annualizedValue = calculateAnnualizedValue(body.contractValue, body.billingCycle);
  const { cancellationNoticeDeadline } = computeContractDeadlines(
    body.expiryDate,
    body.noticePeriodDays
  );

  const client = await pool.connect();
  let contractRow: Record<string, unknown>;
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO contracts (
        organization_id, vendor_id, title, contract_number, department, status,
        contract_value, currency, billing_cycle, annualized_value,
        start_date, expiry_date, auto_renew, notice_period_days,
        cancellation_notice_deadline, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *`,
      [
        orgId,
        body.vendorId,
        body.title,
        body.contractNumber,
        body.department,
        body.status,
        body.contractValue,
        body.currency,
        body.billingCycle,
        annualizedValue,
        body.startDate,
        body.expiryDate,
        body.autoRenew,
        body.noticePeriodDays,
        cancellationNoticeDeadline,
        userId,
      ]
    );
    contractRow = inserted.rows[0]!;
    await syncRenewalDeadlines(
      client,
      orgId,
      String(contractRow.id),
      body.expiryDate,
      body.noticePeriodDays
    );
    await recordAuditEvent(
      {
        organizationId: orgId,
        actorUserId: userId,
        actorRole: req.enterprise!.role,
        workspaceScope: 'ENTERPRISE',
        entityType: 'contract',
        entityId: String(contractRow.id),
        action: 'CONTRACT_CREATED',
        metadata: {
          contractNumber: body.contractNumber,
          expiryDate: body.expiryDate,
          cancellationNoticeDeadline,
        },
        requestId: req.requestId,
      },
      client
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await invalidateOrganizationCache(orgId);
  publishEvent(
    'contract.created',
    {
      organizationId: orgId,
      contractId: String(contractRow.id),
      cancellationNoticeDeadline,
    },
    req.requestId
  );

  res.status(201).json({
    contract: mapContract({
      ...contractRow,
      vendor_name: vendorCheck.rows[0].name,
    }),
  });
});

contractRouter.get('/', async (req, res) => {
  const orgId = req.enterprise!.organizationId;
  const status =
    typeof req.query.status === 'string' && req.query.status.trim().length > 0
      ? req.query.status.trim()
      : null;
  const department =
    typeof req.query.department === 'string' && req.query.department.trim().length > 0
      ? req.query.department.trim()
      : null;
  const searchPattern =
    typeof req.query.search === 'string' && req.query.search.trim().length > 0
      ? `%${req.query.search.trim()}%`
      : null;

  const result = await pool.query(
    `SELECT c.*, v.name AS vendor_name
     FROM contracts c
     JOIN vendors v ON v.id = c.vendor_id
     WHERE c.organization_id = $1
       AND ($2::text IS NULL OR c.status = $2)
       AND ($3::text IS NULL OR LOWER(c.department) = LOWER($3))
       AND ($4::text IS NULL OR c.title ILIKE $4 OR c.contract_number ILIKE $4 OR v.name ILIKE $4)
     ORDER BY c.cancellation_notice_deadline ASC, c.created_at DESC`,
    [orgId, status, department, searchPattern]
  );

  res.json({ contracts: result.rows.map(mapContract) });
});

contractRouter.get('/:id', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const result = await pool.query(
    `SELECT c.*, v.name AS vendor_name
     FROM contracts c
     JOIN vendors v ON v.id = c.vendor_id
     WHERE c.id = $1 AND c.organization_id = $2`,
    [id, orgId]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }
  res.json({ contract: mapContract(result.rows[0]) });
});

contractRouter.patch('/:id', validateBody(UpdateContractSchema), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const body = req.body as z.infer<typeof UpdateContractSchema>;

  const existing = await pool.query(
    `SELECT c.*, v.name AS vendor_name
     FROM contracts c
     JOIN vendors v ON v.id = c.vendor_id
     WHERE c.id = $1 AND c.organization_id = $2`,
    [id, orgId]
  );
  if (!existing.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const cur = existing.rows[0] as Record<string, unknown>;
  const nextStartDate = body.startDate ?? String(cur.start_date);
  const nextExpiryDate = body.expiryDate ?? String(cur.expiry_date);
  if (nextExpiryDate < nextStartDate) {
    throw new AppError(400, 'INVALID_DATES', 'expiryDate must be on or after startDate.');
  }

  const nextValue = body.contractValue ?? Number(cur.contract_value);
  const nextBilling = body.billingCycle ?? (cur.billing_cycle as Contract['billingCycle']);
  const nextNoticeDays = body.noticePeriodDays ?? Number(cur.notice_period_days);
  const annualizedValue = calculateAnnualizedValue(nextValue, nextBilling);
  const { cancellationNoticeDeadline } = computeContractDeadlines(nextExpiryDate, nextNoticeDays);

  const client = await pool.connect();
  let updatedRow: Record<string, unknown>;
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE contracts
       SET title = $1,
           department = $2,
           status = $3,
           contract_value = $4,
           currency = $5,
           billing_cycle = $6,
           annualized_value = $7,
           start_date = $8,
           expiry_date = $9,
           auto_renew = $10,
           notice_period_days = $11,
           cancellation_notice_deadline = $12,
           updated_at = NOW()
       WHERE id = $13 AND organization_id = $14
       RETURNING *`,
      [
        body.title ?? cur.title,
        body.department ?? cur.department,
        body.status ?? cur.status,
        nextValue,
        body.currency ?? cur.currency,
        nextBilling,
        annualizedValue,
        nextStartDate,
        nextExpiryDate,
        body.autoRenew ?? cur.auto_renew,
        nextNoticeDays,
        cancellationNoticeDeadline,
        id,
        orgId,
      ]
    );
    updatedRow = updated.rows[0]!;
    await syncRenewalDeadlines(client, orgId, id, nextExpiryDate, nextNoticeDays);
    await recordAuditEvent(
      {
        organizationId: orgId,
        actorUserId: req.authUser!.id,
        actorRole: req.enterprise!.role,
        workspaceScope: 'ENTERPRISE',
        entityType: 'contract',
        entityId: id,
        action: 'CONTRACT_UPDATED',
        metadata: { updatedFields: Object.keys(body), cancellationNoticeDeadline },
        requestId: req.requestId,
      },
      client
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await invalidateOrganizationCache(orgId);
  res.json({
    contract: mapContract({
      ...updatedRow,
      vendor_name: cur.vendor_name,
    }),
  });
});

contractRouter.post('/:id/document', pdfUpload.single('file'), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;

  if (!req.file) {
    throw new AppError(400, 'FILE_REQUIRED', 'A PDF file field named "file" is required.');
  }

  const existing = await pool.query(
    `SELECT c.*, v.name AS vendor_name
     FROM contracts c
     JOIN vendors v ON v.id = c.vendor_id
     WHERE c.id = $1 AND c.organization_id = $2`,
    [id, orgId]
  );
  if (!existing.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const storageKey = await saveProtectedPdf('enterprise', req.file.buffer);
  const extracted = await extractPdfPages(req.file.buffer);
  const mongoDocId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  try {
    await getExtractedDocumentsCollection().insertOne({
      _id: mongoDocId,
      workspaceScope: 'ENTERPRISE',
      organizationId: orgId,
      ownerUserId: userId,
      contractId: id,
      originalFileName: req.file.originalname,
      pageCount: extracted.pageCount,
      pages: extracted.pages,
      extractionStatus: extracted.extractionStatus,
      extractionError: extracted.extractionError,
      extractedAt: nowIso,
      createdAt: nowIso,
    });
  } catch (err) {
    await deleteProtectedPdfQuietly(storageKey);
    throw err;
  }

  let updatedRow: Record<string, unknown>;
  try {
    const updated = await pool.query(
      `UPDATE contracts
       SET pdf_storage_key = $1,
           pdf_original_name = $2,
           pdf_size_bytes = $3,
           pdf_mime_type = $4,
           mongo_document_id = $5,
           updated_at = NOW()
       WHERE id = $6 AND organization_id = $7
       RETURNING *`,
      [
        storageKey,
        req.file.originalname,
        req.file.size,
        'application/pdf',
        mongoDocId,
        id,
        orgId,
      ]
    );
    updatedRow = updated.rows[0]!;
  } catch (err) {
    await deleteProtectedPdfQuietly(storageKey);
    await getExtractedDocumentsCollection().deleteOne({ _id: mongoDocId }).catch(() => undefined);
    throw err;
  }

  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: userId,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'contract_document',
    entityId: mongoDocId,
    action: 'CONTRACT_PDF_UPLOADED',
    metadata: {
      contractId: id,
      fileName: req.file.originalname,
      sizeBytes: req.file.size,
      pageCount: extracted.pageCount,
      extractionStatus: extracted.extractionStatus,
    },
    requestId: req.requestId,
  });

  await invalidateOrganizationCache(orgId);
  const nonEmptyPages = extracted.pages.filter((p) => p.text.trim().length > 0);
  metrics.recordPdfUpload(
    'enterprise',
    extracted.extractionStatus === 'EXTRACTED' && nonEmptyPages.length > 0
      ? 'extracted'
      : 'scanned_or_failed'
  );
  publishEvent(
    'contract.document.uploaded',
    {
      organizationId: orgId,
      contractId: id,
      documentId: mongoDocId,
      pageCount: extracted.pageCount,
    },
    req.requestId
  );

  res.status(201).json({
    contract: mapContract({
      ...updatedRow,
      vendor_name: existing.rows[0].vendor_name,
    }),
    extraction: {
      documentId: mongoDocId,
      pageCount: extracted.pageCount,
      extractionStatus: extracted.extractionStatus,
    },
  });
});

contractRouter.get('/:id/document', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const result = await pool.query<{
    pdf_storage_key: string | null;
    pdf_original_name: string | null;
  }>(
    'SELECT pdf_storage_key, pdf_original_name FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );

  const row = result.rows[0];
  if (!row) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }
  if (!row.pdf_storage_key) {
    throw new AppError(404, 'PDF_NOT_FOUND', 'No PDF has been uploaded for this contract.');
  }

  const buffer = await readProtectedPdf(row.pdf_storage_key);
  const safeName = (row.pdf_original_name || 'contract.pdf').replace(/["\r\n]/g, '_');

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.send(buffer);
});

contractRouter.get('/:id/document/pages', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const doc = await getExtractedDocumentsCollection().findOne({
    organizationId: orgId,
    contractId: id,
    workspaceScope: 'ENTERPRISE',
  });
  if (!doc) {
    throw new AppError(
      404,
      'EXTRACTED_DOCUMENT_NOT_FOUND',
      'No extracted document found for this contract.'
    );
  }

  res.json({
    documentId: doc._id,
    contractId: id,
    originalFileName: doc.originalFileName,
    pageCount: doc.pageCount,
    extractionStatus: doc.extractionStatus,
    pages: doc.pages,
    extractedAt: doc.extractedAt,
  });
});

contractRouter.post(
  '/:id/analyze',
  validateBody(EnterpriseAnalysisRequestSchema),
  async (req, res) => {
    const { id } = UuidParamSchema.parse(req.params);
    const orgId = req.enterprise!.organizationId;
    const userId = req.authUser!.id;
    const body = req.body as z.infer<typeof EnterpriseAnalysisRequestSchema>;

    const doc = await getExtractedDocumentsCollection().findOne(
      {
        organizationId: orgId,
        contractId: id,
        workspaceScope: 'ENTERPRISE',
      },
      { sort: { createdAt: -1 } }
    );
    if (!doc) {
      throw new AppError(
        404,
        'EXTRACTED_DOCUMENT_NOT_FOUND',
        'Upload a contract PDF before running AI document intelligence.'
      );
    }

    const nonEmptyPages = doc.pages.filter((p) => p.text.trim().length > 0);
    if (doc.extractionStatus !== 'EXTRACTED' || nonEmptyPages.length === 0) {
      throw new AppError(
        422,
        'UNSUPPORTED_SCANNED_PDF',
        'No extractable text was found in this PDF (it may be a scanned or image-only document). OCR is deferred for this MVP; AI analysis was not executed.'
      );
    }

    const aiProvider = req.app.locals.aiProvider as AiProvider;
    const aiStartedAt = Date.now();
    let analysis;
    try {
      analysis = await aiProvider.analyzeEnterpriseContract(nonEmptyPages);
      metrics.recordAiRequest(
        'enterprise',
        'contract_analysis',
        analysis.analysisOrigin,
        'success'
      );
      logger.info(
        {
          eventType: 'ai.enterprise.analyzed',
          requestId: req.requestId,
          correlationId: id,
          provider: analysis.provider,
          model: analysis.model,
          analysisOrigin: analysis.analysisOrigin,
          durationMs: Date.now() - aiStartedAt,
          status: 'success',
        },
        'Enterprise contract AI analysis completed'
      );
    } catch (err) {
      metrics.recordAiRequest('enterprise', 'contract_analysis', 'ERROR', 'failure');
      logger.error(
        {
          eventType: 'ai.enterprise.failed',
          requestId: req.requestId,
          correlationId: id,
          durationMs: Date.now() - aiStartedAt,
          status: 'failure',
          errorCode: err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'AI_FAILED',
          err: err instanceof Error ? err.message : String(err),
        },
        'Enterprise contract AI analysis failed'
      );
      throw err;
    }
    const analysisId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await getClauseAnalysesCollection().insertOne({
      _id: analysisId,
      workspaceScope: 'ENTERPRISE',
      organizationId: orgId,
      ownerUserId: userId,
      contractId: id,
      documentId: doc._id,
      provider: analysis.provider,
      model: analysis.model,
      analysisOrigin: analysis.analysisOrigin,
      isLiveAi: analysis.isLiveAi,
      analysis,
      createdAt: nowIso,
    });

    if (body.createSuggestedChecklists && analysis.suggestedChecklistItems.length > 0) {
      for (const item of analysis.suggestedChecklistItems.slice(0, 10)) {
        await pool.query(
          `INSERT INTO clause_review_checklists (organization_id, contract_id, clause_category, title, assigned_role, notes)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            orgId,
            id,
            item.clauseCategory,
            item.title,
            item.assignedRole,
            `AI-suggested (${analysis.analysisOrigin}) — human review required: ${item.reason}`,
          ]
        );
      }
    }

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: userId,
      actorRole: req.enterprise!.role,
      workspaceScope: 'ENTERPRISE',
      entityType: 'clause_analysis',
      entityId: analysisId,
      action: 'CONTRACT_AI_ANALYZED',
      metadata: {
        contractId: id,
        provider: analysis.provider,
        model: analysis.model,
        analysisOrigin: analysis.analysisOrigin,
        findingsCount: analysis.findings.length,
        createdSuggestedChecklists: body.createSuggestedChecklists,
      },
      requestId: req.requestId,
    });

    res.status(201).json({
      analysisId,
      contractId: id,
      analysis,
    });
  }
);

contractRouter.get('/:id/analysis', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const record = await getClauseAnalysesCollection().findOne(
    {
      organizationId: orgId,
      contractId: id,
      workspaceScope: 'ENTERPRISE',
    },
    { sort: { createdAt: -1 } }
  );

  if (!record) {
    throw new AppError(404, 'ANALYSIS_NOT_FOUND', 'No AI analysis found for this contract.');
  }

  res.json({
    analysisId: record._id,
    contractId: id,
    createdAt: record.createdAt,
    analysis: record.analysis,
  });
});

contractRouter.get('/:id/comments', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const contractExists = await pool.query(
    'SELECT id FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!contractExists.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const comments = await getReviewDataCollection()
    .find({ organizationId: orgId, contractId: id, workspaceScope: 'ENTERPRISE' })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();

  res.json({
    comments: comments.map((c) => ({
      id: c._id,
      contractId: c.contractId,
      authorUserId: c.authorUserId,
      authorRole: c.authorRole,
      pageNumber: c.pageNumber,
      clauseRef: c.clauseRef,
      comment: c.comment,
      createdAt: c.createdAt,
    })),
  });
});

contractRouter.post('/:id/comments', validateBody(CreateReviewCommentSchema), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;
  const body = req.body as z.infer<typeof CreateReviewCommentSchema>;

  const contractExists = await pool.query(
    'SELECT id FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!contractExists.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const commentId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await getReviewDataCollection().insertOne({
    _id: commentId,
    workspaceScope: 'ENTERPRISE',
    organizationId: orgId,
    contractId: id,
    documentId: null,
    authorUserId: userId,
    authorRole: req.enterprise!.role,
    pageNumber: body.pageNumber ?? null,
    clauseRef: body.clauseRef ?? null,
    comment: body.comment,
    createdAt: nowIso,
  });

  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: userId,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'review_comment',
    entityId: commentId,
    action: 'CONTRACT_REVIEW_COMMENT_ADDED',
    metadata: { contractId: id, pageNumber: body.pageNumber ?? null },
    requestId: req.requestId,
  });

  res.status(201).json({
    comment: {
      id: commentId,
      contractId: id,
      authorUserId: userId,
      authorRole: req.enterprise!.role,
      pageNumber: body.pageNumber ?? null,
      clauseRef: body.clauseRef ?? null,
      comment: body.comment,
      createdAt: nowIso,
    },
  });
});

contractRouter.get('/:id/checklists', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const contractExists = await pool.query(
    'SELECT id FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!contractExists.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const result = await pool.query(
    'SELECT * FROM clause_review_checklists WHERE contract_id = $1 AND organization_id = $2 ORDER BY created_at ASC',
    [id, orgId]
  );

  const checklists: ChecklistItem[] = result.rows.map((r) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    contractId: String(r.contract_id),
    clauseCategory: String(r.clause_category),
    title: String(r.title),
    status: r.status as ChecklistItem['status'],
    notes: r.notes ? String(r.notes) : null,
    assignedRole: r.assigned_role as ChecklistItem['assignedRole'],
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  }));

  res.json({ checklists });
});

contractRouter.post('/:id/checklists', validateBody(CreateChecklistItemSchema), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const body = req.body as z.infer<typeof CreateChecklistItemSchema>;

  const contractExists = await pool.query(
    'SELECT id FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  if (!contractExists.rows[0]) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const inserted = await pool.query(
    `INSERT INTO clause_review_checklists (organization_id, contract_id, clause_category, title, assigned_role, notes)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [orgId, id, body.clauseCategory, body.title, body.assignedRole, body.notes ?? null]
  );
  const r = inserted.rows[0]!;

  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: req.authUser!.id,
    actorRole: req.enterprise!.role,
    workspaceScope: 'ENTERPRISE',
    entityType: 'checklist_item',
    entityId: String(r.id),
    action: 'CHECKLIST_ITEM_CREATED',
    metadata: { contractId: id, assignedRole: body.assignedRole },
    requestId: req.requestId,
  });

  res.status(201).json({
    checklist: {
      id: String(r.id),
      organizationId: String(r.organization_id),
      contractId: String(r.contract_id),
      clauseCategory: String(r.clause_category),
      title: String(r.title),
      status: r.status,
      notes: r.notes ? String(r.notes) : null,
      assignedRole: r.assigned_role,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date(String(r.created_at)).toISOString(),
      updatedAt: new Date(String(r.updated_at)).toISOString(),
    },
  });
});

contractRouter.get('/:id/approvals', async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;

  const result = await pool.query(
    `SELECT a.*, c.title AS contract_title
     FROM approval_requests a
     JOIN contracts c ON c.id = a.contract_id
     WHERE a.contract_id = $1 AND a.organization_id = $2
     ORDER BY a.created_at DESC`,
    [id, orgId]
  );

  const approvals: ApprovalRequest[] = result.rows.map((r) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    contractId: String(r.contract_id),
    contractTitle: String(r.contract_title),
    department: String(r.department),
    requiredRole: r.required_role as ApprovalRequest['requiredRole'],
    status: r.status as ApprovalRequest['status'],
    requestedBy: String(r.requested_by),
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
    decidedAt: r.decided_at ? new Date(String(r.decided_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  }));

  res.json({ approvals });
});

contractRouter.post('/:id/approvals', validateBody(CreateApprovalRequestSchema), async (req, res) => {
  const { id } = UuidParamSchema.parse(req.params);
  const orgId = req.enterprise!.organizationId;
  const userId = req.authUser!.id;
  const body = req.body as z.infer<typeof CreateApprovalRequestSchema>;

  const contractRes = await pool.query<{ id: string; title: string; status: string }>(
    'SELECT id, title, status FROM contracts WHERE id = $1 AND organization_id = $2',
    [id, orgId]
  );
  const contractRow = contractRes.rows[0];
  if (!contractRow) {
    throw new AppError(404, 'CONTRACT_NOT_FOUND', 'Contract not found in this organization.');
  }

  const client = await pool.connect();
  let row: Record<string, unknown>;
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO approval_requests (organization_id, contract_id, department, required_role, status, requested_by)
       VALUES ($1, $2, $3, $4, 'PENDING', $5)
       RETURNING *`,
      [orgId, id, body.department, body.requiredRole, userId]
    );
    row = inserted.rows[0]!;

    if (contractRow.status === 'DRAFT') {
      await client.query(
        `UPDATE contracts SET status = 'IN_REVIEW', updated_at = NOW() WHERE id = $1`,
        [id]
      );
    }

    // Notify organization members holding the required reviewer role
    const reviewers = await client.query<{ user_id: string }>(
      `SELECT user_id FROM organization_memberships WHERE organization_id = $1 AND role = $2`,
      [orgId, body.requiredRole]
    );
    for (const rev of reviewers.rows) {
      await client.query(
        `INSERT INTO notifications (organization_id, user_id, contract_id, type, title, message)
         VALUES ($1, $2, $3, 'APPROVAL_REQUESTED', $4, $5)`,
        [
          orgId,
          rev.user_id,
          id,
          `Approval requested: ${contractRow.title}`,
          `${body.department} requested ${body.requiredRole} review for "${contractRow.title}".`,
        ]
      );
    }

    await recordAuditEvent(
      {
        organizationId: orgId,
        actorUserId: userId,
        actorRole: req.enterprise!.role,
        workspaceScope: 'ENTERPRISE',
        entityType: 'approval_request',
        entityId: String(row.id),
        action: 'APPROVAL_REQUESTED',
        metadata: { contractId: id, requiredRole: body.requiredRole, department: body.department },
        requestId: req.requestId,
      },
      client
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await invalidateOrganizationCache(orgId);
  publishEvent(
    'contract.approval.requested',
    {
      organizationId: orgId,
      contractId: id,
      approvalId: String(row.id),
      requiredRole: body.requiredRole,
    },
    req.requestId
  );

  res.status(201).json({
    approval: {
      id: String(row.id),
      organizationId: String(row.organization_id),
      contractId: String(row.contract_id),
      contractTitle: contractRow.title,
      department: String(row.department),
      requiredRole: row.required_role,
      status: row.status,
      requestedBy: String(row.requested_by),
      decidedBy: null,
      decisionNotes: null,
      decidedAt: null,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    },
  });
});
