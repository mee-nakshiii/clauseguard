import type {
  ApiErrorPayload,
  ApprovalRequest,
  AuditEvent,
  AuthResponse,
  AuthUser,
  ChecklistItem,
  ChecklistStatus,
  ClauseLensAnalysisDto,
  ClauseLensDocumentSummary,
  ClauseLensQaDto,
  ClauseLensSampleSummary,
  Contract,
  DashboardSummary,
  EnterpriseAnalysisDto,
  ExtractedDocumentView,
  NotificationItem,
  RenewalDeadline,
  ReviewComment,
  ReviewerRole,
  Vendor,
  VendorStatus,
} from '@clauseguard/domain';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ReactNativeUploadFile {
  uri: string;
  name: string;
  type: string;
}

export type UploadablePdfInput = File | Blob | ReactNativeUploadFile;

function isReactNativeUploadFile(value: UploadablePdfInput): value is ReactNativeUploadFile {
  return (
    typeof value === 'object' &&
    value !== null &&
    'uri' in value &&
    typeof (value as ReactNativeUploadFile).uri === 'string'
  );
}

function appendPdfToFormData(
  form: FormData,
  file: UploadablePdfInput,
  fallbackName: string,
  explicitFileName?: string
) {
  if (isReactNativeUploadFile(file)) {
    // React Native FormData expects a 2-argument { uri, name, type } object
    form.append('file', {
      uri: file.uri,
      name: explicitFileName || file.name || fallbackName,
      type: file.type || 'application/pdf',
    } as unknown as Blob);
    return;
  }

  const inferredName =
    explicitFileName ||
    (typeof File !== 'undefined' && file instanceof File ? file.name : fallbackName);
  form.append('file', file, inferredName);
}

export interface ClauseGuardClientOptions {
  baseUrl: string;
  getToken?: () => string | null | undefined;
  getOrganizationId?: () => string | null | undefined;
  onUnauthorized?: () => void;
}

export class ClauseGuardApiClient {
  private readonly baseUrl: string;
  private readonly getToken?: () => string | null | undefined;
  private readonly getOrganizationId?: () => string | null | undefined;
  private readonly onUnauthorized?: () => void;

  constructor(options: ClauseGuardClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.getOrganizationId = options.getOrganizationId;
    this.onUnauthorized = options.onUnauthorized;
  }

  buildUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  getAuthHeaders(): Record<string, string> {
    const out: Record<string, string> = {};
    const token = this.getToken?.();
    if (token) {
      out.Authorization = `Bearer ${token}`;
    }
    const orgId = this.getOrganizationId?.();
    if (orgId) {
      out['x-organization-id'] = orgId;
    }
    return out;
  }

