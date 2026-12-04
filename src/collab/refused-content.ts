// What a writer's previous document held before the room refused some of its insertions, read
// beside the same document without them (DOCE-SESSION-3.11).

import {
  applyUpdate,
  createContentIds,
  Doc,
  encodeStateAsUpdate,
  IdSet,
  undoContentIds,
} from '@y/y';
import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** A previous document's content, with and without the insertions the room refused. */
export interface RefusedReading {
  readonly before: ProseMirrorNode;
  readonly without: ProseMirrorNode;
}

const isIdSet = (value: unknown): value is IdSet => value instanceof IdSet;

/**
 * Reads `previous` as `read` reads a room's document, and again with the insertions `refused`
 * names taken back; null when either is not a document or id set, or either cannot be read.
 */
export function readRefused(
  previous: unknown,
  refused: unknown,
  read: (doc: Doc) => ProseMirrorNode | null,
): RefusedReading | null {
  if (!(previous instanceof Doc) || !isIdSet(refused) || refused.isEmpty()) return null;
  const without = new Doc({ gc: false });
  try {
    applyUpdate(without, encodeStateAsUpdate(previous));
    undoContentIds(without, createContentIds(refused));
    const before = read(previous);
    const after = read(without);
    return before && after ? { before, without: after } : null;
  } catch {
    return null;
  } finally {
    without.destroy();
  }
}
