// A block that does not fit on a page is split into fragments, one per page, each a node of the
// block's own type marked as a part. Joining puts the fragments back into one whole block, so the
// stored document and the editing document never hold pages' parts. Each splittable type has a rule.
// Joins are steps on a transform, so positions in the fragments map onto the whole block.

import {
  Fragment,
  type Node as ProseMirrorNode,
  type NodeType,
  type Schema,
  Slice,
} from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { type Fields, isMissing, isString } from '../../utils/value-guards.js';
import {
  type FacingBlocks,
  matchFragmentParts,
  partsOfJoin,
  rememberJoinedParts,
} from './fragment-parts.js';
import { mirrorPageMove } from './page-moves.js';
import { leadingHeaderRows, projectedHeaderRows } from './table-headers.js';

type Attrs = Fields;

/** How one node type's fragments are recognised and joined. */
export interface FragmentRule {
  /** The attribute values of a whole block; a node holding any other value is a fragment. */
  readonly whole: Readonly<Attrs>;
  /** Whether `next` continues `previous`; by default, both are the same split element. */
  continues?: (previous: ProseMirrorNode, next: ProseMirrorNode) => boolean;
  /**
   * Joins the fragment that starts at `pos` into the block that ends there, by steps on the
   * transform; by default their content joins. The joined block takes the rule's whole attributes.
   */
  join?: (tr: Transform, pos: number, rules: FragmentRules) => void;
}

/** Fragment rules by node type name. */
export type FragmentRules = Readonly<Record<string, FragmentRule>>;

const PART = { splitPartIndex: null } as const;
const codeWhole = { codeBlockContinued: false, codeLineContinued: false, codeGutterDigits: null };

function ruleFor(rules: FragmentRules, name: string): FragmentRule | undefined {
  return Object.hasOwn(rules, name) ? rules[name] : undefined;
}

/** Whether a node is a fragment of a split block under the rules. */
export function isFragment(node: ProseMirrorNode, rules: FragmentRules = FRAGMENT_RULES): boolean {
  const rule = ruleFor(rules, node.type.name);
  if (!rule) return false;
  return Object.entries(rule.whole).some(([name, value]) => (node.attrs[name] ?? null) !== value);
}

function continuesWithParts(
  { previous, next }: FacingBlocks,
  rules: FragmentRules,
  parts?: ReturnType<typeof partsOfJoin>,
): boolean {
  const rule = ruleFor(rules, next.type.name);
  if (!rule || previous.type !== next.type) return false;
  if (rule.continues) return isFragment(next, rules) && rule.continues(previous, next);
  if (!parts?.has(next) && !isFragment(previous, rules) && !isFragment(next, rules)) return false;
  return matchFragmentParts({ previous, next }, parts);
}

/** Whether `next` is the fragment that follows `previous`. */
export function isContinuedFragment(
  previous: ProseMirrorNode,
  next: ProseMirrorNode,
  rules: FragmentRules = FRAGMENT_RULES,
): boolean {
  return continuesWithParts({ previous, next }, rules);
}

// Gives the node at `pos` its rule's whole attributes.
function wholeAttrs(
  tr: Transform,
  { pos, node }: { readonly pos: number; readonly node: ProseMirrorNode },
  rules: FragmentRules,
): void {
  const rule = ruleFor(rules, node.type.name);
  if (!rule) return;
  for (const [name, value] of Object.entries(rule.whole)) {
    if ((node.attrs[name] ?? null) !== value) tr.setNodeAttribute(pos, name, value);
  }
}

/** Gives the node at `pos` its rule's whole attributes, so a fragment becomes a whole block. */
export function makeWhole(tr: Transform, pos: number, rules: FragmentRules = FRAGMENT_RULES): void {
  const node = tr.doc.nodeAt(pos);
  if (node) wholeAttrs(tr, { pos, node }, rules);
}

/** Joins the fragment that starts at `pos` into the block that ends there, by its type's rule. */
export function joinAt(tr: Transform, pos: number, rules: FragmentRules = FRAGMENT_RULES): void {
  const { nodeBefore: previous, nodeAfter: next } = tr.doc.resolve(pos);
  if (!previous) return;
  const start = pos - previous.nodeSize;
  const steps = tr.steps.length;
  const rule = ruleFor(rules, previous.type.name);
  if (rule?.join) rule.join(tr, pos, rules);
  else tr.join(pos);
  makeWhole(tr, start, rules);
  if (next?.type !== previous.type || rule?.continues) return;
  const joined = tr.doc.nodeAt(start);
  // The two blocks must have become one, even if a custom join added content.
  const end = tr.mapping.slice(steps).map(pos + next.nodeSize, -1);
  if (joined?.type === previous.type && start + joined.nodeSize === end) {
    rememberJoinedParts(tr, joined, { previous, next });
  }
}