  private buildHeaders(extra?: HeadersInit, hasJsonBody = false): Headers {
    const headers = new Headers(extra);
    const token = this.getToken?.();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const orgId = this.getOrganizationId?.();
    if (orgId && !headers.has('x-organization-id')) {
      headers.set('x-organization-id', orgId);
    }
    if (hasJsonBody && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return headers;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const isForm = init.body instanceof FormData;
    const headers = this.buildHeaders(init.headers, Boolean(init.body && !isForm));

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : null;

    if (!res.ok) {
      if (res.status === 401 && path !== '/api/v1/auth/login') {
        this.onUnauthorized?.();
      }
      const errPayload = json as ApiErrorPayload | null;
      throw new ApiClientError(
        res.status,
        errPayload?.error?.code || 'HTTP_ERROR',
        errPayload?.error?.message || `Request failed with status ${res.status}`,
        errPayload?.error?.details
      );
    }

    return json as T;
  }

  private async requestBlob(path: string): Promise<Blob> {
    const headers = this.buildHeaders();
    const res = await fetch(`${this.baseUrl}${path}`, { headers });
    if (!res.ok) {
      if (res.status === 401) {
        this.onUnauthorized?.();
      }
      throw new ApiClientError(res.status, 'PDF_FETCH_FAILED', `Failed to fetch PDF (${res.status})`);
    }
    return res.blob();
  }

  getHealth(): Promise<{
    status: string;
    ai?: { provider: string; configured: boolean; model: string };
  }> {
    return this.request('/health');
  }

  login(email: string, password: string): Promise<AuthResponse> {
    return this.request('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }

  register(email: string, password: string, fullName: string): Promise<AuthResponse> {
    return this.request('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, fullName }),
    });
  }

  me(): Promise<{ user: AuthUser }> {
    return this.request('/api/v1/auth/me');
  }

  listVendors(): Promise<{ vendors: Vendor[] }> {
    return this.request('/api/v1/vendors');
  }

  createVendor(input: {
    name: string;
    category: string;
    contactEmail?: string | null;
    status?: VendorStatus;
    notes?: string | null;
  }): Promise<{ vendor: Vendor }> {
    return this.request('/api/v1/vendors', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  updateVendor(
    id: string,
    input: Partial<{
      name: string;
      category: string;
      contactEmail: string | null;
      status: VendorStatus;
      notes: string | null;
    }>
  ): Promise<{ vendor: Vendor }> {
    return this.request(`/api/v1/vendors/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  listContracts(params?: {
    status?: string;
    department?: string;
    search?: string;
  }): Promise<{ contracts: Contract[] }> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.department) qs.set('department', params.department);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/api/v1/contracts${suffix}`);
  }

  createContract(input: {
    vendorId: string;
    title: string;
    contractNumber: string;
    department: string;
    status?: Contract['status'];
    contractValue: number;
    currency?: string;
    billingCycle?: Contract['billingCycle'];
    startDate: string;
    expiryDate: string;
    autoRenew?: boolean;
    noticePeriodDays?: number;
  }): Promise<{ contract: Contract }> {
    return this.request('/api/v1/contracts', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  updateContract(
    id: string,
    input: Partial<{
      title: string;
      department: string;
      status: Contract['status'];
      contractValue: number;
      currency: string;
      billingCycle: Contract['billingCycle'];
      startDate: string;
      expiryDate: string;
      autoRenew: boolean;
      noticePeriodDays: number;
    }>
  ): Promise<{ contract: Contract }> {
    return this.request(`/api/v1/contracts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  getContract(id: string): Promise<{ contract: Contract }> {
    return this.request(`/api/v1/contracts/${id}`);
  }

  uploadContractPdf(
    contractId: string,
    file: UploadablePdfInput,
    fileName?: string
  ): Promise<{
    contract: Contract;
    extraction: { documentId: string; pageCount: number; extractionStatus: string };
  }> {
    const form = new FormData();
    appendPdfToFormData(form, file, 'contract.pdf', fileName);
    return this.request(`/api/v1/contracts/${contractId}/document`, {
      method: 'POST',
      body: form,
    });
  }

  fetchContractPdfBlob(contractId: string): Promise<Blob> {
    return this.requestBlob(`/api/v1/contracts/${contractId}/document`);
  }

  getContractPages(contractId: string): Promise<ExtractedDocumentView> {
    return this.request(`/api/v1/contracts/${contractId}/document/pages`);
  }

  analyzeContract(
    contractId: string,
    createSuggestedChecklists = false
  ): Promise<{ analysisId: string; contractId: string; analysis: EnterpriseAnalysisDto }> {
    return this.request(`/api/v1/contracts/${contractId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ createSuggestedChecklists }),
    });
  }

  getContractAnalysis(
    contractId: string
  ): Promise<{ analysisId: string; contractId: string; createdAt: string; analysis: EnterpriseAnalysisDto }> {
    return this.request(`/api/v1/contracts/${contractId}/analysis`);
  }

  listContractComments(contractId: string): Promise<{ comments: ReviewComment[] }> {
    return this.request(`/api/v1/contracts/${contractId}/comments`);
  }

  addContractComment(
    contractId: string,
    input: { comment: string; pageNumber?: number | null; clauseRef?: string | null }
  ): Promise<{ comment: ReviewComment }> {
    return this.request(`/api/v1/contracts/${contractId}/comments`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  getDashboardSummary(): Promise<DashboardSummary> {
    return this.request('/api/v1/dashboard/summary');
  }

  listUpcomingDeadlines(days = 90): Promise<{ deadlines: RenewalDeadline[]; cacheStatus?: string }> {
    return this.request(`/api/v1/deadlines/upcoming?days=${encodeURIComponent(String(days))}`);
  }

  listChecklists(contractId: string): Promise<{ checklists: ChecklistItem[] }> {
    return this.request(`/api/v1/contracts/${contractId}/checklists`);
  }

  createChecklistItem(
    contractId: string,
    input: {
      clauseCategory: string;
      title: string;
      assignedRole?: ReviewerRole;
      notes?: string | null;
    }
  ): Promise<{ checklist: ChecklistItem }> {
    return this.request(`/api/v1/contracts/${contractId}/checklists`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  updateChecklistItem(
    checklistId: string,
    input: { status?: ChecklistStatus; notes?: string | null }
  ): Promise<{ checklist: ChecklistItem }> {
    return this.request(`/api/v1/checklists/${checklistId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  listApprovals(contractId: string): Promise<{ approvals: ApprovalRequest[] }> {
    return this.request(`/api/v1/contracts/${contractId}/approvals`);
  }

  listPendingApprovals(): Promise<{ approvals: ApprovalRequest[] }> {
    return this.request('/api/v1/approvals/pending');
  }

  createApprovalRequest(
    contractId: string,
    input: { department: string; requiredRole: ReviewerRole }
  ): Promise<{ approval: ApprovalRequest }> {
    return this.request(`/api/v1/contracts/${contractId}/approvals`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  decideApproval(
    approvalId: string,
    input: { decision: 'APPROVED' | 'REJECTED'; decisionNotes: string }
  ): Promise<{ approval: ApprovalRequest }> {
    return this.request(`/api/v1/approvals/${approvalId}/decision`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  listNotifications(): Promise<{ notifications: NotificationItem[] }> {
    return this.request('/api/v1/notifications');
  }

  markNotificationRead(id: string): Promise<{ notification: NotificationItem }> {
    return this.request(`/api/v1/notifications/${id}/read`, {
      method: 'PATCH',
    });
  }

  listAuditEvents(): Promise<{ events: AuditEvent[] }> {
    return this.request('/api/v1/audit-events');
  }

  listClauseLensSamples(): Promise<{ samples: ClauseLensSampleSummary[] }> {
    return this.request('/api/v1/clauselens/samples');
  }

  fetchClauseLensSamplePdfBlob(sampleId: string): Promise<Blob> {
    return this.requestBlob(`/api/v1/clauselens/samples/${encodeURIComponent(sampleId)}/pdf`);
  }

  uploadClauseLensDocument(input: {
    title: string;
    documentType: string;
    file?: UploadablePdfInput;
    fileName?: string;
  }): Promise<{ document: ClauseLensDocumentSummary }> {
    const form = new FormData();
    form.append('title', input.title);
    form.append('documentType', input.documentType);
    if (input.file) {
      appendPdfToFormData(form, input.file, 'document.pdf', input.fileName);
    }
    return this.request('/api/v1/clauselens/documents', {
      method: 'POST',
      body: form,
    });
  }

  listClauseLensDocuments(): Promise<{ documents: ClauseLensDocumentSummary[] }> {
    return this.request('/api/v1/clauselens/documents');
  }

  getClauseLensDocument(documentId: string): Promise<{
    document: ClauseLensDocumentSummary & {
      pages: Array<{ pageNumber: number; text: string }>;
      analysis: ClauseLensAnalysisDto | null;
      qaHistory: ClauseLensQaDto[];
      updatedAt: string;
    };
  }> {
    return this.request(`/api/v1/clauselens/documents/${documentId}`);
  }

  fetchClauseLensPdfBlob(documentId: string): Promise<Blob> {
    return this.requestBlob(`/api/v1/clauselens/documents/${documentId}/document`);
  }

  analyzeClauseLensDocument(
    documentId: string,
    language: 'en' | 'ml' = 'en'
  ): Promise<{ documentId: string; analysis: ClauseLensAnalysisDto }> {
    return this.request(`/api/v1/clauselens/documents/${documentId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ language }),
    });
  }

  getClauseLensAnalysis(
    documentId: string
  ): Promise<{ documentId: string; analysis: ClauseLensAnalysisDto }> {
    return this.request(`/api/v1/clauselens/documents/${documentId}/analysis`);
  }

  askClauseLensQuestion(
    documentId: string,
    question: string,
    language: 'en' | 'ml' = 'en'
  ): Promise<{ documentId: string; qa: ClauseLensQaDto }> {
    return this.request(`/api/v1/clauselens/documents/${documentId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question, language }),
    });
  }
}
