// A section is immutable. Only the index of the next whole block and the continuations in front
// of it change as we fill pages. Each page can keep these two values to resume after an edit.
import type { LayoutBlock } from './page-layout.js';

export interface PageCursor {
  readonly blocks: readonly LayoutBlock[];
  start: number;
  head: readonly LayoutBlock[];
}

/** Look ahead through any pending fragments and into the original blocks, in reading order. */
export function peekBlock(cursor: PageCursor, offset = 0): LayoutBlock | undefined {
  const { blocks, start, head } = cursor;
  return offset < head.length ? head[offset] : blocks[start + offset - head.length];
}

/** Consume one block or fragment. A split of a fragment precedes the rest of the original split. */
export function advanceBlock(cursor: PageCursor, tail?: readonly LayoutBlock[]) {
  if (cursor.head.length) cursor.head = cursor.head.slice(1);
  else cursor.start += 1;
  if (tail?.length) cursor.head = cursor.head.length ? tail.concat(cursor.head) : tail;
}
