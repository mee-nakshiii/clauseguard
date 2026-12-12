import { z } from 'zod';
import {
  APPROVAL_STATUSES,
  BILLING_CYCLES,
  CHECKLIST_STATUSES,
  CLAUSELENS_LANGUAGES,
  CONTRACT_STATUSES,
  REVIEWER_ROLES,
  VENDOR_STATUSES,
} from './enums.js';

const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a valid YYYY-MM-DD date');

export const RegisterSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(120),
  // Explicitly reject privilege escalation if a caller passes a role field
  role: z.literal('CONSUMER').optional(),
});

export const LoginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

export const CreateVendorSchema = z.object({
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  contactEmail: z.string().trim().email().max(255).optional().nullable(),
  status: z.enum(VENDOR_STATUSES).default('ACTIVE'),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const UpdateVendorSchema = CreateVendorSchema.partial().refine(
  (obj) => Object.keys(obj).length > 0,
  'At least one field must be provided'
);

export const CreateContractSchema = z
  .object({
    vendorId: z.string().uuid(),
    title: z.string().trim().min(3).max(200),
    contractNumber: z.string().trim().min(2).max(80),
    department: z.string().trim().min(2).max(80),
    status: z.enum(CONTRACT_STATUSES).default('DRAFT'),
    contractValue: z.number().nonnegative().max(1_000_000_000),
    currency: z.string().trim().length(3).toUpperCase().default('USD'),
    billingCycle: z.enum(BILLING_CYCLES).default('ANNUAL'),
    startDate: isoDateString,
    expiryDate: isoDateString,
    autoRenew: z.boolean().default(false),
    noticePeriodDays: z.number().int().min(0).max(365).default(30),
  })
  .refine((data) => data.expiryDate >= data.startDate, {
    message: 'expiryDate must be on or after startDate',
    path: ['expiryDate'],
  });

export const UpdateContractSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    department: z.string().trim().min(2).max(80).optional(),
    status: z.enum(CONTRACT_STATUSES).optional(),
    contractValue: z.number().nonnegative().max(1_000_000_000).optional(),
    currency: z.string().trim().length(3).toUpperCase().optional(),
    billingCycle: z.enum(BILLING_CYCLES).optional(),
    startDate: isoDateString.optional(),
    expiryDate: isoDateString.optional(),
    autoRenew: z.boolean().optional(),
    noticePeriodDays: z.number().int().min(0).max(365).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, 'At least one field must be provided');

export const CreateChecklistItemSchema = z.object({
  clauseCategory: z.string().trim().min(2).max(80),
  title: z.string().trim().min(3).max(200),
  assignedRole: z.enum(REVIEWER_ROLES).default('LEGAL_REVIEWER'),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const UpdateChecklistItemSchema = z.object({
  status: z.enum(CHECKLIST_STATUSES).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const CreateApprovalRequestSchema = z.object({
  department: z.string().trim().min(2).max(80),
  requiredRole: z.enum(REVIEWER_ROLES),
});

export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED'] as const satisfies readonly Exclude<
    (typeof APPROVAL_STATUSES)[number],
    'PENDING'
  >[]),
  decisionNotes: z.string().trim().min(3).max(2000),
});

export const UpcomingDeadlinesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(90),
});

export const CreateClauseLensDocumentSchema = z.object({
  title: z.string().trim().min(2).max(200),
  documentType: z.string().trim().min(2).max(80).default('GENERAL'),
});

export const AnalyzeClauseLensSchema = z.object({
  language: z.enum(CLAUSELENS_LANGUAGES).default('en'),
});

export const AskClauseLensSchema = z.object({
  question: z.string().trim().min(3).max(1000),
  language: z.enum(CLAUSELENS_LANGUAGES).default('en'),
});

export const EnterpriseAnalysisRequestSchema = z.object({
  createSuggestedChecklists: z.boolean().default(false),
});

export const CreateReviewCommentSchema = z.object({
  pageNumber: z.number().int().min(1).max(1000).optional().nullable(),
  clauseRef: z.string().trim().max(120).optional().nullable(),
  comment: z.string().trim().min(2).max(2000),
});
