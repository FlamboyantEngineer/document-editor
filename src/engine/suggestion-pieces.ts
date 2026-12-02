// The parts of suggestions a document holds, where they occur: its insertion and deletion marks,
// its suggested formatting and its suggested blocks. They are found again for each version of the
// document from the parts each node holds with its descendants, kept by node at positions within
// it, so a typed letter reads only the nodes on the way to the one it changed and moves the parts
// after it, rather than walking the document (DOCE-COMMENTS-3.7).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { previousVersion } from './child-sums.js';
import type { SuggestedFormat } from './format-change-marks.js';
import { type BreakChange, breakOf } from './suggested-breaks.js';
import { formatPartsOf } from './suggested-formatting.js';

/** An object a part adds or deletes without text: an inline object, or a block holding no text. */
export interface PieceObject {
  readonly change: 'insert' | 'delete';
  readonly node: ProseMirrorNode;
}

/** One part of a suggestion where it occurs: a mark on a run of inline content, or a block. */
export interface Piece {
  readonly key: string;
  readonly dataId: string | null;
  readonly thread: string | null;
  readonly author: string | null;
  readonly from: number;
  readonly to: number;
  readonly inserted: string;
  readonly deleted: string;
  readonly formatted?: boolean;
  /** What its formatting change does to each type (DOCE-COMMENTS-2.49). */
  readonly formats?: readonly SuggestedFormat[];
  /** What the part adds or deletes that is not text (DOCE-COMMENTS-2.48). */
  readonly objects?: readonly PieceObject[];
  /** For a suggested block's own part, whether it is suggested inserted or deleted. */
  readonly block?: 'insertion' | 'deletion';
  /** For a suggested paragraph break's part, whether it adds the break or takes it away. */
  readonly break?: BreakChange;
}

/** A string attribute's value, or null for none or an empty one. */
export const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** The key of a part: its own id, or, for a part that has none, the thread it is discussed in. */
export function keyOf(dataId: string | null, thread: string | null): string | null {
  if (dataId) return `id:${dataId}`;
  return thread ? `thread:${thread}` : null;
}

const REVIEW_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion']);

// Whether a block holds inline content a suggestion inserts or deletes, which shows as its text.
function holdsSuggestedInline(node: ProseMirrorNode): boolean {
  let found = false;
  node.descendants((child) => {
    found ||= child.isInline && child.marks.some((mark) => REVIEW_MARKS.has(mark.type.name));
    return !found && !child.isInline;
  });
  return found;
}

// The object a suggested block is, when nothing in it shows as the suggestion's text: an empty
// paragraph, or a block whose content no mark of the suggestion's covers.
function blockObject(node: ProseMirrorNode, kind: unknown): readonly PieceObject[] | undefined {
  if (holdsSuggestedInline(node)) return undefined;
  return [{ change: kind === 'insertion' ? 'insert' : 'delete', node }];
}

/** Where a node is, with no text yet. */
interface Range {
  readonly from: number;
  readonly to: number;
  readonly inserted: '';
  readonly deleted: '';
}

// Adds the parts an inline node's insertion and deletion marks make: its text, or, for an inline
// object with none of its own, such as a footnote marker or a picture, the object.
function addMarkPieces(node: ProseMirrorNode, range: Range, pieces: Piece[]) {
  const { insertion, deletion } = node.type.schema.marks;
  for (const mark of node.marks) {
    if (mark.type !== insertion && mark.type !== deletion) continue;
    const dataId = text(mark.attrs.dataId);
    const thread = text(mark.attrs.commentId);
    const key = keyOf(dataId, thread);
    if (!key) continue;
    const value = node.text ?? '';
    const inserting = mark.type === insertion;
    const author = text(mark.attrs.dataAuthor);
    const objects: readonly PieceObject[] = [{ change: inserting ? 'insert' : 'delete', node }];
    pieces.push({
      key,
      dataId,
      thread,
      author,
      ...range,
      inserted: inserting ? value : '',
      deleted: inserting ? '' : value,
      ...(node.isText ? {} : { objects }),
    });
  }
}

// Adds the parts a node holds itself, at `pos`: its block's, its formatting's, and an inline node's
// marks. Returns whether its children can hold more.
function addOwnPieces(node: ProseMirrorNode, pos: number, pieces: Piece[]): boolean {
  const block = text(node.attrs.suggestionSplitId);
  const kind: unknown = node.attrs.suggestionSplitKind;
  const range: Range = { from: pos, to: pos + node.nodeSize, inserted: '', deleted: '' };
  if (kind && block) {
    // An inserted block is the suggester's own; a block suggested for deletion is its writer's.
    const author = kind === 'insertion' ? text(node.attrs.dataAuthor) : null;
    const objects = blockObject(node, kind);
    pieces.push({
      key: `id:${block}`,
      dataId: block,
      thread: null,
      author,
      ...range,
      block: kind === 'insertion' ? 'insertion' : 'deletion',
      ...(objects ? { objects } : {}),
    });
  }
  const pending = breakOf(node);
  if (pending) {
    const at = { from: pos, to: pos + 1, inserted: '', deleted: '' };
    const { id, author, change } = pending;
    pieces.push({ key: `id:${id}`, dataId: id, thread: null, author, ...at, break: change });
  }
  for (const part of formatPartsOf(node)) {
    const key = keyOf(part.dataId, part.thread);
    if (key) pieces.push({ key, ...part, ...range, formatted: true });
  }
  if (!node.isInline) return true;
  addMarkPieces(node, range, pieces);
  return false;
}

