import {
  type BillingCycle,
  type EnterpriseRole,
  type Role,
  addDaysUtc,
  calculateAnnualizedValue,
  computeContractDeadlines,
  formatIsoDateUtc,
} from '@clauseguard/domain';
import { config } from '../config.js';
import { hashPassword } from '../services/password.js';
import { runMigrations } from './postgres/migrate.js';
import { pool } from './postgres/pool.js';

export const DEMO_DEV_PASSWORD = 'DemoPassword123!';

export const DEMO_ACCOUNTS = [
  {
    email: 'admin@acme-demo.local',
    fullName: 'Demo Enterprise Admin',
    defaultRole: 'ENTERPRISE' as Role,
    orgRole: 'ADMIN' as EnterpriseRole,
    department: 'Operations',
  },
  {
    email: 'legal@acme-demo.local',
    fullName: 'Demo Legal Reviewer',
    defaultRole: 'ENTERPRISE' as Role,
    orgRole: 'LEGAL_REVIEWER' as EnterpriseRole,
    department: 'Legal',
  },
  {
    email: 'finance@acme-demo.local',
    fullName: 'Demo Finance Reviewer',
    defaultRole: 'ENTERPRISE' as Role,
    orgRole: 'FINANCE_REVIEWER' as EnterpriseRole,
    department: 'Finance',
  },
  {
    email: 'owner.engineering@acme-demo.local',
    fullName: 'Demo Engineering Owner',
    defaultRole: 'ENTERPRISE' as Role,
    orgRole: 'DEPARTMENT_OWNER' as EnterpriseRole,
    department: 'Engineering',
  },
  {
    email: 'consumer@clauseguard-demo.local',
    fullName: 'Demo ClauseLens Consumer',
    defaultRole: 'CONSUMER' as Role,
    orgRole: null,
    department: null,
  },
] as const;

