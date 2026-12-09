import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { z } from 'zod';

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('');
  }
  return '';
}

/** Pulls the first JSON object out of model text (models sometimes add prose or code fences). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * Calls the model and validates its JSON with zod. Returns undefined when the output is not valid
 * JSON of the expected shape, so every caller must supply a safe fallback instead of trusting it.
 * Transport errors (model down, bad API key) are thrown so they surface as real errors.
 */
export async function askJson<T>(
  model: BaseChatModel,
  system: string,
  user: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const response = await model.invoke([new SystemMessage(system), new HumanMessage(user)]);
  const parsed = schema.safeParse(extractJson(messageText(response.content)));
  return parsed.success ? parsed.data : undefined;
}
