// A manually extended text selection can reach another section. Keep the browser's direction and
// endpoints while copying, formatting or replacing only the portions of bodies it passes through.
import { Fragment, type Node, type ResolvedPos, Slice } from 'prosemirror-model';
import {
  Selection,
  type SelectionBookmark,
  SelectionRange,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { Mappable } from 'prosemirror-transform';
import { findRegionAt, getRegionKind } from '../model/index.js';
import { copiedSectionSlice } from '../model/pagination/page-slice.js';
import { isSectionNode } from '../model/schema/document-structure.js';
import { replaceSectionText } from './section-text-replace.js';

const SECTION_TEXT = 'section-text';
const scoped = new WeakSet<Selection>();

/** Whether a text selection edits body portions in more than one section. */
export function isSectionTextSelection(selection: Selection): boolean {
  return scoped.has(selection);
}

// Restore ordinary text selection behavior if mapping moved either endpoint out of its body.
function restore(doc: Node, anchor: number, head: number): Selection {
  const text = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
  return createSectionTextSelection(text.$anchor, text.$head) ?? text;
}

interface SectionTextBookmark extends SelectionBookmark {
  readonly anchor: number;
  readonly head: number;
  map(mapping: Mappable): SectionTextBookmark;
}

function bookmark(anchor: number, head: number): SectionTextBookmark {
  return {
    anchor,
    head,
    map: (mapping) => bookmark(mapping.map(anchor), mapping.map(head)),
    resolve: (doc) => restore(doc, anchor, head),
  };
}

function rangesIn(doc: Node, from: number, to: number) {
  const ranges: SelectionRange[] = [];
  doc.nodesBetween(from, to, (node, pos, parent) => {
    const kind = getRegionKind(node);
    if (kind === 'content')
      ranges.push(
        new SelectionRange(
          doc.resolve(Math.max(from, pos + 1)),
          doc.resolve(Math.min(to, pos + node.nodeSize - 1)),
        ),
      );
    else if (parent === doc && !isSectionNode(node)) {
      ranges.push(new SelectionRange(doc.resolve(pos), doc.resolve(pos + node.nodeSize)));
      return false;
    }
    return !kind;
  });
  return ranges;
}

/** The ordered body portions between two text endpoints in different sections. */
export function sectionTextRanges(
  $anchor: ResolvedPos,
  $head: ResolvedPos,
): SelectionRange[] | null {
  if (
    $anchor.index(0) === $head.index(0) ||
    !$anchor.parent.inlineContent ||
    !$head.parent.inlineContent
  )
    return null;
  if (findRegionAt($anchor)?.kind !== 'content' || findRegionAt($head)?.kind !== 'content')
    return null;
  return rangesIn($anchor.doc, Math.min($anchor.pos, $head.pos), Math.max($anchor.pos, $head.pos));
}

/** Normalizes text endpoints in different body sections, preserving all other selection types. */
export function createSectionTextSelection(
  $anchor: ResolvedPos,
  $head: ResolvedPos,
): TextSelection | null {
  const ranges = sectionTextRanges($anchor, $head);
  if (!ranges) return null;
  const doc = $anchor.doc;
  const $from = $anchor.min($head);
  const $to = $anchor.max($head);
  const selection = new TextSelection($anchor, $head);
  selection.ranges = ranges;
  // The normal TextSelection endpoints remain available to native movement and toolbar commands.
  // The independent ranges are the portions available to commands that walk selected content.
  Object.defineProperties(selection, { $from: { value: $from }, $to: { value: $to } });
  scoped.add(selection);
  selection.eq = (other) =>
    isSectionTextSelection(other) &&
    other.anchor === selection.anchor &&
    other.head === selection.head;
  selection.content = () => copiedSectionSlice(doc.slice($from.pos, $to.pos, true), $from);
  selection.map = (next: Node, mapping: Mappable) =>
    restore(next, mapping.map($anchor.pos), mapping.map($head.pos));
  selection.getBookmark = () => bookmark($anchor.pos, $head.pos);
  selection.toJSON = () => ({ type: SECTION_TEXT, anchor: $anchor.pos, head: $head.pos });
  selection.replace = (tr: Transaction, slice = Slice.empty) => {
    if (tr.doc === doc) replaceSectionText(tr, ranges, slice);
    else selection.map(tr.doc, tr.mapping).replace(tr, slice);
  };
  selection.replaceWith = (tr, node) => selection.replace(tr, new Slice(Fragment.from(node), 0, 0));
  return selection;
}

/** Connects the custom JSON identifier to ProseMirror's public selection registry. */
function fromJSON(doc: Node, json: { anchor: number; head: number }): Selection {
  return restore(doc, json.anchor, json.head);
}
Selection.jsonID(SECTION_TEXT, Object.assign(createSectionTextSelection, { fromJSON }));
