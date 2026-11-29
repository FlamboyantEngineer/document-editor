// The body's disjoint ranges cover every page_content, leaving the section, page and other regions
// outside the selection. Layout and history can recreate this scope directly on a new document.
import { Fragment, type Node, Slice } from 'prosemirror-model';
import {
  type Command,
  Selection,
  type SelectionBookmark,
  SelectionRange,
  type Transaction,
} from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { documentRegions, type RegionKind } from '../model/index.js';

const BODY: ReadonlySet<RegionKind> = new Set(['content']);
const BODY_SCOPE = Symbol('document-body');
const SELECTION_ID = 'document-body';

/** A Select All selection over the content regions of a sectioned document. */
export interface BodySelection extends Selection {
  readonly [BODY_SCOPE]: true;
}

/** Whether a selection takes the bodies of every page, including a single page. */
export function isBodySelection(selection: Selection): selection is BodySelection {
  return BODY_SCOPE in selection;
}

/** Replaces the body selection with a paragraph or hard line break in its first section. */
export function replaceBodyWithBreak(hardLineBreak: boolean): Command {
  return (state, dispatch) => {
    if (!isBodySelection(state.selection)) return false;
    const paragraph = state.schema.nodes.paragraph;
    const br = state.schema.nodes.hard_break;
    if (!paragraph || (hardLineBreak && !br)) return false;
    if (dispatch) {
      const blocks = hardLineBreak
        ? Fragment.from(paragraph.create(null, br?.create()))
        : Fragment.fromArray([paragraph.create(), paragraph.create()]);
      dispatch(state.tr.replaceSelection(new Slice(blocks, 0, 0)).scrollIntoView());
    }
    return true;
  };
}

function restoreBody(doc: Node): Selection {
  return createBodySelection(doc) ?? Selection.atStart(doc);
}

const bookmark: SelectionBookmark = { map: () => bookmark, resolve: restoreBody };
const replacements = new WeakMap<
  Transaction,
  { slice: Slice; steps: number; standalone: boolean }
>();

/** Whether any part of the transaction replaced a document's selected bodies. */
export function replacedBodySelection(tr: Transaction): boolean {
  return replacements.has(tr);
}

/** The slice a transaction replaced just the body selection with, for replay on its canonical doc. */
export function bodyReplacement(tr: Transaction): Slice | undefined {
  const change = replacements.get(tr);
  return change?.standalone && change.steps === tr.steps.length ? change.slice : undefined;
}

// Fit an open or inline paste in a new paragraph, confined to a body so fitting cannot join sections.
// A closed block paste already valid in a body can be placed there as it was copied.
function replacementBlocks(body: Node, empty: Fragment, slice: Slice): Fragment {
  if (!slice.size) return empty;
  if (!slice.openStart && !slice.openEnd && body.type.validContent(slice.content))
    return slice.content;
  return new Transform(body.copy(empty)).replaceRange(1, 1, slice).doc.content;
}

// An inline edit in an existing paragraph keeps its identity and can be expressed as a tracked
// text change. A closed block paste brings its own block attributes.
function replaceBody(
  tr: Transaction,
  range: SelectionRange,
  replacement: {
    blocks: Fragment;
    keepParagraph: boolean;
  },
) {
  const { blocks, keepParagraph } = replacement;
  const body = range.$from.parent;
  const old = body.firstChild;
  const next = blocks.firstChild;
  if (
    keepParagraph &&
    body.childCount === 1 &&
    blocks.childCount === 1 &&
    old?.type.name === 'paragraph' &&
    next?.type === old.type
  ) {
    if (!old.content.eq(next.content))
      tr.replaceWith(range.$from.pos + 1, range.$to.pos - 1, next.content);
  } else if (!body.content.eq(blocks)) tr.replaceWith(range.$from.pos, range.$to.pos, blocks);
}

function replaceBodies(ranges: readonly SelectionRange[], tr: Transaction, slice: Slice) {
  const first = ranges[0];
  if (!first) return;
  if (first.$from.doc !== tr.doc) {
    createBodySelection(tr.doc)?.replace(tr, slice);
    return;
  }
  const startingSteps = tr.steps.length;
  const empty = Fragment.from(tr.doc.type.schema.node('paragraph'));
  const blocks = replacementBlocks(first.$from.parent, empty, slice);
  // From the end so each earlier body is still at its original position. Exact bounds preserve
  // each region's own attributes, even when a body is a table, an atom or already empty.
  const inline = !slice.size || slice.openStart > 0 || slice.content.firstChild?.isInline === true;
  for (let index = ranges.length - 1; index >= 0; index--) {
    const range = ranges[index];
    if (!range) continue;
    replaceBody(tr, range, {
      blocks: index === 0 ? blocks : empty,
      keepParagraph: index > 0 || inline,
    });
  }
  const end = first.$from.pos + blocks.size;
  tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
  replacements.set(tr, { slice, steps: tr.steps.length, standalone: startingSteps === 0 });
}

/** Selects the complete body of each page, or returns null for a document without page bodies. */
export function createBodySelection(doc: Node): BodySelection | null {
  const ranges = documentRegions(doc, BODY).map(
    ({ node, pos }) =>
      new SelectionRange(doc.resolve(pos + 1), doc.resolve(pos + node.nodeSize - 1)),
  );
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) return null;
  const { $from, $to } = first;
  const selection: BodySelection = {
    [BODY_SCOPE]: true,
    ranges,
    $from,
    $to,
    from: $from.pos,
    to: $to.pos,
    $anchor: $from,
    $head: last.$to,
    anchor: $from.pos,
    head: last.$to.pos,
    empty: ranges.every((range) => range.$from.pos === range.$to.pos),
    visible: false,
    eq: (other) =>
      isBodySelection(other) &&
      ranges.length === other.ranges.length &&
      ranges.every(
        (range, i) =>
          range.$from.pos === other.ranges[i]?.$from.pos &&
          range.$to.pos === other.ranges[i]?.$to.pos,
      ),
    map: restoreBody,
    content: () =>
      new Slice(
        Fragment.fromArray(ranges.flatMap((range) => range.$from.parent.content.content)),
        0,
        0,
      ),
    replace: (tr, content = Slice.empty) => replaceBodies(ranges, tr, content),
    replaceWith: (tr, node) => replaceBodies(ranges, tr, new Slice(Fragment.from(node), 0, 0)),
    getBookmark: () => bookmark,
    toJSON: () => ({ type: SELECTION_ID }),
  };
  // Keep the public Selection identity for hosts that inspect editor state. Only this value's
  // prototype changes; the state library's own constructors and selection types stay independent.
  Object.setPrototypeOf(selection, Selection.prototype);
  return selection;
}

Selection.jsonID(SELECTION_ID, Object.assign(createBodySelection, { fromJSON: restoreBody }));
