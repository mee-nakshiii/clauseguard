import type { ExtractionStatus, WorkspaceScope } from '@clauseguard/domain';

export interface ExtractedPageDoc {
  pageNumber: number;
  text: string;
}

export interface ExtractedDocumentRecord {
  _id: string;
  workspaceScope: WorkspaceScope;
  organizationId: string | null;
  ownerUserId: string;
  contractId: string | null;
  originalFileName: string;
  pageCount: number;
  pages: ExtractedPageDoc[];
  extractionStatus: ExtractionStatus;
  extractionError?: string | null;
  extractedAt: string;
  createdAt: string;
}

export interface ClauseAnalysisRecord {
  _id: string;
  workspaceScope: WorkspaceScope;
  organizationId: string | null;
  ownerUserId: string;
  contractId: string | null;
  documentId: string;
  provider: string;
  status: string;
  summary: string;
  clauses: Array<{
    title: string;
    severity: string;
    explanation: string;
    pageNumber: number;
    excerpt: string;
  }>;
  createdAt: string;
}

export interface ReviewDataRecord {
  _id: string;
  workspaceScope: 'ENTERPRISE';
  organizationId: string;
  contractId: string;
  documentId: string | null;
  authorUserId: string;
  authorRole: string;
  pageNumber: number | null;
  clauseRef: string | null;
  comment: string;
  createdAt: string;
}

export interface ClauseLensDocumentRecord {
  _id: string;
  workspaceScope: 'CLAUSELENS';
  ownerUserId: string;
  title: string;
  documentType: string;
  storageKey: string | null;
  originalFileName: string | null;
  pageCount: number;
  pages: ExtractedPageDoc[];
  analysis: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}
