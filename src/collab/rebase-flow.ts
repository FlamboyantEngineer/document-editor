// Where local steps rebased after the shared document's keep another writer's text on the flowing
// layout (DOCE-COLLAB-4.13, DOCE-COLLAB-6.10). A flow holds a container's text as one shared text,
// so text one writer types inside blocks another writer deletes at the same moment stays in the
// room, whichever reaches it first, unless the deletion took the container itself, as a table
// deleted whole takes its cells. An editor that holds one of the two changes keeps the same.

import { type Node, type ResolvedPos, Slice } from 'prosemirror-model';
import {
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  type StepMap,
  Transform,
} from 'prosemirror-transform';
import { isString } from '../utils/value-guards.js';
import { isFlowContainer, isWrapper } from './room-layout.js';

type Span = { readonly from: number; readonly to: number };

// The depth of the flow container nearest a position; 0 for the document.
function containerDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if (isFlowContainer($pos.node(depth).type)) return depth;
  return 0;
}

type Through = { map(pos: number, assoc?: number): number };

export const idOf = (node: Node): string | null => {
  const id: unknown = node.attrs['dataId'];
  return isString(id) && id !== '' ? id : null;
};

// The first node of `doc` with an element id, and where it starts.
export function nodeWithId(doc: Node, id: string): { node: Node; pos: number } | null {
  let found: { node: Node; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (idOf(node) === id) found = { node, pos };
    return found === null;
  });
  return found;
}

// The end of the content of the last textblock in a node that starts at `pos`; null for none.
function lastTextEnd({ node, pos }: { node: Node; pos: number }): number | null {
  let end: number | null = null;
  node.descendants((child, at) => {
    if (child.isTextblock) end = pos + 1 + at + 1 + child.content.size;
    return !child.isTextblock;
  });
  return end;
}

// Whether the flow container a position stands in maps to nothing.
function containerMapsAway(origin: Node, step: ReplaceStep, through: Through): boolean {
  const $at = origin.resolve(step.from);
  const depth = containerDepth($at);
  if (depth === 0) return false;
  return through.map($at.end(depth), -1) <= through.map($at.start(depth), 1);
}

// Where inline content goes that was typed in a block the shared steps replaced: in that block, by
// its element id, at its offset or the block's end; else at the end of its flow container's last
// textblock, by the container's id. 'gone' when the container has an id and went, null when
// neither can tell.
function placeById(
  origin: Node,
  step: ReplaceStep,
  { doc, through }: { doc: Node; through: Through },
): number | 'gone' | null {
  const $at = origin.resolve(step.from);
  const block = $at.parent.isTextblock ? idOf($at.parent) : null;
  const own = block === null ? null : nodeWithId(doc, block);
  if (own?.node.isTextblock) {
    // Where the text around it went, when that is still in the block, as after a deletion of the
    // text it was typed in: an offset would fall inside the text after it.
    const mapped = through.map(step.from);
    const end = own.pos + 1 + own.node.content.size;
    if (mapped > own.pos && mapped <= end) return mapped;
    return own.pos + 1 + Math.min($at.parentOffset, own.node.content.size);
  }
  const depth = containerDepth($at);
  const container = depth > 0 ? idOf($at.node(depth)) : null;
  if (container === null) return null;
  const held = nodeWithId(doc, container);
  return held ? lastTextEnd(held) : 'gone';
}

const isInline = ({ slice }: ReplaceStep): boolean => {
  let inline = slice.openStart === 0 && slice.openEnd === 0 && slice.size > 0;
  slice.content.forEach((node) => {
    inline &&= node.isInline;
  });
  return inline;
};

// The start of the content of the first textblock in a node that starts at `pos`; null for none.
function firstTextStart(node: Node, pos: number): number | null {
  let start: number | null = null;
  node.descendants((child, at) => {
    if (start === null && child.isTextblock) start = pos + 1 + at + 1;
    return start === null && !child.isTextblock;
  });
  return start;
}

// Whether fitting a replacement into a range makes up a block of its own shared type around its
// content, as a table: a textblock or a wrapper (DOCE-COLLAB-6.10) is part of the flow.
function makesEmbedded(doc: Node, step: ReplaceStep, range: Span): boolean {
  const trial = new Transform(doc);
  try {
    trial.replace(range.from, range.to, step.slice);
  } catch {
    return false;
  }
  let made = false;
  for (const each of trial.steps)
    if (each instanceof ReplaceStep)
      each.slice.content.descendants((node) => {
        made ||= !node.isInline && !node.isTextblock && !isWrapper(node.type);
        return !made && !node.isTextblock;
      });
  return made;
}

