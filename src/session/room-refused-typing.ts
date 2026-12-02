// Text a writer typed in their own pending insertion that the room refused, written again as a new
// pending insertion of theirs once the session reloads the room's content (DOCE-SESSION-3.11,
// DOCE-SUGGESTIONS-2.11). A writer who may only suggest types inside their insertion while another
// reader rejects it: the rejection takes the insertion's formatting with it, so the room reads the
// typed text as plain text from a suggester and refuses it as a conflict. Nothing they typed is lost.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { RefusedReading } from '../collab/refused-content.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { mapRoomText } from './room-text-map.js';

const SUGGESTION_MARKS = new Set(['insertion', 'deletion']);

/** One run of refused text: its text block, where it stood without it, its text and marks. */
interface RefusedRun {
  readonly blockId: string;
  /** Where the run stood in the block's content without the refused insertions. */
  readonly offset: number;
  readonly text: string;
  readonly marks: readonly Mark[];
}

/** One piece of a text block's content: a character of a text, or a node that is not text. */
interface Piece {
  readonly node: ProseMirrorNode;
  readonly char: string | null;
}

function piecesOf(block: ProseMirrorNode): Piece[] {
  const pieces: Piece[] = [];
  block.forEach((node) => {
    if (!node.isText) pieces.push({ node, char: null });
    else for (const char of node.text ?? '') pieces.push({ node, char });
  });
  return pieces;
}

const sizeOf = (piece: Piece) => (piece.char === null ? piece.node.nodeSize : piece.char.length);

const samePiece = (a: Piece | undefined, b: Piece | undefined) =>
  Boolean(a && b) &&
  a?.char === b?.char &&
  (a?.char === null
    ? a.node.eq(b?.node as ProseMirrorNode)
    : a?.node.sameMarkup(b?.node as ProseMirrorNode));

// The id of the writer's own insertion a piece of text belongs to, '' for plain text of a writer
// who may only suggest, whose every typed text is a suggestion (another reader's acceptance at the
// same moment can leave it plain), or null.
function ownInsertion(piece: Piece, owner: Owner): string | null {
  if (piece.char === null) return null;
  const { marks } = piece.node;
  const mark = marks.find(
    (each) => each.type.name === 'insertion' && each.attrs.dataAuthor === owner.author,
  );
  if (mark) return String(mark.attrs.dataId ?? '');
  const plain = !marks.some((each) => SUGGESTION_MARKS.has(each.type.name));
  return plain && owner.suggestsOnly ? '' : null;
}

// The ids of a writer's insertions in a document.
function insertionIds(doc: ProseMirrorNode, author: string): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    for (const mark of node.marks)
      if (mark.type.name === 'insertion' && mark.attrs.dataAuthor === author)
        ids.add(String(mark.attrs.dataId ?? ''));
    return true;
  });
  return ids;
}

// The runs of `before`'s content that `without` lacks and the writer had typed as their own
// insertion, by where they stood in `without`.
function blockRuns(before: ProseMirrorNode, without: ProseMirrorNode, owner: Owner) {
  const id = before.attrs.dataId as string;
  const had = piecesOf(before);
  const kept = piecesOf(without);
  const runs: RefusedRun[] = [];
  let next = 0;
  let offset = 0;
  let run: { text: string; marks: readonly Mark[]; offset: number } | null = null;
  const close = () => {
    if (run?.text) runs.push({ blockId: id, ...run });
    run = null;
  };
  for (const piece of had) {
    if (samePiece(piece, kept[next])) {
      close();
      offset += sizeOf(piece);
      next += 1;
      continue;
    }
    const insertion = ownInsertion(piece, owner);
    if (insertion === null || owner.restored.has(insertion)) {
      close();
      continue;
    }
    const marks = piece.node.marks.filter((mark) => !SUGGESTION_MARKS.has(mark.type.name));
    run ??= { text: '', marks, offset };
    run.text += piece.char ?? '';
  }
  close();
  return runs;
}

const textblocksById = (doc: ProseMirrorNode) => {
  const blocks = new Map<string, { node: ProseMirrorNode; pos: number }>();
  doc.descendants((node, pos) => {
    const id: unknown = node.attrs.dataId;
    if (node.isTextblock && typeof id === 'string' && id && !blocks.has(id))
      blocks.set(id, { node, pos });
    return !node.isTextblock;
  });
  return blocks;
};

/** The writer, and the insertions a reload already wrote again for them, which it never repeats. */
interface Owner {
  readonly author: string;
  /** Whether the writer may only suggest, so that all they type is a suggestion. */
  readonly suggestsOnly: boolean;
  readonly restored: ReadonlySet<string>;
}

// The writer's own typed text the room refused, by text block.
function refusedRuns(reading: RefusedReading, owner: Owner): RefusedRun[] {
  const without = textblocksById(reading.without);
  return [...textblocksById(reading.before)].flatMap(([id, { node }]) => {
    const kept = without.get(id);
    return kept && !kept.node.eq(node) ? blockRuns(node, kept.node, owner) : [];
  });
}

/**
 * The state with the refused runs written again as a new pending insertion of the writer's, each
 * where the room's text block now has its place, and the ids of the insertions it made, which the
 * caller adds to `owner.restored` once it writes them, so a second refusal of them is not written
 * again. The state itself, with none, when there are no runs or suggest mode refuses them.
 */
export function withRefusedTyping(
  state: EditorState,
  reading: RefusedReading,
  owner: Owner,
): { state: EditorState; added: string[] } {
  const unchanged = { state, added: [] };
  const runs = refusedRuns(reading, owner);
  if (!runs.length) return unchanged;
  const room = textblocksById(state.doc);
  const without = textblocksById(reading.without);
  const tr = state.tr;
  const placed = runs.flatMap((run) => {
    const block = room.get(run.blockId);
    const was = without.get(run.blockId);
    if (!block || !was) return [];
    const at = block.pos + 1 + mapRoomText(was.node.content, block.node.content).map(run.offset);
    return [{ at, run }];
  });
  for (const { at, run } of placed.toSorted((a, b) => b.at - a.at))
    tr.insert(at, state.schema.text(run.text, run.marks));
  if (!tr.docChanged) return unchanged;
  const suggested = suggestTransaction(tr, state, { author: owner.author });
  if (!suggested) return unchanged;
  const restored = state.apply(suggested);
  const had = insertionIds(state.doc, owner.author);
  const added = [...insertionIds(restored.doc, owner.author)].filter((id) => !had.has(id));
  return { state: restored, added };
}
