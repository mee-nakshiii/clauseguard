import { type Collection, type Db, MongoClient } from 'mongodb';
import { config } from '../../config.js';
import { logger } from '../../logger.js';
import type {
  ClauseAnalysisRecord,
  ClauseLensDocumentRecord,
  ExtractedDocumentRecord,
  ReviewDataRecord,
} from './types.js';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectMongo(): Promise<Db> {
  if (db) return db;
  client = new MongoClient(config.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  await client.connect();
  db = client.db(config.MONGO_DB);

  await ensureMongoIndexes(db);
  logger.info({ db: config.MONGO_DB }, 'Connected to MongoDB replica set');
  return db;
}

export function getMongoDb(): Db {
  if (!db) {
    throw new Error('MongoDB client not initialized');
  }
  return db;
}

export function getExtractedDocumentsCollection(): Collection<ExtractedDocumentRecord> {
  return getMongoDb().collection<ExtractedDocumentRecord>('extracted_documents');
}

export function getClauseAnalysesCollection(): Collection<ClauseAnalysisRecord> {
  return getMongoDb().collection<ClauseAnalysisRecord>('clause_analyses');
}

export function getReviewDataCollection(): Collection<ReviewDataRecord> {
  return getMongoDb().collection<ReviewDataRecord>('review_data');
}

export function getClauseLensDocumentsCollection(): Collection<ClauseLensDocumentRecord> {
  return getMongoDb().collection<ClauseLensDocumentRecord>('clauselens_documents');
}

async function ensureMongoIndexes(database: Db): Promise<void> {
  await Promise.all([
    database
      .collection('extracted_documents')
      .createIndexes([
        { key: { organizationId: 1, contractId: 1 } },
        { key: { ownerUserId: 1, workspaceScope: 1 } },
      ]),
    database
      .collection('clause_analyses')
      .createIndexes([
        { key: { organizationId: 1, contractId: 1 } },
        { key: { ownerUserId: 1, workspaceScope: 1 } },
      ]),
    database
      .collection('review_data')
      .createIndexes([{ key: { organizationId: 1, contractId: 1, createdAt: -1 } }]),
    database
      .collection('clauselens_documents')
      .createIndexes([{ key: { ownerUserId: 1, createdAt: -1 } }]),
  ]);
}

export async function checkMongoHealth(): Promise<{ ok: boolean; detail: string }> {
  try {
    if (!db) {
      return { ok: false, detail: 'not connected' };
    }
    const admin = db.admin();
    await admin.ping();
    const status = await admin.command({ replSetGetStatus: 1 });
    return {
      ok: status.ok === 1 && status.myState === 1,
      detail: `${status.set || 'rs0'} (state=${status.myState})`,
    };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function closeMongo(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}
