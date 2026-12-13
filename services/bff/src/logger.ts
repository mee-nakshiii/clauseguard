import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  name: 'clauseguard-bff',
  base: {
    service: 'clauseguard-bff',
  },
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.jwt',
      '*.apiKey',
      '*.secret',
      '*.prompt',
      '*.documentText',
      '*.extractedText',
      '*.rawText',
      '*.originalText',
      '*.excerpt',
      '*.pages',
      'body.password',
    ],
    censor: '[REDACTED]',
  },
});
