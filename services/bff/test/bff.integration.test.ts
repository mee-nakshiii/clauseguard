import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import test from 'node:test';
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
import { hashPassword } from '../src/services/password.js';

/**
 * Generates a minimal valid single-page PDF containing readable text so unpdf
 * can extract page 1 text deterministically during tests.
 */
function buildMinimalPdfBuffer(text = 'ClauseGuard Test Vendor Agreement Auto-Renewal 30 Days'): Buffer {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const streamContent = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'ascii')} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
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

const createdContractIds: string[] = [];
const createdVendorIds: string[] = [];
const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];
const createdClauseLensIds: string[] = [];

test.before(async () => {
  await runMigrations(pool);
  const seed = await seedDevelopmentDatabase();
  seedOrgId = seed.organizationId;

  await connectMongo();
  await connectRedis();
  await connectRabbitMq();

  const app = createApp();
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
    if (createdVendorIds.length > 0) {
      await pool.query('DELETE FROM vendors WHERE id = ANY($1::uuid[])', [createdVendorIds]);
    }
    if (createdOrgIds.length > 0) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [createdOrgIds]);
    }
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    if (createdClauseLensIds.length > 0) {
      await getClauseLensDocumentsCollection().deleteMany({ _id: { $in: createdClauseLensIds } });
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
  path: string,
  options: RequestInit & { token?: string; orgId?: string } = {}
) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.orgId) headers.set('x-organization-id', options.orgId);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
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

test('health, readiness, and metrics endpoints report live dependencies', async () => {
  const health = await apiJson('/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const ready = await apiJson('/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.data.status, 'ready');

  const metricsRes = await apiJson('/metrics');
  assert.equal(metricsRes.status, 200);
  assert.equal(typeof metricsRes.data.totalRequests, 'number');

  const promRes = await fetch(`${baseUrl}/metrics/prometheus`);
  assert.equal(promRes.status, 200);
  assert.ok(promRes.headers.get('content-type')?.includes('text/plain'));
  const promBody = await promRes.text();
  assert.ok(promBody.includes('clauseguard_service_up{service="bff"} 1'));
  assert.ok(promBody.includes('clauseguard_http_requests_total'));
});

test('auth registration blocks privileged roles and consumer cannot access enterprise endpoints', async () => {
  const privAttempt = await apiJson('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: `bad-${Date.now()}@example.com`,
      password: 'Password123!',
      fullName: 'Privilege Escalator',
      role: 'ADMIN',
    }),
  });
  assert.equal(privAttempt.status, 403);

  const uniqueEmail = `consumer-${Date.now()}@example.com`;
  const reg = await apiJson('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: uniqueEmail,
      password: 'Password123!',
      fullName: 'Public Consumer',
    }),
  });
  assert.equal(reg.status, 201);
  createdUserIds.push((reg.data.user as { id: string }).id);
  const consumerToken = String(reg.data.token);

  const me = await apiJson('/api/v1/auth/me', { token: consumerToken });
  assert.equal(me.status, 200);
  assert.equal((me.data.user as { defaultRole: string }).defaultRole, 'CONSUMER');

  const blockedEnterprise = await apiJson('/api/v1/vendors', { token: consumerToken });
  assert.equal(blockedEnterprise.status, 403);
});

