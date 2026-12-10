// Suggested blocks: a block split as Enter does, suggested as a paragraph break the block after it
// records, and whole blocks inserted (DOCE-SUGGESTIONS-1.4).

import { Fragment, type Mark, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { isMissing } from '../utils/value-guards.js';
import { isStoredElement } from './element-id-counts.js';
import { noteCopiedStep } from './provenance.js';
import { breakRecord, ownBreakTyping } from './suggested-breaks.js';
import { blockBeforeFormatChange, blockFormatOf } from './suggested-formatting.js';
import { hasKindAttrs } from './suggested-objects.js';
import { inlineRuns, markInserted, type Suggesting } from './suggestions.js';

// Content without the element ids its elements hold, which the element ids plugin gives afresh.
function withoutIds(content: Fragment): Fragment {
  let changed = false;
  const children: ProseMirrorNode[] = [];
  content.forEach((child) => {
    const inner = child.isText ? child.content : withoutIds(child.content);
    const named = !child.isText && isStoredElement(child) && child.attrs.dataId !== null;
    const next =
      named || inner !== child.content
        ? child.type.create(
            named ? { ...child.attrs, dataId: null } : child.attrs,
            inner,
            child.marks,
          )
        : child;
    changed ||= next !== child;
    children.push(next);
  });
  return changed ? Fragment.fromArray(children) : content;
}

/**
 * A copy of a block suggested as an insertion, without the ids of the original and of the elements
 * in it: the block it copies, struck where it is, keeps them until the suggestion is decided, so a
 * section moved past another while suggesting leaves the struck section as it was (DOCE-COLLAB-7.2).
 */
export function insertedBlock(
  suggesting: Suggesting,
  node: ProseMirrorNode,
  { id, content = node.content }: { id: string; content?: Fragment },
): ProseMirrorNode {
  const attrs = {
    ...node.attrs,
    dataId: null,
    dataAuthor: suggesting.author,
    splitPartIndex: null,
    suggestionSplitKind: 'insertion',
    suggestionSplitId: id,
  };
  return node.type.create(attrs, withoutIds(content), node.marks);
}

/** Whether a block is the writer's own suggested insertion. */
export const isOwnInserted = (node: ProseMirrorNode, author: string | null) =>
  node.attrs.suggestionSplitKind === 'insertion' && node.attrs.dataAuthor === author;

/**
 * Whether inline content is the writer's own inserted text, which goes outright when they delete
 * it, holding no other suggestion: a split's copy of another writer's, or another writer's
 * suggested formatting of it.
 */
export const isOwnInsertedText = (marks: readonly Mark[], author: string | null) =>
  marks.some((mark) => mark.type.name === 'insertion') &&
  marks.every((mark) =>
    mark.type.name === 'insertion'
      ? mark.attrs.dataAuthor === author
      : !['deletion', 'format_change'].includes(mark.type.name) ||
        (mark.type.name === 'format_change' && mark.attrs.dataAuthor === author),
  );

/** Marks the inline content of every block in a range as inserted. */
export function markBlocksInserted(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  id: string,
) {
  for (const run of inlineRuns(suggesting.tr.doc, from, to)) {
    markInserted(suggesting, [run.from, run.to], id);
  }
}

// Splits the writer's own suggested block outright, as Enter does: both parts stay blocks of its
// suggestion, so one decision keeps or removes them together.
function splitOwnBlock(suggesting: Suggesting, pos: number, after: ProseMirrorNode): number {
  const source = suggesting.tr.doc.resolve(pos).parent;
  const model = hasKindAttrs(after) ? after : source;
  const id = String(source.attrs.suggestionSplitId);
  const { attrs } = insertedBlock(suggesting, model.type.create(model.attrs), { id });
  suggesting.tr.split(pos, 1, [{ type: model.type, attrs }]);
  return pos + 2;
}

/**
 * Suggests splitting a text block at a position, as Enter does: the block is split for real, and
 * the block after the break records the suggested break (`suggestionBreak`), so the text is never
 * copied; rejecting it joins the two blocks again (DOCE-SUGGESTIONS-1.4). The writer's own
 * suggested block splits outright (`splitOwnBlock`). Returns the caret's position, or null when it
 * cannot be suggested, as anywhere in a block suggested whole, which a split would decide or nest.
 */
export function suggestSplit(suggesting: Suggesting, pos: number, slice: Slice): number | null {
  const { tr } = suggesting;
  const source = tr.doc.resolve(pos).parent;
  const after = slice.content.lastChild;
  if (!source.isTextblock || !after || !isMissing(source.attrs.splitPartIndex)) return null;
  if (source.attrs.suggestionSplitKind)
    return isOwnInserted(source, suggesting.author) ? splitOwnBlock(suggesting, pos, after) : null;
  if (!('suggestionBreak' in source.attrs) || !('suggestionBreak' in after.attrs)) return null;
  const id = ownBreakTyping(source, suggesting) ?? suggesting.newId();
  const record = breakRecord('insert', id, suggesting.author);
  const { type, attrs: kept } = newBlockFormat(source, after, suggesting.author);
  // The second block is a new element, by its writer, as after a split made directly.
  const attrs = {
    ...kept,
    dataId: null,
    dataAuthor: suggesting.author,
    splitPartIndex: null,
    suggestionBreak: record,
  };
  // The split moves text into the new block; it writes none (`noteCopiedStep`).
  noteCopiedStep(tr);
  tr.split(pos, 1, [{ type, attrs }]);
  return pos + 2;
}

/**
 * The type and attributes of the block a split suggests. Another writer's pending format change
 * is theirs to decide, so the new block takes no record of it: a block the command gives the
 * source's type takes the type and attributes from before that change.
 */
function newBlockFormat(source: ProseMirrorNode, after: ProseMirrorNode, author: string | null) {
  const record = blockFormatOf(source);
  if (!record || record.author === author) return { type: after.type, attrs: after.attrs };
  const before = after.type === source.type ? blockBeforeFormatChange(source) : null;
  const { type, attrs } = before && 'suggestionBreak' in before.attrs ? before : after;
  return { type, attrs: { ...attrs, suggestionFormat: null } };
}

/** Suggests inserting whole blocks at a block boundary. Null when one cannot record it. */
export function suggestBlocks(suggesting: Suggesting, pos: number, slice: Slice): number | null {
  if (slice.openStart || slice.openEnd) return null;
  const blocks: ProseMirrorNode[] = [];
  const id = suggesting.newId();
  let recordable = true;
  slice.content.forEach((node) => {
    if (!hasKindAttrs(node)) recordable = false;
    else blocks.push(insertedBlock(suggesting, node, { id }));
  });
  if (!recordable || !blocks.length) return null;
  const size = blocks.reduce((sum, node) => sum + node.nodeSize, 0);
  suggesting.tr.insert(pos, blocks);
  markBlocksInserted(suggesting, [pos, pos + size], id);
  return pos + size;
}

/** Whether a step splits one text block, as Enter does. */
export const isSplit = (slice: Slice) =>
  slice.openStart === 1 &&
  slice.openEnd === 1 &&
  slice.content.childCount === 2 &&
  slice.content.size === 4;

/**
 * The blocks a change puts in place of an empty text block, less the empty text block of its type
 * that fitting them in its holder may lead with, as a list item that must open with a paragraph
 * takes one before a table: the empty block itself stays, so the filler would be a second one.
 */
export function withoutFiller(slice: Slice, empty: ProseMirrorNode | null): Slice {
  const first = slice.content.firstChild;
  const filler =
    slice.openStart === 0 &&
    slice.content.childCount > 1 &&
    first?.type === empty?.type &&
    first?.isTextblock &&
    first.content.size === 0;
  return filler && first ? new Slice(slice.content.cut(first.nodeSize), 0, slice.openEnd) : slice;
}
