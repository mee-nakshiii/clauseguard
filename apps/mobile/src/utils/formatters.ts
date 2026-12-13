export function formatMoney(amount: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case 'ADMIN':
      return 'Administrator';
    case 'LEGAL_REVIEWER':
      return 'Legal Reviewer';
    case 'FINANCE_REVIEWER':
      return 'Finance Reviewer';
    case 'DEPARTMENT_OWNER':
      return 'Department Owner';
    case 'CONSUMER':
      return 'Consumer';
    default:
      return role.replace(/_/g, ' ');
  }
}

export function formatContractStatus(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Draft';
    case 'IN_REVIEW':
      return 'In Review';
    case 'ACTIVE':
      return 'Active';
    case 'EXPIRED':
      return 'Expired';
    case 'TERMINATED':
      return 'Terminated';
    default:
      return status;
  }
}

export function formatDeadlineType(type: string): string {
  switch (type) {
    case 'NOTICE_60D':
      return '60-Day Notice Reminder';
    case 'NOTICE_30D':
      return '30-Day Notice Reminder';
    case 'NOTICE_15D':
      return '15-Day Notice Reminder';
    case 'CANCELLATION_DEADLINE':
      return 'Cancellation Cutoff';
    case 'EXPIRY_DATE':
      return 'Contract Expiry';
    default:
      return type;
  }
}

export function daysUntilUtc(isoDate: string): number {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const parts = isoDate.split('-').map(Number);
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return Math.round((Date.UTC(y, m - 1, d) - todayUtc) / 86_400_000);
}