test('end-to-end enterprise lifecycle: vendor, contract, PDF upload/download, deadlines, approvals, cache & audit', async () => {
  const admin = await loginAs('admin@acme-demo.local');
  const legal = await loginAs('legal@acme-demo.local');
  const finance = await loginAs('finance@acme-demo.local');

  // 1. Create vendor
  const vendorName = `Test Vendor ${Date.now()}`;
  const vRes = await apiJson('/api/v1/vendors', {
    method: 'POST',
    token: admin.token,
    orgId: seedOrgId,
    body: JSON.stringify({
      name: vendorName,
      category: 'SaaS',
      contactEmail: 'ops@testvendor.example',
    }),
  });
  assert.equal(vRes.status, 201);
  const vendor = vRes.data.vendor as { id: string };
  createdVendorIds.push(vendor.id);

  // 2. Create contract & verify cancellation notice deadline calculation
  const contractNum = `CG-TEST-${Date.now()}`;
  const cRes = await apiJson('/api/v1/contracts', {
    method: 'POST',
    token: admin.token,
    orgId: seedOrgId,
    body: JSON.stringify({
      vendorId: vendor.id,
      title: 'Test Integration MSA',
      contractNumber: contractNum,
      department: 'Engineering',
      status: 'DRAFT',
      contractValue: 1000,
      currency: 'USD',
      billingCycle: 'MONTHLY',
      startDate: '2026-01-01',
      expiryDate: '2027-01-31',
      autoRenew: true,
      noticePeriodDays: 30,
    }),
  });
  assert.equal(cRes.status, 201);
  const contract = cRes.data.contract as {
    id: string;
    annualizedValue: number;
    cancellationNoticeDeadline: string;
    expiryDate: string;
  };
  createdContractIds.push(contract.id);
  assert.equal(contract.annualizedValue, 12000);
  assert.equal(contract.expiryDate, '2027-01-31');
  assert.equal(contract.cancellationNoticeDeadline, '2027-01-01');

  // 3. Reject invalid non-PDF upload and unauthenticated PDF retrieval
  const badForm = new FormData();
  badForm.append('file', new Blob(['not a pdf'], { type: 'application/pdf' }), 'fake.pdf');
  const badUpload = await apiJson(`/api/v1/contracts/${contract.id}/document`, {
    method: 'POST',
    token: admin.token,
    orgId: seedOrgId,
    body: badForm,
  });
  assert.equal(badUpload.status, 400);

  // 4. Upload real PDF, extract page text, and retrieve authorized PDF
  const pdfBytes = buildMinimalPdfBuffer('ClauseGuard Integration Test Clause Page One');
  const goodForm = new FormData();
  goodForm.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), 'msa.pdf');
  const goodUpload = await apiJson(`/api/v1/contracts/${contract.id}/document`, {
    method: 'POST',
    token: admin.token,
    orgId: seedOrgId,
    body: goodForm,
  });
  assert.equal(goodUpload.status, 201);
  const extraction = goodUpload.data.extraction as { pageCount: number; extractionStatus: string };
  assert.equal(extraction.extractionStatus, 'EXTRACTED');
  assert.equal(extraction.pageCount, 1);

  const unauthDownload = await fetch(`${baseUrl}/api/v1/contracts/${contract.id}/document`);
  assert.equal(unauthDownload.status, 401);

  const authDownload = await fetch(`${baseUrl}/api/v1/contracts/${contract.id}/document`, {
    headers: { Authorization: `Bearer ${legal.token}`, 'x-organization-id': seedOrgId },
  });
  assert.equal(authDownload.status, 200);
  assert.equal(authDownload.headers.get('content-type'), 'application/pdf');
  const downloadedBuf = Buffer.from(await authDownload.arrayBuffer());
  assert.equal(downloadedBuf.subarray(0, 5).toString('ascii'), '%PDF-');

  const pagesRes = await apiJson(`/api/v1/contracts/${contract.id}/document/pages`, {
    token: legal.token,
    orgId: seedOrgId,
  });
  assert.equal(pagesRes.status, 200);
  const pages = pagesRes.data.pages as Array<{ pageNumber: number; text: string }>;
  assert.equal(pages.length, 1);
  assert.ok(pages[0]!.text.includes('ClauseGuard Integration Test'));

  // 5. Checklist & Approval workflow authorization
  const chkRes = await apiJson(`/api/v1/contracts/${contract.id}/checklists`, {
    method: 'POST',
    token: legal.token,
    orgId: seedOrgId,
    body: JSON.stringify({
      clauseCategory: 'Termination',
      title: 'Verify 30-day cancellation notice',
      assignedRole: 'LEGAL_REVIEWER',
    }),
  });
  assert.equal(chkRes.status, 201);
  const checklistId = (chkRes.data.checklist as { id: string }).id;

  const chkPatch = await apiJson(`/api/v1/checklists/${checklistId}`, {
    method: 'PATCH',
    token: legal.token,
    orgId: seedOrgId,
    body: JSON.stringify({ status: 'REVIEWED', notes: 'Confirmed 30-day window.' }),
  });
  assert.equal(chkPatch.status, 200);

  const reqApproval = await apiJson(`/api/v1/contracts/${contract.id}/approvals`, {
    method: 'POST',
    token: admin.token,
    orgId: seedOrgId,
    body: JSON.stringify({ department: 'Engineering', requiredRole: 'LEGAL_REVIEWER' }),
  });
  assert.equal(reqApproval.status, 201);
  const approvalId = (reqApproval.data.approval as { id: string }).id;

  // Finance reviewer must NOT be allowed to decide a Legal approval
  const wrongRole = await apiJson(`/api/v1/approvals/${approvalId}/decision`, {
    method: 'POST',
    token: finance.token,
    orgId: seedOrgId,
    body: JSON.stringify({ decision: 'APPROVED', decisionNotes: 'Attempted cross-role approve' }),
  });
  assert.equal(wrongRole.status, 403);

  // Legal reviewer succeeds
  const rightRole = await apiJson(`/api/v1/approvals/${approvalId}/decision`, {
    method: 'POST',
    token: legal.token,
    orgId: seedOrgId,
    body: JSON.stringify({ decision: 'APPROVED', decisionNotes: 'Legal terms verified by human' }),
  });
  assert.equal(rightRole.status, 200);
  assert.equal((rightRole.data.approval as { status: string }).status, 'APPROVED');

  // 6. Redis dashboard cache MISS -> HIT -> invalidation on contract update
  const dashMiss = await apiJson('/api/v1/dashboard/summary', {
    token: admin.token,
    orgId: seedOrgId,
  });
  assert.equal(dashMiss.status, 200);
  assert.equal(dashMiss.data.cacheStatus, 'MISS');

  const dashHit = await apiJson('/api/v1/dashboard/summary', {
    token: admin.token,
    orgId: seedOrgId,
  });
  assert.equal(dashHit.status, 200);
  assert.equal(dashHit.data.cacheStatus, 'HIT');

  const patchContract = await apiJson(`/api/v1/contracts/${contract.id}`, {
    method: 'PATCH',
    token: admin.token,
    orgId: seedOrgId,
    body: JSON.stringify({ noticePeriodDays: 45 }),
  });
  assert.equal(patchContract.status, 200);
  assert.equal(
    (patchContract.data.contract as { cancellationNoticeDeadline: string })
      .cancellationNoticeDeadline,
    '2026-12-17'
  );

  const dashAfterInvalidate = await apiJson('/api/v1/dashboard/summary', {
    token: admin.token,
    orgId: seedOrgId,
  });
  assert.equal(dashAfterInvalidate.status, 200);
  assert.equal(dashAfterInvalidate.data.cacheStatus, 'MISS');

  // 7. Notifications & Audit trail
  const notifs = await apiJson('/api/v1/notifications', { token: admin.token });
  assert.equal(notifs.status, 200);
  const notifList = notifs.data.notifications as Array<{ id: string; isRead: boolean }>;
  assert.ok(notifList.length >= 1);
  const markRead = await apiJson(`/api/v1/notifications/${notifList[0]!.id}/read`, {
    method: 'PATCH',
    token: admin.token,
  });
  assert.equal(markRead.status, 200);
  assert.equal((markRead.data.notification as { isRead: boolean }).isRead, true);

  const auditRes = await apiJson('/api/v1/audit-events', {
    token: admin.token,
    orgId: seedOrgId,
  });
  assert.equal(auditRes.status, 200);
  assert.ok((auditRes.data.events as unknown[]).length >= 3);
});

