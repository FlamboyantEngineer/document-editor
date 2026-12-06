// Text a writer typed in their own pending insertion that the room refused, written again as a new
// pending insertion of theirs once the session reloads the room's content (DOCE-SESSION-3.11,
// DOCE-SUGGESTIONS-2.11). A writer who may only suggest types inside their insertion while another
// reader rejects it: the rejection takes the insertion's formatting with it, so the room reads the
// typed text as plain text from a suggester and refuses it as a conflict. A writer who may edit
// types inside text another writer suggests deleting meanwhile: the deletion spreads to it, and the
// room refuses it as a conflict (DOCE-COLLAB-7.4); their text is written again as they typed it,
// outside the deletion. Nothing they typed is lost.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { RefusedReading } from '../collab/refused-content.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import { mapRoomText } from './room-text-map.js';

const SUGGESTION_MARKS = new Set(['insertion', 'deletion']);

/** One run of refused text: its text block, where it stood without it, its text and marks. */
interface RefusedRun {
  /** Whether it is written again as the writer's suggestion, or as text a writer who edits typed. */
  readonly suggested: boolean;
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
    ? a.node.eq(requireDefined(b?.node, 'b?.node'))
    : a?.node.sameMarkup(requireDefined(b?.node, 'b?.node')));

/** How a piece of refused text is written again: as the writer's suggestion, or as typed. */
type Restore = { readonly suggested: true; readonly id: string } | { readonly suggested: false };

// How a piece of the writer's refused text is written again, or null when it is not: text in their
// own insertion, under its id; plain text of a writer who may only suggest, whose every typed text
// is a suggestion (another reader's acceptance at the same moment can leave it plain), under ''; or
// text of a writer who may edit that holds no insertion, as typed, outside any deletion another
// writer's suggestion spread to it.
function restoreOf(piece: Piece, owner: Owner): Restore | null {
  if (piece.char === null) return null;
  const { marks } = piece.node;
  const mark = marks.find(
    (each) => each.type.name === 'insertion' && each.attrs.dataAuthor === owner.author,
  );
  if (mark) return { suggested: true, id: String(mark.attrs.dataId ?? '') };
  if (marks.some((each) => each.type.name === 'insertion')) return null;
  if (owner.suggestsOnly)
    return marks.some((each) => SUGGESTION_MARKS.has(each.type.name))
      ? null
      : { suggested: true, id: '' };
  return owner.edits ? { suggested: false } : null;
}

// What marks text written again as typed, as an insertion's id marks one written again, so a
// second refusal of it does not write it a third time: its block and its text.
const typedKey = (blockId: string, text: string) => `typed:${blockId}:${text}`;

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
function blockRuns(
  { id, before, without }: { id: string; before: ProseMirrorNode; without: ProseMirrorNode },
  owner: Owner,
) {
  const had = piecesOf(before);
  const kept = piecesOf(without);
  const runs: RefusedRun[] = [];
  let next = 0;
  let offset = 0;
  let run: { suggested: boolean; text: string; marks: readonly Mark[]; offset: number } | null =
    null;
  const close = () => {
    const repeated = run && !run.suggested && owner.restored.has(typedKey(id, run.text));
    if (run?.text && !repeated) runs.push({ blockId: id, ...run });
    run = null;
  };
  for (const piece of had) {
    if (samePiece(piece, kept[next])) {
      close();
      offset += sizeOf(piece);
      next += 1;
      continue;
    }
    const restore = restoreOf(piece, owner);
    if (!restore || (restore.suggested && owner.restored.has(restore.id))) {
      close();
      continue;
    }
    if (run && run.suggested !== restore.suggested) close();
    const marks = piece.node.marks.filter((mark) => !SUGGESTION_MARKS.has(mark.type.name));
    run ??= { suggested: restore.suggested, text: '', marks, offset };
    run.text += piece.char ?? '';
  }
  close();
  return runs;
}

