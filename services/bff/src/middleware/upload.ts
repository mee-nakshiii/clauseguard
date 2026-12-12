import multer from 'multer';
import { config } from '../config.js';
import { AppError } from '../errors.js';

export const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_PDF_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const isPdfMime =
      file.mimetype === 'application/pdf' || file.mimetype === 'application/x-pdf';
    const hasPdfExt = file.originalname.toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !hasPdfExt) {
      cb(new AppError(400, 'INVALID_FILE_TYPE', 'Only PDF files are permitted.'));
      return;
    }
    cb(null, true);
  },
});