/** Sibling blocks in a transform's document: where the first starts, and the blocks before joins. */
export interface BlockRun {
  readonly from: number;
  readonly blocks: readonly ProseMirrorNode[];
}

/**
 * Joins each run of fragments among sibling blocks in the transform's document; a fragment whose
 * other parts are missing becomes whole.
 */
export function joinBlocks(
  tr: Transform,
  { from, blocks }: BlockRun,
  rules: FragmentRules = FRAGMENT_RULES,
): void {
  // Where the next block starts, carried through the steps each block takes, so no block is looked
  // up again among its siblings.
  let next = from;
  let previous: ProseMirrorNode | undefined;
  for (const block of blocks) {
    const steps = tr.steps.length;
    if (previous && isContinuedFragment(previous, block, rules)) joinAt(tr, next, rules);
    else wholeAttrs(tr, { pos: next, node: block }, rules);
    next = tr.mapping.slice(steps).map(next + block.nodeSize);
    previous = block;
  }
}

// A node type that holds the blocks, for the transform that joins them: the document, or for
// blocks that only go inside another, such as list items, one that holds them.
function containerFor(blocks: readonly ProseMirrorNode[], { schema }: NodeType): ProseMirrorNode {
  const content = Fragment.from([...blocks]);
  const types = [schema.topNodeType, ...Object.values(schema.nodes)];
  const type = types.find((each) => each.validContent(content)) ?? schema.topNodeType;
  // It only holds the blocks being joined: an embed's required source, the one such, stays empty.
  return type.create({ source: '' }, content);
}

/**
 * Blocks in order with every run of fragments joined into its whole block; a fragment whose other
 * parts are missing becomes whole on its own.
 */
export function joinFragments(
  blocks: readonly ProseMirrorNode[],
  rules: FragmentRules = FRAGMENT_RULES,
): ProseMirrorNode[] {
  const [first] = blocks;
  if (!first) return [];
  const tr = new Transform(containerFor(blocks, first.type));
  joinBlocks(tr, { from: 0, blocks }, rules);
  // A copy: callers own the blocks they get back.
  return [...tr.doc.children];
}

// After two containers join at `pos`, their facing children meet one position inside.
function joinFacingChildren(tr: Transform, inner: number, rules: FragmentRules) {
  const $inner = tr.doc.resolve(inner);
  const { nodeBefore: previous, nodeAfter: next } = $inner;
  if (previous && next && continuesWithParts({ previous, next }, rules, partsOfJoin(tr))) {
    joinAt(tr, inner, rules);
  }
}

function joinContainers(tr: Transform, pos: number, rules: FragmentRules) {
  tr.join(pos);
  joinFacingChildren(tr, pos - 1, rules);
}

/**
 * Whether a node is the empty paragraph a split leaves where a fragment has nothing of its own: at
 * the start of a list item's continuation, or in a column with no block on that side. The split
 * marks it (`continuationPlaceholder`), so an empty paragraph of the document is never taken
 * for one.
 */
export function isContinuationPlaceholder(node: ProseMirrorNode | null | undefined): boolean {
  return (
    node?.type.name === 'paragraph' &&
    node.content.size === 0 &&
    node.attrs.continuationPlaceholder === true
  );
}

/** The empty paragraph a split leaves where a fragment has nothing of its own, marked as such. */
export function continuationPlaceholder(schema: Schema): ProseMirrorNode | null {
  return schema.nodes.paragraph?.create({ continuationPlaceholder: true }) ?? null;
}

function joinListItems(tr: Transform, pos: number, rules: FragmentRules) {
  tr.join(pos);
  const inner = pos - 1;
  const placeholder = tr.doc.nodeAt(inner);
  if (isContinuationPlaceholder(placeholder) && placeholder) {
    tr.delete(inner, inner + placeholder.nodeSize);
  }
  joinFacingChildren(tr, inner, rules);
}

// A column holding only the empty paragraph a layout section's split leaves where it had nothing.
function holdsOnlyPlaceholder(column: ProseMirrorNode): boolean {
  return column.childCount === 1 && isContinuationPlaceholder(column.firstChild);
}

