// The steps applied to the document an undo plugin's view shows, in order: the writer's own, other
// writers' and derived ones, so an undo can take back the writer's own steps on the document as it
// now is, mapped through everything since (DOCE-COLLAB-6.11). The plugin's state links each
// transaction to the one before; the log takes in the links its view's state reached, so a state
// that was only tried, never shown, leaves no trace.

import { type Attrs, Mark, type Node, type NodeType, type Slice } from 'prosemirror-model';
import { Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AttrStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  type StepMap,
} from 'prosemirror-transform';
import { isReviewOnlyChange } from '../engine/review-changes.js';
import { DERIVED_META } from '../engine/transaction-kind.js';
import { identityAttributesOf } from '../model/schema/element-attributes.js';
import {
  asColumns,
  changesTableParts,
  type ColumnChanges,
  columnChanges,
  COLUMNS_ATTR,
  columnsOf,
} from '../model/table-columns.js';
import { transactionMeta } from '../utils/transaction-meta.js';
import { readRoomSyncChange } from './sync.js';
import { readCollabRebase } from './sync-bring.js';
import { narrowInverse } from './undo-narrow.js';
import { peerChanges, restyleInverse, type StylePart } from './undo-restyle.js';
import { type PeerStyle, styledBlock } from './undo-style.js';

/**
 * Whose a logged step is: the writer's own (an undo takes it back), another writer's, derived
 * (mapped through, but nobody's), or a local step a rebase took back before the shared changes,
 * which its moved copy replaces.
 */
type LoggedKind = 'own' | 'other' | 'derived' | 'undone';

/** A range of positions, from and to. */
export type Range = readonly [number, number];

/** A step applied to the view's document. */
export interface LoggedStep {
  readonly map: StepMap;
  readonly kind: LoggedKind;
  /** Whether it adds, removes, joins, retypes or wraps blocks, not only text and formatting. */
  readonly structural: boolean;
  /** The shared transaction wrote only an order record. */
  placement: boolean;
  /** The text blocks it changed, whole, in the document after it; null for none. */
  readonly blocks: Range | null;
  /** What it changed, in the document after it, when it adds or removes table rows or cells. */
  readonly cells: Range | null;
  /** The writer's own steps: the step that takes it back, on the document after it. */
  readonly inverse: Step | null;
  /** A text block's markup just after the writer styled it, without retaining its contents. */
  readonly styled: Node | null;
  readonly peerStyle: PeerStyle | null;
  /**
   * A step the undo manager made by reverting items that changed only marks and block attributes:
   * the mark and attribute steps that take it back, in place of `inverse`.
   */
  readonly restyle: readonly StylePart[] | null;
  /** The writer's own change of a table's columns: each column it changed, with its key before. */
  readonly columns: ColumnChanges | null;
  /** Another writer's steps: what it inserted, in the document after it. */
  readonly inserted: readonly Range[];
  /** Another writer's step that changed only marks and block attributes: where, after it. */
  readonly restyled: Range | null;
  /** The number of the logged step it takes back, for a step of an undo made as steps; else null. */
  readonly mirror: number | null;
}

/** The plugin state: the last transaction's steps, linked to those before. */
export interface LogLink {
  parent: LogLink | null;
  readonly steps: readonly LoggedStep[];
}

/** The log of one plugin: steps by number, the first kept at `start`. */
export interface StepLog {
  /** The number of the first step kept. */
  readonly start: number;
  /** The number the next step takes. */
  readonly end: number;
  /** Changes each time the log starts again, which makes the numbers given before mean nothing. */
  readonly generation: number;
  at(index: number): LoggedStep | undefined;
  /** Takes in the steps of the links up to `link`, as its view's state reached them. */
  reach(link: LogLink): void;
  /** The numbers of the writer's own steps taken in since the last call. */
  takeOwn(): number[];
  /** The first step awaiting capture, if a plugin update ran before the manager. */
  readonly pending: number | undefined;
  /** Forgets the steps before `index`. */
  forget(index: number): void;
}

// The deepest text block around a position, as [start, end] of the block, or the position itself.
function blockAround(doc: Node, pos: number, end: boolean): number {
  const $pos = doc.resolve(Math.min(Math.max(pos, 0), doc.content.size));
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).isTextblock) return end ? $pos.after(depth) : $pos.before(depth);
  }
  return pos;
}

// What a step changed, in the document after it.
function changed(step: Step, map: StepMap, after: Node): Range | null {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return [step.from, step.to];
  if (step instanceof AttrStep)
    return [step.pos, step.pos + (after.nodeAt(step.pos)?.nodeSize ?? 0)];
  let from = Infinity;
  let to = -Infinity;
  map.forEach((...range) => {
    from = Math.min(from, range[2]);
    to = Math.max(to, range[3]);
  });
  return from <= to ? [from, to] : null;
}

