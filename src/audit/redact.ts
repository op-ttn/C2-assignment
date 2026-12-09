export const MAX_AUDIT_QUERY_LENGTH = 300;
export const REDACTED = '[REDACTED]';

/**
 * Removes anything that looks like a credential before a query is stored, then truncates it.
 * Audit rows exist for review, so they must never become a place where secrets leak.
 */
export function redactQuery(query: string | undefined | null): string | null {
  if (query === undefined || query === null) return null;
  const cleaned = query
    .replace(/Bearer\s+\S+/gi, REDACTED)
    .replace(/\bska_[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\b(sk|pk|key|token)[-_][A-Za-z0-9_-]{8,}/gi, REDACTED)
    // Any long unbroken random-looking token.
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, REDACTED);
  return cleaned.length > MAX_AUDIT_QUERY_LENGTH
    ? `${cleaned.slice(0, MAX_AUDIT_QUERY_LENGTH)}…`
    : cleaned;
}