// The later column stays in place as a placeholder until the later section is removed. Pairing
// its removal with the insertion recovers positions in the moved content in both directions.
function moveColumnContent(
  tr: Transform,
  { from, target }: { readonly from: number; readonly target: number },
  column: ProseMirrorNode,
) {
  const placeholder = continuationPlaceholder(column.type.schema);
  if (!placeholder) return;
  const remove = tr.steps.length;
  tr.replaceWith(from + 1, from + column.nodeSize - 1, placeholder);
  const before = tr.doc.nodeAt(target);
  if (!before) return;
  const end = target + before.nodeSize - 1;
  const isPlaceholder = holdsOnlyPlaceholder(before);
  tr.replaceWith(isPlaceholder ? target + 1 : end, end, column.content);
  mirrorPageMove(tr, remove);
  return isPlaceholder ? null : end;
}

function joinLayoutSections(tr: Transform, pos: number, rules: FragmentRules) {
  const { nodeBefore: previous, nodeAfter: next } = tr.doc.resolve(pos);
  if (!previous || !next) return;
  const start = pos - previous.nodeSize;
  let columnPos = start + 1;
  next.children.forEach((extra, index) => {
    const left = tr.doc.nodeAt(start);
    if (!left) return;
    const right = tr.doc.resolve(start + left.nodeSize + 1);
    const from = right.posAtIndex(index);
    const missing = index >= left.childCount;
    // With no corresponding column, add a placeholder column to receive the content.
    const added = missing
      ? extra.type.create(extra.attrs, continuationPlaceholder(extra.type.schema), extra.marks)
      : null;
    if (added) tr.insert(columnPos, added);
    if (!holdsOnlyPlaceholder(extra) || missing) {
      const seam = moveColumnContent(
        tr,
        { from: from + (added?.nodeSize ?? 0), target: columnPos },
        extra,
      );
      if (!isMissing(seam)) joinFacingChildren(tr, seam, rules);
    }
    columnPos += tr.doc.nodeAt(columnPos)?.nodeSize ?? 0;
  });
  const left = tr.doc.nodeAt(start);
  if (!left) return;
  const rightPos = start + left.nodeSize;
  const right = tr.doc.nodeAt(rightPos);
  if (right) tr.delete(rightPos, rightPos + right.nodeSize);
}

// How much of the continuation was appended by the split. A part pasted as HTML has no count,
// which the DOM does not hold: its header must match, and a captioned part must have repeated its
// caption as well.
function repeatedHeaderSize(
  previous: ProseMirrorNode,
  next: ProseMirrorNode,
  legacyRepeats: boolean,
): number {
  const count = projectedHeaderRows(next);
  if (count !== null) return rowSize(next.children.slice(0, count));
  if (!legacyRepeats) return 0;
  const header = previous.children.slice(0, leadingHeaderRows(previous));
  const matches = header.every((row, index) => {
    const copy = next.maybeChild(index);
    return copy && row.eq(copy);
  });
  return matches ? rowSize(header) : 0;
}

const rowSize = (rows: readonly ProseMirrorNode[]) =>
  rows.reduce((sum, row) => sum + row.nodeSize, 0);

// A table's continuation may repeat its header rows; the whole table keeps them once.
function joinTables(tr: Transform, pos: number) {
  const $pos = tr.doc.resolve(pos);
  const { nodeBefore: previous, nodeAfter: next } = $pos;
  if (!previous || !next) return;
  const size = repeatedHeaderSize(previous, next, true);
  tr.join(pos);
  if (size) tr.delete(pos - 1, pos - 1 + size);
}

// A table with its caption joins as its tables join: the caption a later part repeats goes, and
// the later table's rows join the first's, through the boundary between the two, in one step.
function joinTableFigures(tr: Transform, pos: number, rules: FragmentRules) {
  const { nodeBefore: previous, nodeAfter: next } = tr.doc.resolve(pos);
  const first = previous?.lastChild;
  const repeated = next?.firstChild;
  const later = next?.lastChild;
  if (!previous || !first || !repeated || !later || next.childCount !== 2) return;
  const size = repeatedHeaderSize(first, later, isString(repeated.attrs.continuedText));
  // Inside the first table after its rows, to inside the later one before its rows.
  tr.step(new ReplaceStep(pos - 2, pos + 2 + repeated.nodeSize, Slice.empty));
  if (size) tr.delete(pos - 2, pos - 2 + size);
  makeWhole(tr, pos - previous.nodeSize + 1 + (previous.firstChild?.nodeSize ?? 0), rules);
}

