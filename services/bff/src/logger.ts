import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  name: 'clauseguard-bff',
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.jwt',
      '*.documentText',
      '*.extractedText',
      '*.pages',
      'body.password',
    ],
    censor: '[REDACTED]',
  },
});