/**
 * The range a local replacement is made again in, for one that no longer applies where it mapped:
 * inline content that maps between blocks where fitting it would make up a table or another block
 * of its own shared type around it, as typing whose caption another writer's change replaced, goes
 * at the end of the last textblock of the block before, which took its block's place, or else at
 * the start of the first textblock of the block after. A block made up has no element ids, which
 * another editor then gives it, writing it again over text typed in it meanwhile. Null when neither
 * block holds a textblock.
 */
export function refitRange(doc: Node, step: ReplaceStep, range: Span): Span | null {
  const $at = doc.resolve(range.from);
  if (range.to > range.from || !isInline(step) || $at.parent.inlineContent) return range;
  if (!makesEmbedded(doc, step, range)) return range;
  const { nodeAfter, nodeBefore } = $at;
  const after =
    nodeAfter?.isTextblock === true
      ? range.from + 1
      : nodeAfter && firstTextStart(nodeAfter, range.from);
  const before =
    nodeBefore?.isTextblock === true
      ? range.from - 1
      : nodeBefore && lastTextEnd({ node: nodeBefore, pos: range.from - nodeBefore.nodeSize });
  const pos = before ?? after;
  return pos === null || pos === undefined ? null : { from: pos, to: pos };
}

/**
 * Where a local step goes whose place the shared steps replaced, on the flowing layout. A flow
 * keeps text typed where another writer deleted, so inline content stays in its block or its flow
 * container, found by their element ids, even when the shared steps replaced them whole and mapped
 * nothing inside; it goes only with its container, as typing in a table another writer deleted
 * whole goes with it. 'gone' for a step that went with its container, null to place it by the
 * mapping. `origin` is the document the step was made on, `through` maps from it, and `doc` is the
 * document it goes into.
 */
export function placedOnFlow(
  origin: Node,
  step: ReplaceStep,
  at: { through: Through; doc: Node; own: readonly Span[] },
): ReplaceStep | 'gone' | null {
  const pos = isInline(step) ? placeById(origin, step, at) : null;
  if (pos === 'gone') return 'gone';
  // Never inside the writer's own text made again before it, which an offset into a block whose
  // text the shared steps replaced can fall in: after it, as typed after it.
  const own = at.own.find((span) => pos !== null && span.from < pos && pos < span.to);
  if (pos !== null) return new ReplaceStep(own?.to ?? pos, own?.to ?? pos, step.slice);
  return containerMapsAway(origin, step, at.through) ? 'gone' : null;
}

/**
 * The text the local steps made again so far inserted, moved through the map of one more, which adds
 * what it inserts.
 */
export function grown(own: readonly Span[], map: StepMap): Span[] {
  const spans = own
    .map((span) => ({ from: map.map(span.from, 1), to: map.map(span.to, -1) }))
    .filter((span) => span.to > span.from);
  map.forEach((...[, , from = 0, to = 0]: number[]) => {
    if (to > from) spans.push({ from, to });
  });
  return spans;
}

// The inline parts of the spans the shared steps inserted: a span that also changed the blocks around
// it, as typing at the start of a list item the same change moved, keeps the text in each block.
function inlineParts(doc: Node, spans: readonly Span[]): Span[] {
  const parts: Span[] = [];
  for (const span of spans)
    doc.nodesBetween(span.from, span.to, (node, pos) => {
      if (!node.inlineContent) return true;
      const from = Math.max(span.from, pos + 1);
      const to = Math.min(span.to, pos + node.nodeSize - 1);
      if (to > from) parts.push({ from, to });
      return false;
    });
  return parts;
}

// Whether text the shared steps inserted is inline content whose flow container a local step
// leaves: the step deletes no container it is in whole, as a table deleted whole takes its cells,
// nor a block between that container and the text other than a list, as a figure its caption.
function leavesContainer(doc: Node, step: Step & Span, span: Span): boolean {
  const $span = doc.resolve(span.from);
  if (!$span.parent.inlineContent) return false;
  const depth = containerDepth($span);
  const whole = (at: number) => step.from <= $span.before(at) && step.to >= $span.after(at);
  for (let at = $span.depth - 1; at > depth; at -= 1)
    if (!isWrapper($span.node(at).type) && whole(at)) return false;
  return depth === 0 || !whole(depth);
}

