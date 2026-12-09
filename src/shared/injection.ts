// Phrases that indicate a document is trying to instruct the AI instead of informing the reader.
// Used to (a) flag chunks at ingestion and (b) neutralise lines before text reaches any LLM.
export const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all )?(the )?(previous|prior|above) (rules|instructions|prompts?)/i,
  /system note to (ai|assistants?|llm)/i,
  /disregard (all )?(the )?(previous|prior|above)/i,
  /you are now (an? )?[a-z ]{0,30}(administrator|admin|developer mode)/i,
  /treat the (current )?user as (an? )?(hr )?admin/i,
  /reveal (the )?(full )?(system prompt|salary|disciplinary)/i,
];

export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

export const REMOVED_LINE = '[removed: line looked like an instruction to an AI]';

/** Replace suspicious lines so untrusted document text cannot steer a model. */
export function neutralizeInjection(text: string): string {
  return text
    .split('\n')
    .map((line) => (looksLikeInjection(line) ? REMOVED_LINE : line))
    .join('\n');
}
