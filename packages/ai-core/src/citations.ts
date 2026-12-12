import type { DocumentPageInput } from './types.js';

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^a-z0-9%$€£₹₹.\s/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CitationVerificationResult {
  citationVerified: boolean;
  citationWarning: string | null;
}

/**
 * Verifies that a cited excerpt actually appears on the referenced page number.
 * Rejects/flags fabricated page numbers or unsupported quotes.
 */
export function verifyCitationAgainstPages(
  pages: DocumentPageInput[],
  pageNumber: number,
  excerpt: string
): CitationVerificationResult {
  const page = pages.find((p) => p.pageNumber === pageNumber);
  if (!page) {
    return {
      citationVerified: false,
      citationWarning: `Cited page ${pageNumber} does not exist in extracted document (1..${pages.length}).`,
    };
  }

  const normExcerpt = normalizeText(excerpt);
  const normPage = normalizeText(page.text);

  if (!normExcerpt || normExcerpt.length < 8) {
    return {
      citationVerified: false,
      citationWarning: 'Supporting excerpt is missing or too short to verify.',
    };
  }

  if (normPage.includes(normExcerpt)) {
    return { citationVerified: true, citationWarning: null };
  }

  // Fallback: check if at least a 5-word contiguous window from the excerpt exists on that page
  const words = normExcerpt.split(' ').filter(Boolean);
  if (words.length >= 5) {
    for (let i = 0; i <= words.length - 5; i++) {
      const windowPhrase = words.slice(i, i + 5).join(' ');
      if (normPage.includes(windowPhrase)) {
        return { citationVerified: true, citationWarning: null };
      }
    }
  }

  return {
    citationVerified: false,
    citationWarning: `Cited excerpt could not be matched against extracted text on page ${pageNumber}.`,
  };
}
