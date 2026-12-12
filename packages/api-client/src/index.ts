import type {
  ApiErrorPayload,
  ApprovalRequest,
  AuditEvent,
  AuthResponse,
  AuthUser,
  ChecklistItem,
  Contract,
  DashboardSummary,
  NotificationItem,
  RenewalDeadline,
  Vendor,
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

export interface ClauseGuardClientOptions {
  baseUrl: string;
  getToken?: () => string | null | undefined;
  getOrganizationId?: () => string | null | undefined;
}

export class ClauseGuardApiClient {
  private readonly baseUrl: string;
  private readonly getToken?: () => string | null | undefined;
  private readonly getOrganizationId?: () => string | null | undefined;

  constructor(options: ClauseGuardClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.getOrganizationId = options.getOrganizationId;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    const token = this.getToken?.();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const orgId = this.getOrganizationId?.();
    if (orgId && !headers.has('x-organization-id')) {
      headers.set('x-organization-id', orgId);
    }
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : null;

    if (!res.ok) {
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

  listContracts(): Promise<{ contracts: Contract[] }> {
    return this.request('/api/v1/contracts');
  }

  getContract(id: string): Promise<{ contract: Contract }> {
    return this.request(`/api/v1/contracts/${id}`);
  }

  getDashboardSummary(): Promise<DashboardSummary> {
    return this.request('/api/v1/dashboard/summary');
  }

  listUpcomingDeadlines(days = 90): Promise<{ deadlines: RenewalDeadline[] }> {
    return this.request(`/api/v1/deadlines/upcoming?days=${encodeURIComponent(String(days))}`);
  }

  listChecklists(contractId: string): Promise<{ checklists: ChecklistItem[] }> {
    return this.request(`/api/v1/contracts/${contractId}/checklists`);
  }

  listApprovals(contractId: string): Promise<{ approvals: ApprovalRequest[] }> {
    return this.request(`/api/v1/contracts/${contractId}/approvals`);
  }

  listNotifications(): Promise<{ notifications: NotificationItem[] }> {
    return this.request('/api/v1/notifications');
  }

  listAuditEvents(): Promise<{ events: AuditEvent[] }> {
    return this.request('/api/v1/audit-events');
  }

  analyzeContract(contractId: string, createSuggestedChecklists = false): Promise<unknown> {
    return this.request(`/api/v1/contracts/${contractId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ createSuggestedChecklists }),
    });
  }

  getContractAnalysis(contractId: string): Promise<unknown> {
    return this.request(`/api/v1/contracts/${contractId}/analysis`);
  }

  listClauseLensDocuments(): Promise<{ documents: unknown[] }> {
    return this.request('/api/v1/clauselens/documents');
  }

  getClauseLensDocument(documentId: string): Promise<{ document: unknown }> {
    return this.request(`/api/v1/clauselens/documents/${documentId}`);
  }

  analyzeClauseLensDocument(documentId: string, language: 'en' | 'ml' = 'en'): Promise<unknown> {
    return this.request(`/api/v1/clauselens/documents/${documentId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ language }),
    });
  }

  askClauseLensQuestion(
    documentId: string,
    question: string,
    language: 'en' | 'ml' = 'en'
  ): Promise<unknown> {
    return this.request(`/api/v1/clauselens/documents/${documentId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question, language }),
    });
  }
}
