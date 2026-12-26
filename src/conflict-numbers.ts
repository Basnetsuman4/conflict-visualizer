import type { Chunk } from './merge';

type TextChange = { rangeOffset: number; rangeLength: number; text: string };
type Slot = { id: number; key: string; start: number; end: number; active: boolean; replaced: boolean };

function key(chunk: Chunk): string {
  return JSON.stringify([chunk.current, chunk.incoming, chunk.base]);
}

export class ConflictNumbers {
  private slots: Slot[] = [];
  private next = 1;

  move(changes: readonly TextChange[]): void {
    const ordered = [...changes].sort((left, right) => right.rangeOffset - left.rangeOffset);
    for (const { rangeOffset: start, rangeLength, text } of ordered) {
      const end = start + rangeLength;
      const delta = text.length - rangeLength;
      for (const slot of this.slots) {
        if (end <= slot.start) {
          slot.start += delta;
          slot.end += delta;
        } else if (start < slot.end) {
          if (start <= slot.start && end >= slot.end) slot.replaced = true;
          slot.start = Math.min(start, slot.start);
          slot.end = slot.end >= end ? slot.end + delta : start + text.length;
        }
      }
    }
  }

  assign(chunks: readonly Chunk[]): number[] {
    const matches = chunks.map(chunk => ({ chunk, key: key(chunk), slot: undefined as Slot | undefined }));
    const used = new Set<Slot>();

    const match = (candidate: (slot: Slot, entry: typeof matches[number]) => boolean) => {
      for (const entry of matches) {
        if (entry.slot) continue;
        const available = this.slots.filter(slot => !used.has(slot) && candidate(slot, entry))
          .sort((left, right) => Math.abs(left.start - entry.chunk.start) - Math.abs(right.start - entry.chunk.start));
        if (available[0]) {
          entry.slot = available[0];
          used.add(available[0]);
        }
      }
    };

    match((slot, entry) => slot.active && !slot.replaced && slot.key === entry.key && slot.start === entry.chunk.start);
    match((slot, entry) => slot.active && !slot.replaced && slot.key === entry.key);
    match((slot, entry) => slot.active && !slot.replaced && slot.start === entry.chunk.start && slot.end > entry.chunk.start);
    match((slot, entry) => slot.key === entry.key);

    const current = matches.map(({ chunk, key: chunkKey, slot }) => ({
      id: slot?.id ?? this.next++, key: chunkKey, start: chunk.start, end: chunk.end,
      active: true, replaced: false
    }));
    const retired = this.slots.filter(slot => !used.has(slot)).slice(0, 128)
      .map(slot => ({ ...slot, active: false }));
    this.slots = [...current, ...retired];
    return current.map(slot => slot.id);
  }
}

