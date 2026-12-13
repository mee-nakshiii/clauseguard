import type {
  ApprovalStatus,
  BillingCycle,
  ChecklistStatus,
  ContractStatus,
  DeadlineStatus,
  DeadlineType,
  EnterpriseRole,
  ExtractionStatus,
  ReviewerRole,
  Role,
  VendorStatus,
  WorkspaceScope,
} from './enums.js';

export interface OrganizationMembership {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: EnterpriseRole;
  department: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  defaultRole: Role;
  memberships: OrganizationMembership[];
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface Vendor {
  id: string;
  organizationId: string;
  name: string;
  category: string;
  contactEmail: string | null;
  status: VendorStatus;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contract {
  id: string;
  organizationId: string;
  vendorId: string;
  vendorName?: string;
  title: string;
  contractNumber: string;
  department: string;
  status: ContractStatus;
  contractValue: number;
  currency: string;
  billingCycle: BillingCycle;
  annualizedValue: number;
  startDate: string;
  expiryDate: string;
  renewalDate: string;
  autoRenew: boolean;
  noticePeriodDays: number;
  cancellationNoticeDeadline: string;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  pdfSizeBytes: number | null;
  mongoDocumentId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistItem {
  id: string;
  organizationId: string;
  contractId: string;
  clauseCategory: string;
  title: string;
  status: ChecklistStatus;
  notes: string | null;
  assignedRole: ReviewerRole;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  organizationId: string;
  contractId: string;
  contractTitle?: string;
  department: string;
  requiredRole: ReviewerRole;
  status: ApprovalStatus;
  requestedBy: string;
  decidedBy: string | null;
  decisionNotes: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RenewalDeadline {
  id: string;
  organizationId: string;
  contractId: string;
  contractTitle: string;
  vendorName: string;
  deadlineType: DeadlineType;
  dueDate: string;
  expiryDate: string;
  cancellationNoticeDeadline: string;
  autoRenew: boolean;
  status: DeadlineStatus;
}

export interface DashboardSummary {
  organizationId: string;
  activeContractsCount: number;
  totalContractsCount: number;
  annualizedVendorSpend: number;
  currency: string;
  upcomingNoticeDeadlines30d: number;
  upcomingNoticeDeadlines60d: number;
  upcomingRenewals90d: number;
  pendingApprovalsCount: number;
  spendByDepartment: Array<{ department: string; annualizedSpend: number; contractCount: number }>;
  generatedAt: string;
  cacheStatus: 'HIT' | 'MISS';
}

export interface NotificationItem {
  id: string;
  organizationId: string | null;
  userId: string;
  contractId: string | null;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  organizationId: string | null;
  actorUserId: string | null;
  actorRole: string;
  workspaceScope: WorkspaceScope | 'AUTH';
  entityType: string;
  entityId: string;
  action: string;
  metadata: Record<string, unknown>;
  requestId: string;
  createdAt: string;
}

export interface ExtractedDocumentPage {
  pageNumber: number;
  text: string;
}

export interface ExtractedDocumentView {
  documentId: string;
  contractId: string;
  originalFileName: string;
  pageCount: number;
  extractionStatus: ExtractionStatus;
  pages: ExtractedDocumentPage[];
  extractedAt: string;
}

export interface ClauseLensDocumentSummary {
  id: string;
  ownerUserId: string;
  title: string;
  documentType: string;
  originalFileName: string | null;
  pageCount: number;
  extractionStatus?: string;
  hasAnalysis?: boolean;
  createdAt: string;
}

export interface ClauseLensSampleSummary {
  id: string;
  title: string;
  documentType: string;
  fileName: string;
  summary: string;
  isFictionalDemo: true;
}

export interface ReviewComment {
  id: string;
  contractId: string;
  authorUserId: string;
  authorRole: string;
  pageNumber: number | null;
  clauseRef: string | null;
  comment: string;
  createdAt: string;
}

export interface EnterpriseAnalysisDto {
  provider: string;
  model: string;
  analysisOrigin: 'LIVE_AI' | 'FALLBACK_DETERMINISTIC';
  isLiveAi: boolean;
  generatedAt: string;
  summary: string;
  suggestedMetadata: {
    vendorName: string | null;
    contractTitle: string | null;
    startDate: string | null;
    expiryDate: string | null;
    autoRenew: boolean | null;
    noticePeriodDays: number | null;
    paymentTerms: string | null;
    currency: string | null;
    contractValue: number | null;
    requiresHumanConfirmation: true;
  };
  findings: Array<{
    category: string;
    title: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    explanation: string;
    pageNumber: number;
    excerpt: string;
    citationVerified: boolean;
    citationWarning: string | null;
    uncertaintyNote: string | null;
  }>;
  missingOrAmbiguousClauses: string[];
  suggestedChecklistItems: Array<{
    clauseCategory: string;
    title: string;
    assignedRole: ReviewerRole;
    reason: string;
  }>;
  disclaimer: string;
}

export interface ClauseLensAnalysisDto {
  provider: string;
  model: string;
  analysisOrigin: 'LIVE_AI' | 'FALLBACK_DETERMINISTIC';
  isLiveAi: boolean;
  language: 'en' | 'ml';
  generatedAt: string;
  mustKnowSummary: string;
  beforeYouSignChecklist: string[];
  clauses: Array<{
    clauseTitle: string;
    originalText: string;
    pageNumber: number;
    citationVerified: boolean;
    citationWarning: string | null;
    plainLanguageExplanation: string;
    impactLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    whyItMatters: string;
    relatableExample: string;
    whatIfScenario: string;
    obligations: string[];
    questionsToAsk: string[];
    uncertaintyOrLimitations: string;
  }>;
  disclaimer: string;
}

export interface ClauseLensQaDto {
  provider: string;
  model: string;
  analysisOrigin: 'LIVE_AI' | 'FALLBACK_DETERMINISTIC';
  isLiveAi: boolean;
  language: 'en' | 'ml';
  generatedAt: string;
  question: string;
  answer: string;
  citations: Array<{
    pageNumber: number;
    excerpt: string;
    citationVerified: boolean;
    citationWarning: string | null;
  }>;
  uncertaintyNote: string;
  disclaimer: string;
}

export interface MfeMountProps {
  token: string;
  user: AuthUser;
  organizationId: string | null;
  bffBaseUrl: string;
  selectedContractId?: string | null;
  onUnauthorized: () => void;
  onNavigate: (view: string, params?: { contractId?: string }) => void;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}
