export type Choice = 'current' | 'incoming' | 'both';
export type Chunk = {
  current: string; incoming: string; base?: string; start: number; end: number;
};
export type Merge = { parts: Array<string | Chunk>; chunks: Chunk[]; malformed: boolean };
export type ConflictRange = { id: number; start: number; end: number };

export function parseMerge(source: string, width = 7): Merge {
  const parts: Merge['parts'] = [];
  const chunks: Chunk[] = [];
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const is = (line: string, marker: string) =>
    line.startsWith(marker.repeat(width)) && /^[ \t\r\n]|^$/.test(line.slice(width));
  let section: 'current' | 'incoming' | 'base' | undefined;
  let chunk: Chunk = { current: '', incoming: '', start: 0, end: 0 };
  let plain = '';
  let malformed = false;
  let offset = 0;

  for (const line of lines) {
    const start = offset;
    offset += line.length;
    if (is(line, '<')) {
      if (section) { malformed = true; break; }
      parts.push(plain);
      plain = '';
      chunk = { current: '', incoming: '', start, end: offset };
      section = 'current';
    } else if (section === 'current' && is(line, '|')) {
      chunk.base = '';
      section = 'base';
    } else if ((section === 'current' || section === 'base') && is(line, '=')) {
      section = 'incoming';
    } else if (section === 'incoming' && is(line, '>')) {
      chunk.end = offset;
      parts.push(chunk);
      chunks.push(chunk);
      section = undefined;
    } else if (section) {
      chunk[section] = (chunk[section] ?? '') + line;
    } else {
      if (is(line, '|') || is(line, '=') || is(line, '>')) malformed = true;
      plain += line;
    }
  }
  parts.push(plain);
  return { parts, chunks, malformed: malformed || Boolean(section) };
}

export function accept(chunk: Chunk, choice: Choice): string {
  return choice === 'both' ? chunk.current + chunk.incoming : chunk[choice];
}

export function finalSource(merge: Merge, ids: readonly number[] = []): { source: string; ranges: ConflictRange[] } {
  const ranges: ConflictRange[] = [];
  let source = '';
  for (const part of merge.parts) {
    if (typeof part === 'string') {
      source += part;
    } else {
      const start = source.length;
      source += part.current;
      ranges.push({ id: ids[ranges.length] ?? ranges.length + 1, start, end: source.length });
    }
  }
  return { source, ranges };
}

