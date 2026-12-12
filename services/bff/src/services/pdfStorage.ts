import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import type { ExtractionStatus } from '@clauseguard/domain';
import { config } from '../config.js';
import { AppError } from '../errors.js';

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');

export function assertValidPdfBuffer(buffer: Buffer): void {
  if (buffer.length < 8 || !buffer.subarray(0, 5).equals(PDF_MAGIC)) {
    throw new AppError(
      400,
      'INVALID_PDF_FILE',
      'Uploaded file is not a valid PDF document (missing %PDF- signature).'
    );
  }
}

export async function saveProtectedPdf(
  scope: 'enterprise' | 'clauselens',
  buffer: Buffer
): Promise<string> {
  assertValidPdfBuffer(buffer);
  const fileKey = `${scope}/${crypto.randomUUID()}.pdf`;
  const targetPath = resolveSafeStoragePath(fileKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, buffer);
  return fileKey;
}

export function resolveSafeStoragePath(storageKey: string): string {
  const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(config.PDF_STORAGE_DIR, normalized);
  const rootWithSep = config.PDF_STORAGE_DIR.endsWith(path.sep)
    ? config.PDF_STORAGE_DIR
    : `${config.PDF_STORAGE_DIR}${path.sep}`;
  if (!resolved.startsWith(rootWithSep)) {
    throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid storage key path');
  }
  return resolved;
}

export async function readProtectedPdf(storageKey: string): Promise<Buffer> {
  const filePath = resolveSafeStoragePath(storageKey);
  try {
    return await fs.readFile(filePath);
  } catch {
    throw new AppError(404, 'PDF_NOT_FOUND', 'Stored PDF document could not be found');
  }
}

export async function deleteProtectedPdfQuietly(storageKey: string): Promise<void> {
  try {
    const filePath = resolveSafeStoragePath(storageKey);
    await fs.unlink(filePath);
  } catch {
    // Best-effort cleanup
  }
}

export async function extractPdfPages(buffer: Buffer): Promise<{
  pageCount: number;
  pages: Array<{ pageNumber: number; text: string }>;
  extractionStatus: ExtractionStatus;
  extractionError: string | null;
}> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    try {
      const { totalPages, text } = await extractText(pdf, { mergePages: false });
      const pageList = Array.isArray(text) ? text : [String(text || '')];
      return {
        pageCount: totalPages,
        pages: pageList.map((pageText, idx) => ({
          pageNumber: idx + 1,
          text: String(pageText || '').trim(),
        })),
        extractionStatus: 'EXTRACTED',
        extractionError: null,
      };
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (err) {
    return {
      pageCount: 0,
      pages: [],
      extractionStatus: 'FAILED',
      extractionError: err instanceof Error ? err.message : 'PDF parsing failed',
    };
  }
}