test('strict tenant and personal ClauseLens isolation blocks cross-org and cross-consumer access', async () => {
  const admin = await loginAs('admin@acme-demo.local');
  const consumerA = await loginAs('consumer@clauseguard-demo.local');

  // Create a second consumer
  const consumerBEmail = `consumer-b-${Date.now()}@example.com`;
  const regB = await apiJson('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: consumerBEmail,
      password: 'Password123!',
      fullName: 'Consumer B',
    }),
  });
  assert.equal(regB.status, 201);
  createdUserIds.push((regB.data.user as { id: string }).id);
  const consumerBToken = String(regB.data.token);

  // Consumer A creates personal ClauseLens document
  const clCreate = await apiJson('/api/v1/clauselens/documents', {
    method: 'POST',
    token: consumerA.token,
    body: JSON.stringify({ title: 'My Personal Apartment Lease', documentType: 'LEASE' }),
  });
  assert.equal(clCreate.status, 201);
  const clDocId = (clCreate.data.document as { id: string }).id;
  createdClauseLensIds.push(clDocId);

  // Consumer B and Enterprise Admin are both forbidden from accessing Consumer A's personal doc
  const bRead = await apiJson(`/api/v1/clauselens/documents/${clDocId}`, {
    token: consumerBToken,
  });
  assert.equal(bRead.status, 403);

  const adminReadPersonal = await apiJson(`/api/v1/clauselens/documents/${clDocId}`, {
    token: admin.token,
  });
  assert.equal(adminReadPersonal.status, 403);

  // Create an isolated second organization + user directly in DB to verify cross-org denial
  const otherOrgRes = await pool.query<{ id: string }>(
    `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
    [`Other Org ${Date.now()}`, `other-org-${crypto.randomUUID()}`]
  );
  const otherOrgId = otherOrgRes.rows[0]!.id;
  createdOrgIds.push(otherOrgId);
  const otherEmail = `other-admin-${Date.now()}@other.example`;
  const otherHash = await hashPassword('Password123!');
  const otherUserRes = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, full_name, default_role)
     VALUES ($1, $2, 'Other Org Admin', 'ENTERPRISE') RETURNING id`,
    [otherEmail, otherHash]
  );
  createdUserIds.push(otherUserRes.rows[0]!.id);
  await pool.query(
    `INSERT INTO organization_memberships (organization_id, user_id, role, department)
     VALUES ($1, $2, 'ADMIN', 'Ops')`,
    [otherOrgId, otherUserRes.rows[0]!.id]
  );

  const otherLogin = await apiJson('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: otherEmail, password: 'Password123!' }),
  });
  assert.equal(otherLogin.status, 200);
  const otherToken = String(otherLogin.data.token);

  // Other org user trying to specify Acme's x-organization-id is denied 403
  const spoofOrg = await apiJson('/api/v1/contracts', {
    token: otherToken,
    orgId: seedOrgId,
  });
  assert.equal(spoofOrg.status, 403);

  // Other org user querying their own org sees zero Acme contracts
  const ownOrgContracts = await apiJson('/api/v1/contracts', {
    token: otherToken,
    orgId: otherOrgId,
  });
  assert.equal(ownOrgContracts.status, 200);
  assert.equal((ownOrgContracts.data.contracts as unknown[]).length, 0);
});
