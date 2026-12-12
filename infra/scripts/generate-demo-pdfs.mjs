import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Generates a valid multi-page PDF 1.4 buffer with selectable ASCII text per page
 * so unpdf extracts exact page numbers deterministically without extra dependencies.
 */
function createMultiPagePdf(pages) {
  const objects = [];
  // 1: Catalog, 2: Pages, 3: Font
  const fontObjNum = 3;
  const pageObjNums = [];
  let nextObjNum = 4;

  for (let i = 0; i < pages.length; i++) {
    const pageObjNum = nextObjNum++;
    const contentObjNum = nextObjNum++;
    pageObjNums.push({ pageObjNum, contentObjNum, lines: pages[i] });
  }

  objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums
    .map((p) => `${p.pageObjNum} 0 R`)
    .join(' ')}] /Count ${pages.length} >>\nendobj\n`;
  objects[fontObjNum] =
    `${fontObjNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;

  for (const p of pageObjNums) {
    const ops = ['BT', '/F1 11 Tf', '54 740 Td', '15 TL'];
    for (let idx = 0; idx < p.lines.length; idx++) {
      const escaped = String(p.lines[idx])
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
      if (idx === 0) {
        ops.push(`(${escaped}) Tj`);
      } else {
        ops.push(`T* (${escaped}) Tj`);
      }
    }
    ops.push('ET');
    const streamContent = `${ops.join('\n')}\n`;

    objects[p.pageObjNum] =
      `${p.pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${p.contentObjNum} 0 R /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> >>\nendobj\n`;
    objects[p.contentObjNum] =
      `${p.contentObjNum} 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'ascii')} >>\nstream\n${streamContent}endstream\nendobj\n`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'ascii');
    pdf += objects[i];
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

const DEMO_DOCS = [
  {
    filename: '01-northwind-software-vendor-agreement.pdf',
    pages: [
      [
        'FICTIONAL DEMO DOCUMENT - FOR HACKATHON TESTING ONLY',
        'SOFTWARE SUBSCRIPTION & VENDOR AGREEMENT (Page 1 of 2)',
        'Vendor: Northwind Software Solutions LLC (Fictional)',
        'Customer: Acme Global Demo Corp (Fictional)',
        'Contract Number: NW-2026-8841 | Effective Start Date: 2026-01-15',
        'Initial Term Expiry Date: 2027-01-14 | Annual Subscription Fee: USD 48,000',
        '',
        'Section 1. Payment Obligations:',
        'Customer shall pay USD 48,000 annually within 30 days of invoice receipt.',
        'Late payments accrue interest at 1.5% per month until settled in full.',
      ],
      [
        'SOFTWARE SUBSCRIPTION & VENDOR AGREEMENT (Page 2 of 2)',
        'Section 2. Automatic Renewal & Cancellation Notice Period:',
        'This Agreement shall automatically renew for successive 12-month periods unless',
        'Customer delivers written notice of non-renewal at least 45 days prior to the',
        'Expiry Date (2027-01-14). Renewal pricing may increase by up to 8% annually.',
        '',
        'Section 3. Early Termination & Liability:',
        'Customer may not terminate for convenience during an active annual term.',
        'Prepaid fees are non-refundable except for uncured material breach by Vendor.',
        'Vendor aggregate liability is capped at fees paid during the prior 12 months.',
      ],
    ],
  },
  {
    filename: '02-contoso-cloud-services-agreement.pdf',
    pages: [
      [
        'FICTIONAL DEMO DOCUMENT - FOR HACKATHON TESTING ONLY',
        'CLOUD INFRASTRUCTURE SERVICES AGREEMENT (Page 1 of 2)',
        'Provider: Contoso Cloud Platforms Inc. (Fictional)',
        'Customer: Acme Global Demo Corp (Fictional)',
        'Term: 2026-03-01 to 2027-02-28 | Monthly Fee: USD 3,200 (USD 38,400/yr)',
        '',
        'Section 4. Data Privacy & Subprocessors:',
        'Provider may transfer telemetry and operational logs to global subprocessors',
        'listed on its portal, with 15 days notice via webpage update rather than email.',
        'Security incident notification shall be provided within 72 hours of confirmation.',
      ],
      [
        'CLOUD INFRASTRUCTURE SERVICES AGREEMENT (Page 2 of 2)',
        'Section 5. Limitation of Liability & Indemnification:',
        'Provider total liability for any claim, including data loss, is strictly capped',
        'at three (3) months of service fees paid prior to the incident.',
        'Customer indemnifies Provider for all third-party claims arising from Customer data.',
        '',
        'Section 6. Suspension, Notice & Ambiguous SLA Remedies:',
        'Provider may suspend access immediately for suspected billing disputes over 10 days.',
        'Cancellation requires 60 days prior written notice before Expiry Date.',
        'Service Level uptime remedies are at Provider sole discretion without defined credits.',
      ],
    ],
  },
  {
    filename: '03-kaveri-demo-bank-loan-agreement.pdf',
    pages: [
      [
        'FICTIONAL DEMO DOCUMENT - CONSUMER SAMPLE FOR CLAUSELENS TESTING ONLY',
        'PERSONAL SECURED TERM LOAN AGREEMENT (Page 1 of 2)',
        'Lender: Kaveri Demo Cooperative Bank Ltd. (Fictional)',
        'Borrower: Ananya Nair (Fictional Consumer)',
        'Principal Loan Amount: INR 1,500,000 | Tenure: 60 Months',
        '',
        'Clause 2. Variable Interest Rate & Processing Fees:',
        'Initial interest rate is 11.25% per annum, subject to unilateral quarterly reset',
        'by the Lender based on internal benchmark changes without prior borrower consent.',
        'Non-refundable processing fee of 2.5% and documentation fee of INR 12,500 apply.',
      ],
      [
        'PERSONAL SECURED TERM LOAN AGREEMENT (Page 2 of 2)',
        'Clause 5. Collateral, Property Lien & Repossession:',
        'Borrower creates an exclusive first-charge mortgage and lien over residential',
        'property Parcel #402-B (Fictional Address) as continuing collateral security.',
        'Upon 15 days payment default, Lender may initiate collateral enforcement and',
        'accelerate the entire remaining principal balance immediately.',
        '',
        'Clause 7. Prepayment Penalty, Auto-Debit & Personal Data Consent:',
        'Early foreclosure carries a 4% prepayment penalty on outstanding principal.',
        'Borrower grants irrevocable NACH auto-debit mandate and authorizes Lender to share',
        'personal credit, location, and contact records with affiliated marketing partners.',
      ],
    ],
  },
];

async function main() {
  const outDir = path.resolve(process.cwd(), 'demo', 'pdfs');
  await fs.mkdir(outDir, { recursive: true });

  for (const doc of DEMO_DOCS) {
    const buf = createMultiPagePdf(doc.pages);
    const outPath = path.join(outDir, doc.filename);
    await fs.writeFile(outPath, buf);
    console.log(`Generated ${outPath} (${buf.length} bytes, ${doc.pages.length} pages)`);
  }
}

main().catch((err) => {
  console.error('Failed to generate demo PDFs:', err);
  process.exit(1);
});
