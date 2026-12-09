import { pino } from 'pino';
import { getConfig } from '../config/env.js';

let logger: pino.Logger | undefined;

/** Shared logger. Never log API keys, provider secrets or document text through it. */
export function getLogger(): pino.Logger {
  if (!logger) {
    // Logs go to stderr so they can never corrupt the MCP stdio protocol on stdout.
    logger = pino(
      {
        level: getConfig().logLevel,
        redact: ['req.headers.authorization', 'req.headers["x-api-key"]'],
      },
      pino.destination(2),
    );
  }
  return logger;
}