export async function seedDevelopmentDatabase(): Promise<{
  organizationId: string;
  accounts: Array<{ email: string; role: string }>;
  contractsCount: number;
}> {
  if (config.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed script in NODE_ENV=production.');
  }

  await runMigrations(pool);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Sample organization (idempotent)
    const orgRes = await client.query<{ id: string }>(
      `INSERT INTO organizations (name, slug)
       VALUES ($1, $2)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      ['Acme Global Demo Corp (SEED)', 'acme-demo-seed']
    );
    const organizationId = orgRes.rows[0]!.id;

    // 2. Demo users & memberships (idempotent)
    const userIds = new Map<string, string>();
    const passwordHash = await hashPassword(DEMO_DEV_PASSWORD);

    for (const acc of DEMO_ACCOUNTS) {
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, full_name, default_role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             default_role = EXCLUDED.default_role
         RETURNING id`,
        [acc.email, passwordHash, acc.fullName, acc.defaultRole]
      );
      const userId = userRes.rows[0]!.id;
      userIds.set(acc.email, userId);

      if (acc.orgRole) {
        await client.query(
          `INSERT INTO organization_memberships (organization_id, user_id, role, department)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (organization_id, user_id) DO UPDATE
           SET role = EXCLUDED.role, department = EXCLUDED.department`,
          [organizationId, userId, acc.orgRole, acc.department]
        );
      }
    }

    const adminId = userIds.get('admin@acme-demo.local')!;
    const legalId = userIds.get('legal@acme-demo.local')!;
    const ownerId = userIds.get('owner.engineering@acme-demo.local')!;

    // 3. Fictional vendors
    const demoVendors = [
      {
        name: 'Northwind Cloud Hosting (Demo)',
        category: 'Cloud Infrastructure',
        contactEmail: 'billing@northwind-demo.example',
        notes: 'Fictional seed vendor for infrastructure hosting demo.',
      },
      {
        name: 'Contoso Analytics Suite (Demo)',
        category: 'SaaS Analytics',
        contactEmail: 'renewals@contoso-demo.example',
        notes: 'Fictional seed vendor for BI and telemetry demo.',
      },
      {
        name: 'Fabrikam Security Audit (Demo)',
        category: 'Security & Compliance',
        contactEmail: 'accounts@fabrikam-demo.example',
        notes: 'Fictional seed vendor for annual security assessments.',
      },
    ];

    const vendorIds = new Map<string, string>();
    for (const v of demoVendors) {
      const vRes = await client.query<{ id: string }>(
        `INSERT INTO vendors (organization_id, name, category, contact_email, status, notes, created_by)
         VALUES ($1, $2, $3, $4, 'ACTIVE', $5, $6)
         ON CONFLICT (organization_id, name) DO UPDATE
         SET category = EXCLUDED.category, contact_email = EXCLUDED.contact_email, notes = EXCLUDED.notes
         RETURNING id`,
        [organizationId, v.name, v.category, v.contactEmail, v.notes, adminId]
      );
      vendorIds.set(v.name, vRes.rows[0]!.id);
    }

    // 4. Fictional contracts with relative dates
    const todayIso = formatIsoDateUtc(new Date());
    const demoContracts: Array<{
      contractNumber: string;
      vendorName: string;
      title: string;
      department: string;
      status: string;
      contractValue: number;
      billingCycle: BillingCycle;
      startOffsetDays: number;
      expiryOffsetDays: number;
      autoRenew: boolean;
      noticePeriodDays: number;
    }> = [
      {
        contractNumber: 'CG-SEED-001',
        vendorName: 'Northwind Cloud Hosting (Demo)',
        title: 'Production Cloud Infrastructure MSA (Seed)',
        department: 'Engineering',
        status: 'ACTIVE',
        contractValue: 48000,
        billingCycle: 'ANNUAL',
        startOffsetDays: -320,
        expiryOffsetDays: 45, // cancellation deadline = today + 15d
        autoRenew: true,
        noticePeriodDays: 30,
      },
      {
        contractNumber: 'CG-SEED-002',
        vendorName: 'Contoso Analytics Suite (Demo)',
        title: 'Enterprise Telemetry & BI Subscription (Seed)',
        department: 'Engineering',
        status: 'IN_REVIEW',
        contractValue: 2500,
        billingCycle: 'MONTHLY',
        startOffsetDays: -290,
        expiryOffsetDays: 75, // cancellation deadline = today + 30d
        autoRenew: true,
        noticePeriodDays: 45,
      },
      {
        contractNumber: 'CG-SEED-003',
        vendorName: 'Fabrikam Security Audit (Demo)',
        title: 'Annual Penetration Testing Retainer (Seed)',
        department: 'Security',
        status: 'ACTIVE',
        contractValue: 18000,
        billingCycle: 'ANNUAL',
        startOffsetDays: -245,
        expiryOffsetDays: 120, // cancellation deadline = today + 60d
        autoRenew: false,
        noticePeriodDays: 60,
      },
    ];

    const contractIds = new Map<string, string>();
    for (const c of demoContracts) {
      const startDate = addDaysUtc(todayIso, c.startOffsetDays);
      const expiryDate = addDaysUtc(todayIso, c.expiryOffsetDays);
      const annualizedValue = calculateAnnualizedValue(c.contractValue, c.billingCycle);
      const { cancellationNoticeDeadline, milestones } = computeContractDeadlines(
        expiryDate,
        c.noticePeriodDays
      );

      const cRes = await client.query<{ id: string }>(
        `INSERT INTO contracts (
           organization_id, vendor_id, title, contract_number, department, status,
           contract_value, currency, billing_cycle, annualized_value,
           start_date, expiry_date, auto_renew, notice_period_days,
           cancellation_notice_deadline, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'USD',$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (organization_id, contract_number) DO UPDATE
         SET title = EXCLUDED.title,
             status = EXCLUDED.status,
             contract_value = EXCLUDED.contract_value,
             annualized_value = EXCLUDED.annualized_value,
             start_date = EXCLUDED.start_date,
             expiry_date = EXCLUDED.expiry_date,
             notice_period_days = EXCLUDED.notice_period_days,
             cancellation_notice_deadline = EXCLUDED.cancellation_notice_deadline
         RETURNING id`,
        [
          organizationId,
          vendorIds.get(c.vendorName)!,
          c.title,
          c.contractNumber,
          c.department,
          c.status,
          c.contractValue,
          c.billingCycle,
          annualizedValue,
          startDate,
          expiryDate,
          c.autoRenew,
          c.noticePeriodDays,
          cancellationNoticeDeadline,
          ownerId,
        ]
      );
      const contractId = cRes.rows[0]!.id;
      contractIds.set(c.contractNumber, contractId);

      for (const m of milestones) {
        await client.query(
          `INSERT INTO renewal_deadlines (organization_id, contract_id, deadline_type, due_date, status)
           VALUES ($1, $2, $3, $4, 'UPCOMING')
           ON CONFLICT (contract_id, deadline_type) DO UPDATE SET due_date = EXCLUDED.due_date`,
          [organizationId, contractId, m.deadlineType, m.dueDate]
        );
      }
    }

    // 5. Seed checklists & pending approvals idempotently
    const reviewContractId = contractIds.get('CG-SEED-002')!;
    const existingChecklist = await client.query(
      'SELECT id FROM clause_review_checklists WHERE contract_id = $1',
      [reviewContractId]
    );
    if (!existingChecklist.rowCount) {
      await client.query(
        `INSERT INTO clause_review_checklists (organization_id, contract_id, clause_category, title, status, assigned_role, notes)
         VALUES
           ($1, $2, 'Auto-Renewal', 'Verify 45-day opt-out notice window and renewal cap', 'PENDING', 'LEGAL_REVIEWER', 'Seed checklist item'),
           ($1, $2, 'Liability Cap', 'Confirm 12-month fee liability cap matches org policy', 'FLAGGED', 'LEGAL_REVIEWER', 'Needs human legal confirmation'),
           ($1, $2, 'Pricing & Billing', 'Confirm monthly invoice schedule and FX terms', 'REVIEWED', 'FINANCE_REVIEWER', 'Verified against budget')`,
        [organizationId, reviewContractId]
      );
    }

    const existingApprovals = await client.query(
      'SELECT id FROM approval_requests WHERE contract_id = $1',
      [reviewContractId]
    );
    if (!existingApprovals.rowCount) {
      await client.query(
        `INSERT INTO approval_requests (organization_id, contract_id, department, required_role, status, requested_by)
         VALUES
           ($1, $2, 'Engineering', 'LEGAL_REVIEWER', 'PENDING', $3),
           ($1, $2, 'Engineering', 'FINANCE_REVIEWER', 'PENDING', $3)`,
        [organizationId, reviewContractId, ownerId]
      );

      await client.query(
        `INSERT INTO notifications (organization_id, user_id, contract_id, type, title, message)
         VALUES ($1, $2, $3, 'APPROVAL_REQUESTED', 'Seed: Legal review pending', 'Contoso Analytics Suite (Seed) awaits human Legal review.')`,
        [organizationId, legalId, reviewContractId]
      );
    }

    await client.query('COMMIT');
    return {
      organizationId,
      accounts: DEMO_ACCOUNTS.map((a) => ({
        email: a.email,
        role: a.orgRole ?? a.defaultRole,
      })),
      contractsCount: demoContracts.length,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const isDirectRun =
  process.argv[1] && process.argv[1].endsWith('seed.ts');

if (isDirectRun) {
  seedDevelopmentDatabase()
    .then((summary) => {
      console.log('Development seed completed:', JSON.stringify(summary, null, 2));
      return pool.end();
    })
    .catch(async (err) => {
      console.error('Seed failed:', err);
      await pool.end();
      process.exit(1);
    });
}