// Whether a slice is text and inline nodes that land inside one text block.
function isInlineSlice(slice: Slice): boolean {
  if (slice.openStart !== slice.openEnd) return false;
  let content = slice.content;
  for (let depth = 0; depth < slice.openStart; depth += 1) {
    if (content.childCount !== 1 || !content.firstChild) return false;
    content = content.firstChild.content;
  }
  let inline = true;
  content.forEach((child) => {
    inline &&= child.isInline;
  });
  return inline;
}

// Whether only attributes a copy clears differ between two attribute sets of a node type: which
// element a block is and who wrote it, which the editor gives a block, not the writer.
function differsInIdentity(type: NodeType, was: Attrs, is: Attrs): boolean {
  const identity = new Set(
    identityAttributesOf(type).flatMap((attr) => (attr.onCopy === 'clear' ? [attr.name] : [])),
  );
  return Object.keys(is).every((key) => identity.has(key) || was[key] === is[key]);
}

// Whether a step replaces one leaf node, such as a footnote marker, with the same node but for its
// element id or writer, as the editor gives a marker it copies.
function isLeafIdentityStep(step: ReplaceStep, before: Node): boolean {
  const node = before.nodeAt(step.from);
  const next = step.slice.content.firstChild;
  return (
    !!node?.isLeaf &&
    !!next &&
    step.to === step.from + node.nodeSize &&
    step.slice.openStart === 0 &&
    step.slice.openEnd === 0 &&
    step.slice.content.childCount === 1 &&
    node.type === next.type &&
    Mark.sameSet(node.marks, next.marks) &&
    differsInIdentity(node.type, node.attrs, next.attrs)
  );
}

// Whether a step only gives a block another element id or writer, as the editor does after a
// split, a paste or a typed block: an undo leaves such a step alone, since putting an id back could
// give two blocks one id.
function isIdentityStep(step: Step, before: Node): boolean {
  if (step instanceof AttrStep) {
    const node = before.nodeAt(step.pos);
    const value: unknown = step.value;
    return (
      !!node && differsInIdentity(node.type, node.attrs, { ...node.attrs, [step.attr]: value })
    );
  }
  if (step instanceof ReplaceStep) return isLeafIdentityStep(step, before);
  if (!(step instanceof ReplaceAroundStep)) return false;
  const node = before.nodeAt(step.from);
  const next = step.slice.content.firstChild;
  const markup =
    step.gapFrom === step.from + 1 &&
    step.gapTo === step.to - 1 &&
    step.insert === 1 &&
    step.slice.openStart === 0 &&
    step.slice.content.childCount === 1;
  return (
    markup &&
    !!node &&
    !!next &&
    node.type === next.type &&
    differsInIdentity(node.type, node.attrs, next.attrs)
  );
}

// Whether a step changes blocks rather than only the text and formatting inside one.
function isStructural(step: Step, before: Node): boolean {
  if (step instanceof ReplaceAroundStep) return true;
  if (!(step instanceof ReplaceStep)) return false;
  const $from = before.resolve(step.from);
  const $to = before.resolve(step.to);
  if (!$from.sameParent($to) || !$from.parent.inlineContent) return true;
  return step.slice.size > 0 && !isInlineSlice(step.slice);
}

// Whose the steps of a transaction a plugin appended are: its root's.
function localKind(tr: Transaction): LoggedKind {
  const root: unknown = tr.getMeta('appendedTransaction');
  const source = root instanceof Transaction ? root : tr;
  if (readRoomSyncChange(source)) return 'derived';
  return source.getMeta(DERIVED_META) === true || isReviewOnlyChange(source) ? 'derived' : 'own';
}

// Whose each step of a transaction is.
function kindsOf(tr: Transaction): LoggedKind[] {
  const change = readRoomSyncChange(tr);
  if (!change) return Array<LoggedKind>(tr.steps.length).fill(localKind(tr));
  const shared: LoggedKind = change.kind === 'undo' ? 'own' : 'other';
  const rebase = readCollabRebase(tr);
  if (!rebase) return tr.steps.map(() => shared);
  return tr.steps.map((_, index) => {
    if (index < rebase.undone) return 'undone';
    if (index < rebase.undone + rebase.shared) return shared;
    return index < rebase.undone + rebase.shared + rebase.again ? 'own' : 'derived';
  });
}

// Which steps of a transaction the editor's undo manager made by reverting shared items.
function revertedSteps(tr: Transaction): boolean[] {
  const rebase = readCollabRebase(tr);
  const reverted = readRoomSyncChange(tr)?.kind === 'undo';
  return tr.steps.map(
    (_, index) =>
      reverted && (!rebase || (index >= rebase.undone && index < rebase.undone + rebase.shared)),
  );
}