const textblocksById = (doc: ProseMirrorNode) => {
  const blocks = new Map<string, { node: ProseMirrorNode; pos: number }>();
  doc.descendants((node, pos) => {
    const id: unknown = node.attrs.dataId;
    if (node.isTextblock && isString(id) && id && !blocks.has(id)) blocks.set(id, { node, pos });
    return !node.isTextblock;
  });
  return blocks;
};

/** The writer, and what a reload already wrote again for them, which it never repeats. */
interface Owner {
  readonly author: string;
  /** Whether the writer may only suggest, so that all they type is a suggestion. */
  readonly suggestsOnly: boolean;
  /** Whether the writer may edit, so that text they typed outside a suggestion is theirs to write. */
  readonly edits: boolean;
  /** The insertions, and the runs written as typed, that a reload wrote again. */
  readonly restored: ReadonlySet<string>;
}

// The writer's own typed text the room refused, by text block.
function refusedRuns(reading: RefusedReading, owner: Owner): RefusedRun[] {
  const without = textblocksById(reading.without);
  return [...textblocksById(reading.before)].flatMap(([id, { node }]) => {
    const kept = without.get(id);
    return kept && !kept.node.eq(node)
      ? blockRuns({ id, before: node, without: kept.node }, owner)
      : [];
  });
}

// Inserts each run where the room's text block now has its place for it, the last first.
function insertRuns(tr: Transaction, runs: readonly RefusedRun[], reading: RefusedReading): void {
  const room = textblocksById(tr.doc);
  const without = textblocksById(reading.without);
  const placed = runs.flatMap((run) => {
    const block = room.get(run.blockId);
    const was = without.get(run.blockId);
    if (!block || !was) return [];
    const at = block.pos + 1 + mapRoomText(was.node.content, block.node.content).map(run.offset);
    return [{ at, run }];
  });
  for (const { at, run } of placed.toSorted((a, b) => b.at - a.at))
    tr.insert(at, tr.doc.type.schema.text(run.text, run.marks));
}

// The state with the runs written as typed, and what marks them written.
function withTyped(state: EditorState, runs: readonly RefusedRun[], reading: RefusedReading) {
  const typed = runs.filter((run) => !run.suggested);
  if (!typed.length) return { state, added: [] };
  const tr = state.tr;
  insertRuns(tr, typed, reading);
  return {
    state: tr.docChanged ? state.apply(tr) : state,
    added: typed.map((run) => typedKey(run.blockId, run.text)),
  };
}

/** A state with refused typing written again, and what it wrote. */
interface RestoredTyping {
  state: EditorState;
  /** The ids of the insertions made and the keys of the runs written as typed. */
  added: string[];
}

/**
 * The state with the refused runs written again, each where the room's text block now has its
 * place: as a new pending insertion of the writer's, or, for text a writer who may edit typed
 * outside a suggestion, as typed. With it, the ids of the insertions it made and the keys of the
 * runs it wrote as typed, which the caller adds to `owner.restored` once it writes them, so a
 * second refusal of them is not written again. The state itself, with none, when there are no runs
 * or suggest mode refuses them.
 */
export function withRefusedTyping(
  state: EditorState,
  reading: RefusedReading,
  owner: Owner,
): RestoredTyping {
  const runs = refusedRuns(reading, owner);
  const typed = withTyped(state, runs, reading);
  const suggestedRuns = runs.filter((run) => run.suggested);
  if (!suggestedRuns.length) return typed;
  const tr = typed.state.tr;
  insertRuns(tr, suggestedRuns, reading);
  if (!tr.docChanged) return typed;
  const suggested = suggestTransaction(tr, typed.state, { author: owner.author });
  if (!suggested) return typed;
  const restored = typed.state.apply(suggested);
  const had = insertionIds(typed.state.doc, owner.author);
  const added = [...insertionIds(restored.doc, owner.author)].filter((id) => !had.has(id));
  return { state: restored, added: [...typed.added, ...added] };
}