const NONE: readonly Piece[] = Object.freeze([]);

const moved = (piece: Piece, by: number): Piece => ({
  ...piece,
  from: piece.from + by,
  to: piece.to + by,
});

// The parts a node and its descendants hold, in reading order, at positions from the node's start,
// kept while the node lives.
const subtreePieces = new WeakMap<ProseMirrorNode, readonly Piece[]>();

// The parts each child of a node holds with its descendants, at positions from that child's
// start, kept while the node lives, so its next version takes those of the children it shares.
const childPieces = new WeakMap<ProseMirrorNode, readonly (readonly Piece[])[]>();

// How many children `now` shares with `then` at its start, and at its end.
function sharedEnds(now: readonly ProseMirrorNode[], then: readonly ProseMirrorNode[]) {
  let start = 0;
  let end = now.length;
  let endBefore = then.length;
  const shared = Math.min(end, endBefore);
  while (start < shared && now[start] === then[start]) start += 1;
  while (end > start && endBefore > start && now[end - 1] === then[endBefore - 1]) {
    end -= 1;
    endBefore -= 1;
  }
  return { start, end, endBefore };
}

/**
 * The parts each child of `node` holds. The children it shares with `replaced`, the version
 * before, at its start and its end keep theirs, and a single changed child is compared with the
 * child it replaced in turn, so a typed letter reads only the nodes on the way to it.
 */
function piecesByChild(
  node: ProseMirrorNode,
  replaced: ProseMirrorNode | null,
): readonly (readonly Piece[])[] {
  const kept = childPieces.get(node);
  if (kept) return kept;
  // The children as arrays, compared without a walk.
  const now = node.content.content;
  const then = replaced?.content.content ?? [];
  const before = replaced ? childPieces.get(replaced) : undefined;
  let byChild: readonly (readonly Piece[])[];
  if (before) {
    const { start, end, endBefore } = sharedEnds(now, then);
    const single = end - start === 1 && endBefore - start === 1 ? (then[start] ?? null) : null;
    const changed = now.slice(start, end).map((child) => piecesOfSubtree(child, single));
    byChild = [...before.slice(0, start), ...changed, ...before.slice(endBefore)];
  } else {
    byChild = now.map((child) => piecesOfSubtree(child, null));
  }
  childPieces.set(node, byChild);
  return byChild;
}

function piecesOfSubtree(
  node: ProseMirrorNode,
  replaced: ProseMirrorNode | null,
): readonly Piece[] {
  let pieces = subtreePieces.get(node);
  if (pieces) return pieces;
  const found: Piece[] = [];
  if (addOwnPieces(node, 0, found)) addPiecesIn({ node, replaced }, 1, found);
  pieces = found.length ? found : NONE;
  subtreePieces.set(node, pieces);
  return pieces;
}

/** A node, and the version of it before, to compare its children with. */
interface Versions {
  readonly node: ProseMirrorNode;
  readonly replaced: ProseMirrorNode | null;
}

// Adds the parts a node's children and their descendants hold, from `start`, its content's start.
function addPiecesIn({ node, replaced }: Versions, start: number, found: Piece[]) {
  const byChild = piecesByChild(node, replaced);
  const children = node.content.content;
  let offset = start;
  for (const [index, pieces] of byChild.entries()) {
    for (const piece of pieces) found.push(moved(piece, offset));
    offset += children[index]?.nodeSize ?? 0;
  }
}

// The documents asked for lately, which their next versions are compared with: the editor's
// document and its paged projection are asked for in turn.
const recent: ProseMirrorNode[] = [];

/** The parts of suggestions a document holds, in reading order. */
export function piecesOf(doc: ProseMirrorNode): readonly Piece[] {
  const found: Piece[] = [];
  addPiecesIn({ node: doc, replaced: previousVersion(recent, doc) }, 0, found);
  return found;
}

/**
 * The parts a pending split or join copied into its inserted blocks (`markBlocksCopied`): a part of
 * another suggestion, inside a block the split inserts, whose suggestion the split's struck block
 * holds too. While the split is pending the struck block is where that suggestion is read; the
 * copies are decided with it.
 */
export function copiedPieces(pieces: readonly Piece[]): ReadonlySet<Piece> {
  const struck = new Set<string>();
  const inserted: { piece: Piece; split: string }[] = [];
  const open: Piece[] = [];
  for (const piece of pieces) {
    while (open.length && (open.at(-1)?.to ?? 0) <= piece.from) open.pop();
    if (piece.block) {
      open.push(piece);
      continue;
    }
    const holder = open.at(-1);
    if (!holder?.dataId || piece.formatted || piece.dataId === holder.dataId) continue;
    if (holder.block === 'deletion') struck.add(`${holder.dataId}\n${piece.key}`);
    else inserted.push({ piece, split: holder.dataId });
  }
  return new Set(
    inserted
      .filter(({ piece, split }) => struck.has(`${split}\n${piece.key}`))
      .map(({ piece }) => piece),
  );
}
