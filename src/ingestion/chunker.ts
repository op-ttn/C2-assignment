export interface Chunk {
  sectionId: string;
  sectionTitle: string;
  /** e.g. "5. Remote and Hybrid Working > 5.3 Working from Another Location" */
  sectionPath: string;
  headingLevel: number;
  ordinal: number;
  content: string;
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

/**
 * Splits a markdown body into section chunks.
 * Headings at level 2..maxLevel start a new chunk. Deeper headings stay inside their chunk.
 * The "# Title" line is skipped and headings inside code fences are ignored.
 */
export function chunkMarkdown(body: string, maxLevel: 2 | 3 = 3): Chunk[] {
  const chunks: Chunk[] = [];
  const usedIds = new Set<string>();
  let h2: string | undefined;
  let current: { title: string; path: string; level: number; lines: string[] } | undefined;
  let inFence = false;

  const flush = () => {
    if (!current) return;
    const content = current.lines.join('\n').trim();
    if (content) {
      let id = slugify(current.title);
      for (let n = 2; usedIds.has(id); n++) id = `${slugify(current.title)}-${n}`;
      usedIds.add(id);
      chunks.push({
        sectionId: id,
        sectionTitle: current.title,
        sectionPath: current.path,
        headingLevel: current.level,
        ordinal: chunks.length,
        content,
      });
    }
    current = undefined;
  };

  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);

    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      if (level === 1) continue; // document title
      if (level <= maxLevel) {
        flush();
        if (level === 2) h2 = title;
        const path = level === 3 && h2 ? `${h2} > ${title}` : title;
        current = { title, path, level, lines: [] };
        continue;
      }
    }
    current?.lines.push(line);
  }
  flush();
  return chunks;
}

/** Text that is embedded: heading context helps retrieval, the stored content stays clean. */
export function embeddingInput(
  docTitle: string,
  chunk: Pick<Chunk, 'sectionPath' | 'content'>,
): string {
  return `${docTitle} > ${chunk.sectionPath}\n${chunk.content}`;
}