// A code block with its caption joins as its code blocks join: the caption a later part repeats
// goes, and the later code joins the first's, through the boundary between the two, with the line
// break the split dropped, in one step.
function joinCodeFigures(tr: Transform, pos: number, rules: FragmentRules) {
  const { nodeBefore: previous, nodeAfter: next } = tr.doc.resolve(pos);
  const repeated = next?.firstChild;
  if (!previous?.lastChild || !repeated || next.childCount !== 2) return;
  const lineBreak = continuesLine(next.lastChild)
    ? Slice.empty
    : new Slice(Fragment.from(tr.doc.type.schema.text('\n')), 0, 0);
  // Inside the first code block after its text, to inside the later one before its text.
  tr.step(new ReplaceStep(pos - 2, pos + 2 + repeated.nodeSize, lineBreak));
  makeWhole(tr, pos - previous.nodeSize + 1 + (previous.firstChild?.nodeSize ?? 0), rules);
}

// Whether a later part of split code goes on with the line the part before it ends: split inside a
// line, it dropped no line break.
const continuesLine = (node: ProseMirrorNode | null | undefined) =>
  node?.attrs.codeLineContinued === true;

// A code block splits at a line break and drops it, so joining puts it back, unless it split inside
// a line.
function joinCodeBlocks(tr: Transform, pos: number) {
  if (continuesLine(tr.doc.nodeAt(pos))) {
    tr.join(pos);
    return;
  }
  tr.insert(pos - 1, tr.doc.type.schema.text('\n'));
  tr.join(pos + 1);
}

function joinLinkedCode(tr: Transform, pos: number) {
  const { nodeBefore: previous, nodeAfter: next } = tr.doc.resolve(pos);
  if (!previous || !next) return;
  const between = continuesLine(next) ? '' : '\n';
  const code = `${String(previous.attrs.code ?? '')}${between}${String(next.attrs.code ?? '')}`;
  tr.delete(pos, pos + next.nodeSize);
  tr.setNodeAttribute(pos - previous.nodeSize, 'code', code);
}

function dropContinuation(tr: Transform, pos: number) {
  const next = tr.doc.nodeAt(pos);
  if (next) tr.delete(pos, pos + next.nodeSize);
}

// A later part of a contents list: it starts past the first entry and has the list's settings, and
// its id where both have one.
function continuesContents(previous: ProseMirrorNode, next: ProseMirrorNode): boolean {
  const from = Number(next.attrs.entryStart);
  const ids = previous.attrs.dataId && next.attrs.dataId ? ['dataId'] : [];
  const same = (name: string) => (previous.attrs[name] ?? null) === (next.attrs[name] ?? null);
  // A whole entry number past the first.
  return from >= 1 && from % 1 === 0 && [...ids, 'tocType', 'minLevel', 'refFilter'].every(same);
}

/** The fragment rules of the document schema's splittable types. */
export const FRAGMENT_RULES: FragmentRules = Object.freeze({
  paragraph: { whole: { ...PART, continuationPlaceholder: false } },
  code_block: {
    whole: { ...PART, ...codeWhole, codeLineStart: 1 },
    join: joinCodeBlocks,
  },
  linked_code_block: { whole: { ...PART, ...codeWhole }, join: joinLinkedCode },
  table: {
    whole: { ...PART, projectedColumnWidths: null, projectedHeaderRows: null },
    join: joinTables,
  },
  table_figure: { whole: PART, join: joinTableFigures },
  code_figure: { whole: PART, join: joinCodeFigures },
  blockquote: { whole: PART, join: joinContainers },
  script_block: { whole: PART, join: joinContainers },
  dynamic_template: { whole: PART, join: joinContainers },
  embed: { whole: PART, join: joinContainers },
  layout_section: { whole: PART, join: joinLayoutSections },
  bullet_list: { whole: PART, join: joinContainers },
  ordered_list: { whole: PART, join: joinContainers },
  list_item: { whole: { ...PART, orphanedListContinuation: false }, join: joinListItems },
  toc_block: {
    whole: { entryStart: 0, entryEnd: null, showTitle: true },
    continues: continuesContents,
    join: dropContinuation,
  },
});
