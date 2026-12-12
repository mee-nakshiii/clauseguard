export const ENTERPRISE_ROLES = [
  'ADMIN',
  'LEGAL_REVIEWER',
  'FINANCE_REVIEWER',
  'DEPARTMENT_OWNER',
] as const;

export const ALL_ROLES = [...ENTERPRISE_ROLES, 'CONSUMER'] as const;

export type EnterpriseRole = (typeof ENTERPRISE_ROLES)[number];
export type Role = (typeof ALL_ROLES)[number];

export const REVIEWER_ROLES = [
  'LEGAL_REVIEWER',
  'FINANCE_REVIEWER',
  'DEPARTMENT_OWNER',
] as const;
export type ReviewerRole = (typeof REVIEWER_ROLES)[number];

export const WORKSPACE_SCOPES = ['ENTERPRISE', 'CLAUSELENS'] as const;
export type WorkspaceScope = (typeof WORKSPACE_SCOPES)[number];

export const VENDOR_STATUSES = ['ACTIVE', 'INACTIVE', 'ON_HOLD'] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const CONTRACT_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'ACTIVE',
  'EXPIRED',
  'TERMINATED',
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const BILLING_CYCLES = ['ANNUAL', 'MONTHLY', 'ONE_TIME'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const CHECKLIST_STATUSES = [
  'PENDING',
  'REVIEWED',
  'FLAGGED',
  'NOT_APPLICABLE',
] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const DEADLINE_TYPES = [
  'NOTICE_60D',
  'NOTICE_30D',
  'NOTICE_15D',
  'CANCELLATION_DEADLINE',
  'EXPIRY_DATE',
] as const;
export type DeadlineType = (typeof DEADLINE_TYPES)[number];

export const DEADLINE_STATUSES = [
  'UPCOMING',
  'TRIGGERED',
  'ACKNOWLEDGED',
  'DISMISSED',
] as const;
export type DeadlineStatus = (typeof DEADLINE_STATUSES)[number];

export const EXTRACTION_STATUSES = ['PENDING', 'EXTRACTED', 'FAILED'] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const CLAUSELENS_LANGUAGES = ['en', 'ml'] as const;
export type ClauseLensLanguage = (typeof CLAUSELENS_LANGUAGES)[number];

export const IMPACT_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type ImpactLevel = (typeof IMPACT_LEVELS)[number];

export const AI_ANALYSIS_ORIGINS = ['LIVE_AI', 'FALLBACK_DETERMINISTIC'] as const;
export type AiAnalysisOrigin = (typeof AI_ANALYSIS_ORIGINS)[number];