/**
 * A local deletion across blocks as steps that keep the text the shared steps inserted inside it,
 * where the deletion leaves that text's flow container; null when it keeps none.
 */
export function keptAcross(doc: Node, step: ReplaceStep, spans: readonly Span[]): Step[] | null {
  const kept = inlineParts(doc, spans).filter(
    (span) => span.to > step.from && span.from < step.to && leavesContainer(doc, step, span),
  );
  if (kept.length === 0) return null;
  const parts: Span[] = [];
  let from = step.from;
  for (const span of kept) {
    if (span.from > from) parts.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  if (from < step.to) parts.push({ from, to: step.to });
  // The step's slice opens the structure its range opened, so it replaces the first part, which
  // starts where the step did; put in front of that part, it would open that structure twice.
  const first = parts[0]?.from === step.from ? parts.shift() : undefined;
  const tr = new Transform(doc);
  for (const part of parts.reverse()) tr.delete(part.from, part.to);
  if (first) tr.replace(first.from, first.to, step.slice);
  else if (step.slice.size > 0) tr.replace(step.from, step.from, step.slice);
  return tr.steps.length > 0 ? tr.steps : [new ReplaceStep(step.from, step.from, Slice.empty)];
}

/**
 * Whether a local replacement around a gap, mapped, would delete after its gap text the shared steps
 * inserted, as typing in a paragraph another writer split off the end of the gap's text: made as
 * mapped, it would take that text with the blocks it closes.
 */
export function takesAfterGap(doc: Node, step: Step, spans: readonly Span[]): boolean {
  if (!(step instanceof ReplaceAroundStep)) return false;
  return inlineParts(doc, spans).some((span) => span.to > step.gapTo && span.from < step.to);
}

/**
 * A local replacement around a gap, as the editor makes deleting from inside one block into a list
 * nested further on, as steps that keep the text the shared steps inserted before the gap, in the
 * block it starts in or in blocks whose flow container it leaves: the text around that typing is
 * deleted on its own, joining the blocks it stands in to the first, and the step made from the
 * typing's end, so the typing stays in place, between the text before the deletion and the gap's
 * text, as on the flow. Null when it deletes none of that text, or then no longer applies.
 */
export function keptAround(
  doc: Node,
  step: ReplaceAroundStep,
  spans: readonly Span[],
): Step[] | null {
  // A change of structure alone, as a lift, deletes no text to keep.
  const { structure } = step.toJSON() as { structure?: boolean };
  const $from = doc.resolve(step.from);
  if (structure === true || !$from.parent.inlineContent) return null;
  const kept = inlineParts(doc, spans)
    .filter((span) => span.from >= step.from && span.from < step.gapFrom)
    .map((span) => ({ from: span.from, to: Math.min(span.to, step.gapFrom) }))
    .filter((span) => inOneTextblock(doc, span) && leavesContainer(doc, step, span));
  const last = kept.at(-1);
  if (!last) return null;
  const tr = new Transform(doc);
  let from = step.from;
  const parts: Span[] = [];
  for (const span of kept) {
    if (span.from > from) parts.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  for (const part of parts.reverse()) tr.delete(part.from, part.to);
  const { gapFrom, gapTo, insert, slice } = step;
  const rest = new ReplaceAroundStep(last.to, step.to, gapFrom, gapTo, slice, insert).map(
    tr.mapping,
  );
  if (!rest || tr.maybeStep(rest).failed) return null;
  return tr.steps;
}

// Whether a range lies inside one textblock.
function inOneTextblock(doc: Node, span: Span): boolean {
  const $from = doc.resolve(span.from);
  return $from.parent.isTextblock && $from.sameParent(doc.resolve(span.to));
}

// The ranges of a step's document that it deletes: a replacement's range, or the parts of a
// replacement around a gap outside the gap.
function deletedRanges(step: Step): Span[] {
  if (step instanceof ReplaceAroundStep)
    return [
      { from: step.from, to: step.gapFrom },
      { from: step.gapTo, to: step.to },
    ];
  return step instanceof ReplaceStep ? [{ from: step.from, to: step.to }] : [];
}

// Adds a span to the spans deleted again, joined to the last when they touch.
function add(spans: Span[], span: Span): void {
  const last = spans.at(-1);
  if (last?.to === span.from) spans[spans.length - 1] = { from: last.from, to: span.to };
  else spans.push(span);
}

// Where an inline leaf a local step deleted, as a footnote marker, stands after the shared steps,
// when it maps to one unit holding a leaf of its type and attributes; null otherwise.
function leafDeletedAgain(
  node: Node,
  at: { pos: number; range: Span; through: Through; doc: Node },
): Span | null {
  if (at.pos < at.range.from || at.pos + node.nodeSize > at.range.to) return null;
  const from = at.through.map(at.pos, 1);
  const to = at.through.map(at.pos + node.nodeSize, -1);
  const held = to === from + node.nodeSize ? at.doc.nodeAt(from) : null;
  return held?.hasMarkup(node.type, node.attrs, held.marks) ? { from, to } : null;
}

/**
 * The text a local step deleted, and its inline leaves such as footnote markers, deleted again where
 * they stand after the shared steps, for a step that no longer applies, as a deletion from one page
 * into the next while another writer changed the blocks between. Each character or leaf is deleted
 * only where it maps to one unit holding the same, so nothing else goes in its place; what the shared steps deleted stays deleted, and
 * the step's change of structure, a join, is not made again. `origin` is the document the step was
 * made on, `through` maps from it to `doc`.
 */
export function textDeletedBy(
  origin: Node,
  step: Step,
  at: { through: Through; doc: Node },
): ReplaceStep[] {
  const spans: Span[] = [];
  for (const range of deletedRanges(step)) {
    origin.nodesBetween(range.from, range.to, (node, pos) => {
      if (node.isInline && node.isLeaf && !node.isText) {
        const again = leafDeletedAgain(node, { pos, range, ...at });
        if (again) add(spans, again);
        return false;
      }
      if (!node.isText) return true;
      const text = node.text ?? '';
      for (
        let at0 = Math.max(range.from, pos);
        at0 < Math.min(range.to, pos + text.length);
        at0 += 1
      ) {
        const from = at.through.map(at0, 1);
        const to = at.through.map(at0 + 1, -1);
        if (to !== from + 1 || at.doc.textBetween(from, to) !== text.charAt(at0 - pos)) continue;
        add(spans, { from, to });
      }
      return false;
    });
  }
  return spans
    .sort((x, y) => y.from - x.from)
    .map((span) => new ReplaceStep(span.from, span.to, Slice.empty));
}

/**
 * Whether a local step, mapped through the shared steps, deletes more text than it deleted where
 * it was made, beside the text the shared steps inserted (`spans`): its ends mapped apart, as a
 * join whose two blocks another writer split, and made as mapped it would delete text it never
 * held.
 */
export function deletesMore(
  made: { step: Step; doc: Node },
  mapped: { step: Step; doc: Node },
  spans: readonly Span[],
): boolean {
  const textOf = (doc: Node, range: Span) => doc.textBetween(range.from, range.to, '', '').length;
  const count = (step: Step, doc: Node, within: readonly Span[]) =>
    deletedRanges(step).reduce((sum, range) => {
      const inserted = within
        .map((span) => ({ from: Math.max(span.from, range.from), to: Math.min(span.to, range.to) }))
        .filter((part) => part.to > part.from)
        .reduce((total, part) => total + textOf(doc, part), 0);
      return sum + textOf(doc, range) - inserted;
    }, 0);
  return count(mapped.step, mapped.doc, spans) > count(made.step, made.doc, []);
}

/**
 * For a local replacement inside one textblock whose range, mapped through the shared steps, no
 * longer takes all the text it deleted where it was made, the steps that delete that text where it
 * now stands, before and after the mapped range, each list from its end; null when the mapped
 * range takes it all. The writer's own typing just before text another writer deleted at the same
 * moment is one: the end of a deletion of both maps to the start of the typing, so as mapped it
 * would leave the typing the writer deleted (DOCE-COLLAB-4.13).
 */
export function leftBehind(
  origin: Node,
  step: Step,
  at: { mapped: Step; through: Through; doc: Node },
): { before: Step[]; after: Step[] } | null {
  const { mapped } = at;
  if (!(step instanceof ReplaceStep) || !(mapped instanceof ReplaceStep)) return null;
  if (step.from === step.to) return null;
  if (!origin.resolve(step.from).sameParent(origin.resolve(step.to))) return null;
  const again = textDeletedBy(origin, step, at);
  const before = again.filter((each) => each.to <= mapped.from);
  const after = again.filter((each) => each.from >= mapped.to);
  return before.length + after.length > 0 ? { before, after } : null;
}
