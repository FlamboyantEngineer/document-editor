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
import type { RoomReload } from '../host/session-adapters.js';

/** A previous document's content, with and without the insertions the room refused. */
export interface RefusedReading {
  readonly before: ProseMirrorNode;
  readonly without: ProseMirrorNode;
}

const isIdSet = (value: unknown): value is IdSet => value instanceof IdSet;

/**
 * Reads a reload's previous document as `read` reads a room's document, and again with the
 * insertions the room refused taken back; null when the reload names no refused insertions, when
 * its previous document is not a shared document or its refused insertions not an id set, or
 * when either cannot be read.
 */
export function readRefused(
  { previous, refused }: RoomReload,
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
