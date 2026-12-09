import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import matter from 'gray-matter';
import { z } from 'zod';
import { DOC_TEAMS } from '../shared/types.js';

const frontMatterSchema = z.object({
  title: z.string().min(1),
  doc_id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'doc_id must be lowercase letters, digits and dashes'),
  team: z.enum(DOC_TEAMS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  version: z.string().regex(/^\d+(\.\d+)*$/, 'version must look like 2.0'),
  status: z.string().min(1),
  confidentiality: z.string().optional(),
});

export type DocMeta = z.infer<typeof frontMatterSchema>;

export interface ParsedDoc {
  meta: DocMeta;
  body: string;
  sourcePath: string;
  /** SHA-256 of the raw file; used to skip unchanged documents. */
  fileHash: string;
}

/**
 * Front matter here is flat "key: value" lines. A tiny parser keeps every value a string, so
 * "version: 3.0" stays "3.0" and "date: 2026-01-05" is not turned into a Date by YAML.
 */
function parseFlatFrontMatter(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of source.split('\n')) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line.trim());
    if (match?.[1] !== undefined) out[match[1]] = (match[2] ?? '').trim();
  }
  return out;
}

export function parseDocText(raw: string, sourcePath: string): ParsedDoc {
  const file = matter(raw, { engines: { yaml: { parse: parseFlatFrontMatter } } });
  const result = frontMatterSchema.safeParse(file.data);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid front matter in ${sourcePath}: ${details}`);
  }
  return {
    meta: result.data,
    body: file.content,
    sourcePath,
    fileHash: createHash('sha256').update(raw).digest('hex'),
  };
}

export function parseDocFile(filePath: string): ParsedDoc {
  return parseDocText(readFileSync(filePath, 'utf8'), filePath);
}

/** Numeric dotted-version comparison: "2.0" > "1.0", "2.10" > "2.9". */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
