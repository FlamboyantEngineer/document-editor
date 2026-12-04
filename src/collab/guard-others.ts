// Who may change another writer's pending suggestion (DOCE-COLLAB-7.2): a manager of proposals, or
// a writer who may both edit and decide, who could accept the suggestion and then edit its text
// anyway. Such a writer changes the suggestions the room already holds, each keeping its writer,
// and still names no one else as the writer of a new one.

import type { Mark, Node } from 'prosemirror-model';
import { blockFormatOf } from '../engine/suggested-formatting.js';
import { isString } from '../utils/value-guards.js';
import type { GuardPermissions } from './guard-comments.js';

/** Whether a writer may change, move or extend another writer's pending suggestion. */
export const mayChangeOthersSuggestions = (permissions: GuardPermissions): boolean =>
  permissions.manageProposals === true || (permissions.edit && permissions.decide);

const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);

interface HeldParts {
  /** Suggestion marks by their id. */
  readonly marks: ReadonlyMap<string, readonly Mark[]>;
  /** The suggestion parts blocks carry: their split kind, id and writer, and format records. */
  readonly blocks: ReadonlySet<string>;
}

// The suggestion parts a block carries, each as one key with its writer: its suggested split or
// insertion, and its block format record whole.
function blockParts(node: Node): { key: string; author: unknown }[] {
  const parts: { key: string; author: unknown }[] = [];
  const kind: unknown = node.attrs.suggestionSplitKind;
  const author: unknown = node.attrs.dataAuthor;
  if (isString(kind) && kind)
    parts.push({ key: JSON.stringify([kind, node.attrs.suggestionSplitId, author]), author });
  const record = blockFormatOf(node);
  if (record) parts.push({ key: JSON.stringify(['format', record]), author: record.author });
  return parts;
}

// Each document's suggestion parts, read once: a room's content is read for each change, and the
// content before a change is the one the change before it left.
const indexes = new WeakMap<Node, HeldParts>();

function partsOf(doc: Node): HeldParts {
  const known = indexes.get(doc);
  if (known) return known;
  const marks = new Map<string, Mark[]>();
  const blocks = new Set<string>();
  doc.descendants((node) => {
    for (const part of blockParts(node)) blocks.add(part.key);
    for (const mark of node.marks) {
      if (!SUGGESTION_MARKS.has(mark.type.name)) continue;
      const id = String(mark.attrs.dataId);
      const list = marks.get(id) ?? [];
      if (!list.some((each) => each.eq(mark))) list.push(mark);
      marks.set(id, list);
    }
    return true;
  });
  const parts = { marks, blocks };
  indexes.set(doc, parts);
  return parts;
}

/**
 * Whether a document already holds a suggestion mark equal to this one, its id, writer and record
 * alike: a part of a suggestion the document has, not a new one in that writer's name.
 */
export function holdsSuggestionMark(doc: Node, mark: Mark): boolean {
  return (partsOf(doc).marks.get(String(mark.attrs.dataId)) ?? []).some((each) => each.eq(mark));
}

/**
 * Whether a document already holds every suggestion part of other writers than `actor` a block
 * carries, as a copy of the block would.
 */
export function holdsSuggestedBlock(doc: Node, node: Node, actor: string | null): boolean {
  const { blocks } = partsOf(doc);
  return blockParts(node).every(
    (part) => (actor !== null && part.author === actor) || blocks.has(part.key),
  );
}

/**
 * Whether a document holds the suggestion a mark names by its id under other writers only: a mark
 * in the actor's name joining it would make another writer's suggestion partly theirs.
 */
export function holdsOthersSuggestion(doc: Node, mark: Mark): boolean {
  const held = partsOf(doc).marks.get(String(mark.attrs.dataId)) ?? [];
  return held.length > 0 && !held.some((each) => each.attrs.dataAuthor === mark.attrs.dataAuthor);
}

// What of a suggestion a document holds: how many separate runs of inline content carry a mark
// with its id, in reading order across blocks, so a suggestion split by Enter stays one run, and an
// inline object without the mark, such as a footnote marker inserted in it, does not split it; and
// how much text they hold.
function extentOf(doc: Node, id: string): { runs: number; size: number } {
  let runs = 0;
  let size = 0;
  let inside = false;
  doc.descendants((node) => {
    if (!node.isInline) return true;
    const carries = node.marks.some(
      (mark) => SUGGESTION_MARKS.has(mark.type.name) && String(mark.attrs.dataId) === id,
    );
    if (carries && !inside) runs += 1;
    if (carries) size += node.text?.length ?? 0;
    if (carries || node.isText) inside = carries;
    return false;
  });
  return { runs, size };
}

/**
 * Whether the other writers' suggestions a change extends grow only where they are, by what the
 * change adds (DOCE-COLLAB-7.2): in no more runs than before, so only inside them or right beside
 * them, never as a new run elsewhere; a deletion, which strikes only what its writer chose, over
 * no more text than before, as when a change moves its text; and another suggestion by no more
 * text than the change adds to the document, as typing in it does, so none is laid over text
 * its writer never touched. `grown` holds each extended suggestion's id, true for a deletion.
 */
export function growsInPlace(
  before: Node,
  after: Node,
  grown: ReadonlyMap<string, boolean>,
): boolean {
  const added = Math.max(0, after.content.size - before.content.size);
  return [...grown].every(([id, deletion]) => {
    const was = extentOf(before, id);
    const is = extentOf(after, id);
    return is.runs <= was.runs && is.size <= was.size + (deletion ? 0 : added);
  });
}
