import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type { AiProvider } from '@clauseguard/ai-core';
import { addDaysUtc, formatIsoDateUtc } from '@clauseguard/domain';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import {
  closeMongo,
  connectMongo,
  getClauseAnalysesCollection,
  getClauseLensDocumentsCollection,
  getExtractedDocumentsCollection,
} from '../src/db/mongo/client.js';
import { runMigrations } from '../src/db/postgres/migrate.js';
import { pool } from '../src/db/postgres/pool.js';
import { closeRabbitMq, connectRabbitMq } from '../src/db/rabbitmq/client.js';
import { closeRedis, connectRedis, invalidateOrganizationCache } from '../src/db/redis/client.js';
import { DEMO_DEV_PASSWORD, seedDevelopmentDatabase } from '../src/db/seed.js';
import { extractPdfPages } from '../src/services/pdfStorage.js';
import { startCdcWorker, type CdcEventPayload } from '../../cdc-worker/src/index.js';
import { startEventWorker } from '../../event-worker/src/index.js';

function buildBlankPdfBuffer(): Buffer {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

let server: http.Server;
let baseUrl = '';
let seedOrgId = '';
let aiProvider: AiProvider;

const createdContractIds: string[] = [];
const createdClauseLensIds: string[] = [];

test.before(async () => {
  await runMigrations(pool);
  const seed = await seedDevelopmentDatabase();
  seedOrgId = seed.organizationId;

  await connectMongo();
  await connectRedis();
  await connectRabbitMq();

  const app = createApp();
  aiProvider = app.locals.aiProvider as AiProvider;

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  try {
    if (createdContractIds.length > 0) {
      const pdfRows = await pool.query<{ pdf_storage_key: string | null }>(
        'SELECT pdf_storage_key FROM contracts WHERE id = ANY($1::uuid[])',
        [createdContractIds]
      );
      for (const r of pdfRows.rows) {
        if (r.pdf_storage_key) {
          await fs.rm(path.resolve(config.PDF_STORAGE_DIR, r.pdf_storage_key), { force: true });
        }
      }
      await pool.query('DELETE FROM contracts WHERE id = ANY($1::uuid[])', [createdContractIds]);
      await getExtractedDocumentsCollection().deleteMany({ contractId: { $in: createdContractIds } });
      await getClauseAnalysesCollection().deleteMany({ contractId: { $in: createdContractIds } });
    }
    if (createdClauseLensIds.length > 0) {
      const clRows = await getClauseLensDocumentsCollection()
        .find({ _id: { $in: createdClauseLensIds } })
        .toArray();
      for (const r of clRows) {
        if (r.storageKey) {
          await fs.rm(path.resolve(config.PDF_STORAGE_DIR, r.storageKey), { force: true });
        }
      }
      await getClauseLensDocumentsCollection().deleteMany({ _id: { $in: createdClauseLensIds } });
      await getClauseAnalysesCollection().deleteMany({ documentId: { $in: createdClauseLensIds } });
    }
    if (seedOrgId) {
      await invalidateOrganizationCache(seedOrgId);
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await Promise.allSettled([pool.end(), closeMongo(), closeRedis(), closeRabbitMq()]);
  }
});

async function apiJson(
  reqPath: string,
  options: RequestInit & { token?: string; orgId?: string } = {}
) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.orgId) headers.set('x-organization-id', options.orgId);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${baseUrl}${reqPath}`, { ...options, headers });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return { status: res.status, headers: res.headers, data };
}

async function loginAs(email: string): Promise<{ token: string; userId: string }> {
  const res = await apiJson('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: DEMO_DEV_PASSWORD }),
  });
  assert.equal(res.status, 200);
  const user = res.data.user as { id: string };
  return { token: String(res.data.token), userId: user.id };
}

test('all three fictional demo PDFs extract page-by-page cleanly', async () => {
  const files = [
    '01-northwind-software-vendor-agreement.pdf',
    '02-contoso-cloud-services-agreement.pdf',
    '03-kaveri-demo-bank-loan-agreement.pdf',
  ];

  for (const file of files) {
    const filePath = path.join(config.REPO_ROOT, 'demo', 'pdfs', file);
    const buf = await fs.readFile(filePath);
    const extracted = await extractPdfPages(buf);
    assert.equal(extracted.extractionStatus, 'EXTRACTED', `${file} should extract cleanly`);
    assert.equal(extracted.pageCount, 2, `${file} should have 2 pages`);
    assert.ok(extracted.pages[0]!.text.length > 40);
    assert.ok(extracted.pages[1]!.text.length > 40);
  }
});

test('enterprise AI analysis, ClauseLens English/Malayalam + Q&A, scanned PDF rejection, CDC & reminders work end-to-end', async () => {
  const admin = await loginAs('admin@acme-demo.local');
  const consumer = await loginAs('consumer@clauseguard-demo.local');

  // Verify live Gemini model availability if key is configured
  if (aiProvider.isConfigured()) {
    const modelCheck = await aiProvider.verifyModelAvailability();
    assert.equal(modelCheck.ok, true, `Gemini model check failed: ${modelCheck.detail}`);
  }

  // Start genuine MongoDB Change Streams CDC worker and RabbitMQ event worker
  const cdcEvents: Array<{ event: CdcEventPayload; routingKey: string }> = [];
  const processedEvents: Array<{ eventId: string; routingKey: string }> = [];

  const cdcHandle = await startCdcWorker({
    silent: true,
    onPublished: (event, routingKey) => {
      cdcEvents.push({ event, routingKey });
    },
  });

  const workerHandle = await startEventWorker({
    silent: true,
    onEventProcessed: (eventId, routingKey) => {
      processedEvents.push({ eventId, routingKey });
    },
  });

  try {
    // 1. Enterprise contract upload (Demo PDF 01) & grounded AI analysis
    const vendorsRes = await apiJson('/api/v1/vendors', { token: admin.token, orgId: seedOrgId });
    const vendorId = (vendorsRes.data.vendors as Array<{ id: string }>)[0]!.id;

    const contractRes = await apiJson('/api/v1/contracts', {
      method: 'POST',
      token: admin.token,
      orgId: seedOrgId,
      body: JSON.stringify({
        vendorId,
        title: 'Northwind AI Verification Contract',
        contractNumber: `CG-AI-${Date.now()}`,
        department: 'Engineering',
        status: 'DRAFT',
        contractValue: 48000,
        currency: 'USD',
        billingCycle: 'ANNUAL',
        startDate: '2026-01-15',
        expiryDate: '2027-01-14',
        autoRenew: true,
        noticePeriodDays: 45,
      }),
    });
    assert.equal(contractRes.status, 201);
    const contractId = (contractRes.data.contract as { id: string }).id;
    createdContractIds.push(contractId);

    const northwindPdf = await fs.readFile(
      path.join(config.REPO_ROOT, 'demo', 'pdfs', '01-northwind-software-vendor-agreement.pdf')
    );
    const entForm = new FormData();
    entForm.append(
      'file',
      new Blob([new Uint8Array(northwindPdf)], { type: 'application/pdf' }),
      '01-northwind.pdf'
    );
    const entUpload = await apiJson(`/api/v1/contracts/${contractId}/document`, {
      method: 'POST',
      token: admin.token,
      orgId: seedOrgId,
      body: entForm,
    });
    assert.equal(entUpload.status, 201);

    const entAnalyze = await apiJson(`/api/v1/contracts/${contractId}/analyze`, {
      method: 'POST',
      token: admin.token,
      orgId: seedOrgId,
      body: JSON.stringify({ createSuggestedChecklists: true }),
    });
    assert.equal(entAnalyze.status, 201);
    const entAnalysis = entAnalyze.data.analysis as {
      isLiveAi: boolean;
      analysisOrigin: string;
      suggestedMetadata: { requiresHumanConfirmation: boolean };
      findings: Array<{ pageNumber: number; excerpt: string; citationVerified: boolean }>;
      suggestedChecklistItems: unknown[];
    };
    assert.equal(entAnalysis.isLiveAi, aiProvider.isConfigured());
    assert.equal(
      entAnalysis.analysisOrigin,
      aiProvider.isConfigured() ? 'LIVE_AI' : 'FALLBACK_DETERMINISTIC'
    );
    assert.equal(entAnalysis.suggestedMetadata.requiresHumanConfirmation, true);
    assert.ok(entAnalysis.findings.length >= 1);

    // Ensure contract status was NOT auto-approved by AI
    const afterAnalyze = await apiJson(`/api/v1/contracts/${contractId}`, {
      token: admin.token,
      orgId: seedOrgId,
    });
    assert.equal((afterAnalyze.data.contract as { status: string }).status, 'DRAFT');

    // 2. ClauseLens upload (Demo PDF 03 Bank Loan), English + Malayalam analysis, Q&A & ownership check
    const loanPdf = await fs.readFile(
      path.join(config.REPO_ROOT, 'demo', 'pdfs', '03-kaveri-demo-bank-loan-agreement.pdf')
    );
    const lensForm = new FormData();
    lensForm.append('title', 'Kaveri Demo Loan Review');
    lensForm.append('documentType', 'LOAN_AGREEMENT');
    lensForm.append(
      'file',
      new Blob([new Uint8Array(loanPdf)], { type: 'application/pdf' }),
      '03-kaveri-loan.pdf'
    );

    const lensUpload = await apiJson('/api/v1/clauselens/documents', {
      method: 'POST',
      token: consumer.token,
      body: lensForm,
    });
    assert.equal(lensUpload.status, 201);
    const lensDocId = (lensUpload.data.document as { id: string }).id;
    createdClauseLensIds.push(lensDocId);

    // Cross-user rejection on ClauseLens analysis & Q&A
    const adminBlockedAnalyze = await apiJson(`/api/v1/clauselens/documents/${lensDocId}/analyze`, {
      method: 'POST',
      token: admin.token,
      body: JSON.stringify({ language: 'en' }),
    });
    assert.equal(adminBlockedAnalyze.status, 403);

    const lensEn = await apiJson(`/api/v1/clauselens/documents/${lensDocId}/analyze`, {
      method: 'POST',
      token: consumer.token,
      body: JSON.stringify({ language: 'en' }),
    });
    assert.equal(lensEn.status, 201);
    const enAnalysis = lensEn.data.analysis as {
      isLiveAi: boolean;
      mustKnowSummary: string;
      beforeYouSignChecklist: string[];
      clauses: Array<{
        clauseTitle: string;
        originalText: string;
        pageNumber: number;
        relatableExample: string;
        whatIfScenario: string;
        questionsToAsk: string[];
      }>;
    };
    assert.equal(enAnalysis.isLiveAi, aiProvider.isConfigured());
    assert.ok(enAnalysis.mustKnowSummary.length > 10);
    assert.ok(enAnalysis.beforeYouSignChecklist.length >= 1);
    assert.ok(enAnalysis.clauses.length >= 1);

    const lensAsk = await apiJson(`/api/v1/clauselens/documents/${lensDocId}/ask`, {
      method: 'POST',
      token: consumer.token,
      body: JSON.stringify({
        question: 'What prepayment penalty or collateral risk exists in this loan?',
        language: 'en',
      }),
    });
    assert.equal(lensAsk.status, 201);
    const qa = lensAsk.data.qa as { answer: string; citations: unknown[]; uncertaintyNote: string };
    assert.ok(qa.answer.length > 10);
    assert.ok(qa.uncertaintyNote.length > 5);

    if (aiProvider.isConfigured()) {
      const lensMl = await apiJson(`/api/v1/clauselens/documents/${lensDocId}/analyze`, {
        method: 'POST',
        token: consumer.token,
        body: JSON.stringify({ language: 'ml' }),
      });
      assert.equal(lensMl.status, 201);
      const mlAnalysis = lensMl.data.analysis as { mustKnowSummary: string; language: string };
      assert.equal(mlAnalysis.language, 'ml');
      assert.match(mlAnalysis.mustKnowSummary, /[\u0D00-\u0D7F]/);
    }

    // 3. Blank/scanned PDF without extractable text returns honest 422
    const blankForm = new FormData();
    blankForm.append('title', 'Blank Scanned Sample');
    blankForm.append('documentType', 'LEASE');
    blankForm.append(
      'file',
      new Blob([new Uint8Array(buildBlankPdfBuffer())], { type: 'application/pdf' }),
      'blank-scan.pdf'
    );
    const blankUpload = await apiJson('/api/v1/clauselens/documents', {
      method: 'POST',
      token: consumer.token,
      body: blankForm,
    });
    assert.equal(blankUpload.status, 201);
    const blankDocId = (blankUpload.data.document as { id: string }).id;
    createdClauseLensIds.push(blankDocId);

    const blankAnalyze = await apiJson(`/api/v1/clauselens/documents/${blankDocId}/analyze`, {
      method: 'POST',
      token: consumer.token,
      body: JSON.stringify({ language: 'en' }),
    });
    assert.equal(blankAnalyze.status, 422);

    // 4. Wait briefly for MongoDB Change Streams CDC -> RabbitMQ -> Event Worker processing
    for (let i = 0; i < 20; i++) {
      const hasCdcAnalysis = cdcEvents.some((e) => e.routingKey === 'cdc.clause_analyses.insert');
      const hasProcessed = processedEvents.some((e) =>
        e.routingKey.startsWith('cdc.clause_analyses')
      );
      if (hasCdcAnalysis && hasProcessed) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    const cdcAnalysisEvt = cdcEvents.find((e) => e.routingKey === 'cdc.clause_analyses.insert');
    assert.ok(cdcAnalysisEvt, 'CDC worker should publish cdc.clause_analyses.insert to RabbitMQ');
    assert.equal(cdcAnalysisEvt.event.source, 'mongodb-change-stream');
    // Ensure sensitive document text is NOT in the CDC event payload
    assert.equal('pages' in cdcAnalysisEvt.event, false);

    const processedRow = await pool.query(
      'SELECT event_id FROM processed_events WHERE event_id = $1',
      [cdcAnalysisEvt.event.eventId]
    );
    assert.equal(processedRow.rowCount, 1);

    // 5. 60/30/15-day reminder generation, overdue handling, and duplicate prevention
    const todayIso = formatIsoDateUtc(new Date());
    // Set expiryDate = today + 44d, noticePeriodDays = 30d -> cancellationDeadline = today + 14d
    // Thus NOTICE_60D, NOTICE_30D, and NOTICE_15D are all <= today (overdue / due today)!
    const dueContractRes = await apiJson('/api/v1/contracts', {
      method: 'POST',
      token: admin.token,
      orgId: seedOrgId,
      body: JSON.stringify({
        vendorId,
        title: 'Reminder Window Verification Contract',
        contractNumber: `CG-REM-${Date.now()}`,
        department: 'Engineering',
        status: 'ACTIVE',
        contractValue: 24000,
        currency: 'USD',
        billingCycle: 'ANNUAL',
        startDate: addDaysUtc(todayIso, -320),
        expiryDate: addDaysUtc(todayIso, 44),
        autoRenew: true,
        noticePeriodDays: 30,
      }),
    });
    assert.equal(dueContractRes.status, 201);
    const dueContractId = (dueContractRes.data.contract as { id: string }).id;
    createdContractIds.push(dueContractId);

    const firstRun = await workerHandle.triggerRemindersNow();
    assert.ok(firstRun.triggeredCount >= 3, 'Should trigger 60D, 30D, and 15D due/overdue windows');
    assert.ok(firstRun.notificationsCreated >= 3);
    assert.ok(firstRun.overdueCount >= 1);

    // Second run must create ZERO duplicate notifications or triggers
    const secondRun = await workerHandle.triggerRemindersNow();
    assert.equal(secondRun.triggeredCount, 0);
    assert.equal(secondRun.notificationsCreated, 0);

    const notifCheck = await pool.query(
      `SELECT title FROM notifications WHERE contract_id = $1`,
      [dueContractId]
    );
    assert.ok((notifCheck.rowCount ?? 0) >= 3);
  } finally {
    await workerHandle.stop();
    await cdcHandle.stop();
  }
});