const mirrorsMeta = transactionMeta<readonly (number | null)[]>('collab-undo-mirrors');

/**
 * Marks an undo made as steps with the number of the logged step each of its steps takes back,
 * null for one that takes back none alone, so later undos map through the pair as through nothing.
 */
export const markMirrors = (tr: Transaction, mirrors: readonly (number | null)[]): Transaction =>
  mirrorsMeta.set(tr, mirrors);

// The columns a step changes a table's record of, each with its key before; null for a step that
// changes none.
function changedColumns(step: Step, before: Node): ColumnChanges | null {
  if (!(step instanceof AttrStep) || step.attr !== COLUMNS_ATTR) return null;
  const table = before.nodeAt(step.pos);
  return table && columnChanges(columnsOf(table), asColumns(step.value));
}

// One step as the log keeps it; `reverted` for a step the undo manager made by reverting items.
function logStep(
  step: Step,
  {
    kind,
    before,
    after,
    reverted,
  }: { kind: LoggedKind; before: Node; after: Node; reverted: boolean },
  mirror: number | null,
) {
  const map = step.getMap();
  const range = changed(step, map, after);
  const inserted: Range[] = [];
  if (kind === 'other')
    map.forEach((...range) => {
      if (range[3] > range[2]) inserted.push([range[2], range[3]]);
    });
  const identity = isIdentityStep(step, before);
  const own = kind === 'own' && !identity;
  return {
    map,
    kind,
    placement: false,
    ...(kind === 'other'
      ? peerChanges(step, { before, after })
      : { peerStyle: null, restyled: null }),
    structural: !identity && isStructural(step, before),
    blocks: range && [blockAround(after, range[0], false), blockAround(after, range[1], true)],
    cells: range && !identity && changesTableParts(step, before) ? range : null,
    styled: own ? styledBlock(step, after) : null,
    inverse: !own ? null : reverted ? narrowInverse(step, before, after) : step.invert(before),
    restyle: own && reverted ? restyleInverse(before, after) : null,
    columns: kind === 'own' ? changedColumns(step, before) : null,
    inserted,
    mirror,
  } satisfies LoggedStep;
}

/** The link a transaction adds after `parent`. */
export function linkTransaction(tr: Transaction, parent: LogLink): LogLink {
  if (!tr.docChanged) return parent;
  const kinds = kindsOf(tr);
  const reverted = revertedSteps(tr);
  const mirrors = mirrorsMeta.get(tr) ?? [];
  const steps = tr.steps.map((step, index) =>
    logStep(
      step,
      {
        kind: kinds[index] ?? 'derived',
        before: tr.docs[index] ?? tr.before,
        after: tr.docs[index + 1] ?? tr.doc,
        reverted: reverted[index] ?? false,
      },
      mirrors[index] ?? null,
    ),
  );
  return { parent, steps };
}

/** A log that has taken in nothing. */
export function createStepLog(): StepLog {
  let steps: LoggedStep[] = [];
  let start = 0;
  let generation = 0;
  let reached: LogLink | null = null;
  let own: number[] = [];
  // Local steps since the last shared change, which a rebase may take back.
  let local: number[] = [];
  const take = (link: LogLink) => {
    for (const step of link.steps) {
      const index = start + steps.length;
      steps.push(step);
      if (step.kind === 'own' || step.kind === 'derived') local.push(index);
      if (step.kind === 'own') own.push(index);
      if (step.kind === 'undone') {
        const back = local.pop();
        own = own.filter((each) => each !== back);
      }
      if (step.kind === 'other') local = [];
    }
  };
  return {
    get start() {
      return start;
    },
    get end() {
      return start + steps.length;
    },
    get generation() {
      return generation;
    },
    at: (index) => steps[index - start],
    reach(link) {
      const fresh: LogLink[] = [];
      let at: LogLink | null = link;
      for (; at && at !== reached; at = at.parent) fresh.push(at);
      // A state that does not follow the last one reached, as after a state was set anew.
      if (!at && reached) {
        start += steps.length;
        steps = [];
        own = [];
        local = [];
        generation += 1;
      }
      for (const each of fresh.reverse()) take(each);
      link.parent = null;
      reached = link;
    },
    get pending() {
      return own[0];
    },
    takeOwn() {
      const taken = own;
      own = [];
      return taken;
    },
    forget(index) {
      if (index <= start) return;
      // A transaction with no net change may never have produced a manager event. Its
      // pending step numbers must not attach to the next item after pruning.
      own = own.filter((step) => step >= index);
      local = local.filter((step) => step >= index);
      steps = steps.slice(index - start);
      start = index;
    },
  };
}
