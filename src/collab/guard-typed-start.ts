// Text a writer types right before another writer's suggestion at the start of a block, where the
// editor's typed text takes the marks of the text after it, as a format change's: the suggestion
// then starts at the typed text, which is the writer's own insertion, as text typed at its end
// grows it there (DOCE-COLLAB-7.2).

import type { Node } from 'prosemirror-model';
import type { RelativeJSON } from './guard-items.js';
import type { GuardPositions } from './guard-positions.js';

/**
 * Whether a suggestion's held start (`start`, a relative position) lies after `from` past text
 * only `actor`'s pending insertion holds, in the same block: the suggestion grew back over it.
 */
export function startsAtTyped(
  { content, positions }: { content: Node; positions: GuardPositions },
  { start, from, to }: { start: RelativeJSON | null; from: number; to: number },
  actor: string | null,
): boolean {
  if (actor === null) return false;
  for (let pos = from; pos < to; pos += 1) {
    if (positions.isAt(start, pos)) return pos > from;
    const node = content.resolve(pos).parent.isTextblock ? content.nodeAt(pos) : null;
    const typed = node?.marks.some(
      (mark) => mark.type.name === 'insertion' && mark.attrs.dataAuthor === actor,
    );
    if (!node?.isInline || !typed) return false;
  }
  return false;
}
