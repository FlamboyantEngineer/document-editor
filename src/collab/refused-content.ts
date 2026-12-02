// What a writer's previous document held before the room refused some of its insertions, read
// beside the same document without them (DOCE-SESSION-3.11).

import * as Y from '@y/y';
import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** A previous document's content, with and without the insertions the room refused. */
export interface RefusedReading {
  readonly before: ProseMirrorNode;
  readonly without: ProseMirrorNode;
}

const isIdSet = (value: unknown): value is Y.IdSet => value instanceof Y.IdSet;

/**
 * Reads `previous` as `read` reads a room's document, and again with the insertions `refused`
 * names taken back; null when either is not a document or id set, or either cannot be read.
 */
export function readRefused(
  previous: unknown,
  refused: unknown,
  read: (doc: Y.Doc) => ProseMirrorNode | null,
): RefusedReading | null {
  if (!(previous instanceof Y.Doc) || !isIdSet(refused) || refused.isEmpty()) return null;
  const without = new Y.Doc({ gc: false });
  try {
    Y.applyUpdate(without, Y.encodeStateAsUpdate(previous));
    Y.undoContentIds(without, Y.createContentIds(refused));
    const before = read(previous);
    const after = read(without);
    return before && after ? { before, without: after } : null;
  } catch {
    return null;
  } finally {
    without.destroy();
  }
}
