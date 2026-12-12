import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import pg from 'pg';
import { Redis } from 'ioredis';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const rootEnv = path.join(repoRoot, '.env');
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run test-artifact cleanup in NODE_ENV=production.');
  process.exit(1);
}

const args = new Set(process.argv.slice(2));
const executeMode = args.has('--execute');

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://clauseguard:clauseguard_dev_password@localhost:5432/clauseguard';
const MONGODB_URI =
  process.env.MONGODB_URI ||
  'mongodb://clauseguard_mongo:clauseguard_mongo_dev_password@localhost:27017/clauseguard?authSource=admin&replicaSet=rs0&directConnection=true';
const MONGO_DB = process.env.MONGO_DB || 'clauseguard';
const REDIS_URL =
  process.env.REDIS_URL || 'redis://:clauseguard_redis_dev_password@localhost:6379';

async function main() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const mongo = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const redis = new Redis(REDIS_URL, { lazyConnect: true });

  await mongo.connect();
  await redis.connect();
  const db = mongo.db(MONGO_DB);

  const storageDir = path.resolve(repoRoot, process.env.PDF_STORAGE_DIR || './storage/pdfs');

  try {
    // 1. Identify confirmed integration-test contracts (strictly matching test prefixes & titles)
    const testContractsRes = await pool.query(
      `SELECT id, organization_id, title, contract_number, pdf_storage_key, mongo_document_id
       FROM contracts
       WHERE (contract_number ~ '^CG-(TEST|AI|REM)-[0-9]+$'
              AND title IN (
                'Test Integration MSA',
                'Northwind AI Verification Contract',
                'Reminder Window Verification Contract'
              ))`
    );
    const contractIds = testContractsRes.rows.map((r) => r.id);

    // 2. Identify confirmed integration-test vendors (only if unreferenced by non-test contracts)
    const testVendorsRes = await pool.query(
      `SELECT v.id, v.name
       FROM vendors v
       WHERE v.name ~ '^Test Vendor [0-9]+$'
         AND NOT EXISTS (
           SELECT 1 FROM contracts c
           WHERE c.vendor_id = v.id
             AND NOT (c.id = ANY($1::uuid[]))
         )`,
      [contractIds]
    );

    // 3. Identify confirmed integration-test organizations and users
    const testOrgsRes = await pool.query(
      `SELECT id, name, slug
       FROM organizations
       WHERE name ~ '^Other Org [0-9]+$' AND slug LIKE 'other-org-%'`
    );
    const testUsersRes = await pool.query(
      `SELECT id, email, default_role
       FROM users
       WHERE email ~ '^(bad|consumer|consumer-b)-[0-9]+@example\\.com$'
          OR email ~ '^other-admin-[0-9]+@other\\.example$'`
    );

    // 4. Identify excluded/preserved seed and non-test records for verification
    const preservedContractsRes = await pool.query(
      `SELECT id, contract_number, title
       FROM contracts
       WHERE NOT (id = ANY($1::uuid[]))
       ORDER BY contract_number ASC`,
      [contractIds]
    );
    const preservedUsersRes = await pool.query(
      `SELECT id, email, default_role
       FROM users
       WHERE NOT (id = ANY($1::uuid[]))
       ORDER BY email ASC`,
      [testUsersRes.rows.map((u) => u.id)]
    );

    // 5. Identify exact MongoDB test documents
    const testClDocs = await db
      .collection('clauselens_documents')
      .find({
        $or: [
          { title: { $in: ['My Personal Apartment Lease', 'Kaveri Demo Loan Review', 'Blank Scanned Sample'] } },
          { ownerUserId: { $in: testUsersRes.rows.map((u) => u.id) } },
        ],
      })
      .toArray();
    const testClIds = testClDocs.map((d) => String(d._id));

    const testExtractedDocs =
      contractIds.length > 0
        ? await db
            .collection('extracted_documents')
            .find({ contractId: { $in: contractIds } }, { projection: { _id: 1, contractId: 1, originalFileName: 1 } })
            .toArray()
        : [];

    const testAnalyses =
      contractIds.length > 0 || testClIds.length > 0
        ? await db
            .collection('clause_analyses')
            .find(
              { $or: [{ contractId: { $in: contractIds } }, { documentId: { $in: testClIds } }] },
              { projection: { _id: 1, contractId: 1, documentId: 1, workspaceScope: 1 } }
            )
            .toArray()
        : [];

    const preservedClDocs = await db
      .collection('clauselens_documents')
      .find({ _id: { $nin: testClDocs.map((d) => d._id) } }, { projection: { _id: 1, title: 1, ownerUserId: 1 } })
      .toArray();

    // 6. Exact PDF file paths belonging only to those confirmed test records
    const pdfPaths = [];
    for (const c of testContractsRes.rows) {
      if (c.pdf_storage_key) {
        const resolved = path.resolve(storageDir, c.pdf_storage_key);
        if (resolved.startsWith(storageDir)) {
          pdfPaths.push({ path: resolved, exists: fs.existsSync(resolved), source: `contract:${c.contract_number}` });
        }
      }
    }
    for (const d of testClDocs) {
      if (typeof d.storageKey === 'string') {
        const resolved = path.resolve(storageDir, d.storageKey);
        if (resolved.startsWith(storageDir)) {
          pdfPaths.push({ path: resolved, exists: fs.existsSync(resolved), source: `clauselens:${d._id}` });
        }
      }
    }

    // 7. Exact Redis cache keys for affected organizations only (never flushall)
    const affectedOrgIds = [...new Set(testContractsRes.rows.map((r) => r.organization_id))];
    const redisKeys = [];
    for (const orgId of affectedOrgIds) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `cg:org:${orgId}:*`, 'COUNT', 100);
        cursor = next;
        redisKeys.push(...keys);
      } while (cursor !== '0');
    }

    const report = {
      mode: executeMode ? 'EXECUTE' : 'DRY_RUN (non-destructive default)',
      postgresqlTargets: {
        contracts: testContractsRes.rows.map((c) => ({
          id: c.id,
          contractNumber: c.contract_number,
          title: c.title,
          reason: 'Created by bff.integration.test.ts / milestone3.integration.test.ts (CG-TEST/AI/REM timestamped number + exact test title)',
        })),
        vendors: testVendorsRes.rows.map((v) => ({
          id: v.id,
          name: v.name,
          reason: 'Created by bff.integration.test.ts (Test Vendor <timestamp>)',
        })),
        organizations: testOrgsRes.rows.map((o) => ({
          id: o.id,
          name: o.name,
          slug: o.slug,
          reason: 'Created by cross-org isolation test in bff.integration.test.ts',
        })),
        users: testUsersRes.rows.map((u) => ({
          id: u.id,
          email: u.email,
          reason: 'Created by registration/isolation tests with timestamped @example.com/@other.example email',
        })),
      },
      mongodbTargets: {
        clauselens_documents: testClDocs.map((d) => ({
          _id: String(d._id),
          title: d.title,
          ownerUserId: d.ownerUserId,
          reason: 'Exact integration-test ClauseLens title or owned by test consumer user',
        })),
        extracted_documents: testExtractedDocs.map((d) => ({
          _id: String(d._id),
          contractId: d.contractId,
          originalFileName: d.originalFileName,
          reason: 'Linked to confirmed test contractId',
        })),
        clause_analyses: testAnalyses.map((d) => ({
          _id: String(d._id),
          workspaceScope: d.workspaceScope,
          contractId: d.contractId,
          documentId: d.documentId,
          reason: 'Linked to confirmed test contractId or test ClauseLens documentId',
        })),
      },
      redisKeysToInvalidate: [...new Set(redisKeys)],
      pdfFilesToDelete: pdfPaths,
      excludedPreservedRecords: {
        preservedContracts: preservedContractsRes.rows.map((r) => ({
          id: r.id,
          contractNumber: r.contract_number,
          title: r.title,
        })),
        preservedUsers: preservedUsersRes.rows.map((u) => ({
          id: u.id,
          email: u.email,
          defaultRole: u.default_role,
        })),
        preservedClauseLensDocs: preservedClDocs.map((d) => ({
          _id: String(d._id),
          title: d.title,
        })),
      },
    };

    if (!executeMode) {
      console.log(JSON.stringify(report, null, 2));
      console.log('\nDry run complete. No records or files were modified. Pass --execute to apply.');
      return;
    }

    // Explicit --execute path
    if (contractIds.length > 0) {
      await pool.query('DELETE FROM contracts WHERE id = ANY($1::uuid[])', [contractIds]);
    }
    if (testVendorsRes.rows.length > 0) {
      await pool.query('DELETE FROM vendors WHERE id = ANY($1::uuid[])', [
        testVendorsRes.rows.map((v) => v.id),
      ]);
    }
    if (testOrgsRes.rows.length > 0) {
      await pool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [
        testOrgsRes.rows.map((o) => o.id),
      ]);
    }
    if (testUsersRes.rows.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        testUsersRes.rows.map((u) => u.id),
      ]);
    }
    if (testClIds.length > 0) {
      await db.collection('clauselens_documents').deleteMany({ _id: { $in: testClIds } });
    }
    if (contractIds.length > 0) {
      await db.collection('extracted_documents').deleteMany({ contractId: { $in: contractIds } });
    }
    if (testAnalyses.length > 0) {
      await db.collection('clause_analyses').deleteMany({
        _id: { $in: testAnalyses.map((a) => a._id) },
      });
    }
    for (const p of pdfPaths) {
      if (p.exists) fs.rmSync(p.path, { force: true });
    }
    if (report.redisKeysToInvalidate.length > 0) {
      await redis.del(...report.redisKeysToInvalidate);
    }

    console.log(JSON.stringify({ executed: true, summary: report }, null, 2));
  } finally {
    await redis.quit().catch(() => undefined);
    await mongo.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
