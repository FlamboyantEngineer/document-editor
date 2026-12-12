// A local change that put a page's footnote entries in order, made again after the shared steps
// (DOCE-COLLAB-4.13, DOCE-FOOTNOTES-1.9). The editor keeps each footnote's entry with its marker by
// writing the page's footnote area again, every entry a copy of its text. Made again as recorded
// after another writer typed in an entry, or deleted from one, the copy would write the text as it
// was: their typing lost, or text they deleted back. So it is made again as recorded, which keeps
// every later local step's place in the entries, and then each entry it kept is given back the text
// it held before, with the least change. An entry the shared steps added, which the change never
// saw, is put back where it stood among the others, and an entry the shared steps deleted, which the
// change only copied, is deleted again.

import { Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, type Step, type Transform } from 'prosemirror-transform';
import { idOf } from '../engine/footnote-model.js';

const AREA = 'page_footnotes';
const ENTRY = 'footnote_entry';

// The footnote area a step's range lies in, with where its content starts; null for none.
function areaOf(doc: Node, step: ReplaceStep): { node: Node; start: number } | null {
  const $from = doc.resolve(step.from);
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name !== AREA) continue;
    const start = $from.start(depth);
    return step.to <= start + node.content.size ? { node, start } : null;
  }
  return null;
}

/** Whether a step writes footnote entries again, as the editor's reconcile does. */
export function writesEntries(step: Step | null): step is ReplaceStep {
  if (!(step instanceof ReplaceStep)) return false;
  let entries = false;
  step.slice.content.descendants((node) => {
    entries ||= node.type.name === ENTRY;
    return !entries && node.type.name !== ENTRY;
  });
  return entries;
}

// The step that turns an entry's content into `want` with the least change; null when equal.
function textFix(entry: { node: Node; pos: number }, want: Fragment): ReplaceStep | null {
  const have = entry.node.content;
  const start = have.findDiffStart(want);
  const end = have.findDiffEnd(want);
  if (start === null || !end) return null;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const [a, b] = [end.a + overlap, end.b + overlap];
  const inside = entry.pos + 1;
  return new ReplaceStep(inside + start, inside + a, new Slice(want.cut(start, b), 0, 0));
}

/**
 * The steps that give each entry an entry-writing step kept, made on `prior` and now applied to make
 * `doc`, back the text it held in `prior`, last entry first.
 */
function entryFixes(prior: Node, doc: Node, step: ReplaceStep): ReplaceStep[] {
  const area = areaOf(prior, step);
  if (!area) return [];
  const held = new Map<string, Fragment>();
  area.node.forEach((entry) => {
    const id = idOf(entry);
    if (id && !held.has(id)) held.set(id, entry.content);
  });
  const fixes: ReplaceStep[] = [];
  doc.resolve(area.start).parent.forEach((node, offset) => {
    const want = node.type.name === ENTRY ? held.get(idOf(node) ?? '') : undefined;
    const fix = want && textFix({ node, pos: area.start + offset }, want);
    if (fix) fixes.unshift(fix);
  });
  return fixes;
}

// The ids of a document's footnote entries.
function entryIds(doc: Node): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    const id = node.type.name === ENTRY ? idOf(node) : null;
    if (id) ids.add(id);
    return node.type.name !== ENTRY;
  });
  return ids;
}

// The offset in a footnote area's content just after the entry with an id; 0 for none.
function offsetAfter(area: Node, id: string | null): number {
  let after = 0;
  area.forEach((entry, offset) => {
    if (id !== null && idOf(entry) === id) after = offset + entry.nodeSize;
  });
  return after;
}

/**
 * After an entry-writing step made on `origin`, now applied to `prior` to make `tr`'s document,
 * the steps that put back each entry of `prior`'s area that `origin` never held, as one another
 * writer added meanwhile, after the entry before it there or else first; applied.
 */
function entriesBack(tr: Transform, at: { prior: Node; origin: Node; step: ReplaceStep }): Step[] {
  const area = areaOf(at.prior, at.step);
  if (!area) return [];
  const seen = entryIds(at.origin);
  const count = tr.steps.length;
  let before: string | null = null;
  area.node.forEach((entry) => {
    const id = idOf(entry);
    if (id && !seen.has(id) && !entryIds(tr.doc).has(id)) {
      const pos = area.start + offsetAfter(tr.doc.resolve(area.start).parent, before);
      tr.maybeStep(new ReplaceStep(pos, pos, new Slice(Fragment.from(entry), 0, 0)));
    }
    before = id ?? before;
  });
  return tr.steps.slice(count);
}

/**
 * After an entry-writing step made on `origin`, now applied to `prior` to make `tr`'s document,
 * the steps that delete again each entry it wrote that `origin` held and `prior` no longer does, as
 * one whose marker another writer deleted meanwhile: the step copied it, and did not add it; and
 * each later copy of an entry the area already holds, as the step's copy of an entry an earlier
 * local step inserted beside a range the shared steps cut short; applied.
 */
function entriesGone(tr: Transform, at: { prior: Node; origin: Node; step: ReplaceStep }): Step[] {
  const area = areaOf(at.prior, at.step);
  if (!area) return [];
  const [held, kept, listed] = [entryIds(at.origin), entryIds(at.prior), new Set<string>()];
  const gone: { from: number; to: number }[] = [];
  tr.doc.resolve(area.start).parent.forEach((entry, offset) => {
    const id = idOf(entry);
    const from = area.start + offset;
    const copy = id !== null && listed.has(id);
    if (id) listed.add(id);
    if (copy || (id && held.has(id) && !kept.has(id)))
      gone.unshift({ from, to: from + entry.nodeSize });
  });
  const count = tr.steps.length;
  for (const { from, to } of gone) tr.maybeStep(new ReplaceStep(from, to, Slice.empty));
  return tr.steps.slice(count);
}

/**
 * After an entry-writing step made on `origin`, now applied to `prior` to make `tr`'s document,
 * the steps that leave the entries another writer added or deleted meanwhile as they left them;
 * applied.
 */
export function entriesAsShared(
  tr: Transform,
  at: { prior: Node; origin: Node; step: ReplaceStep },
): Step[] {
  return [...entriesBack(tr, at), ...entriesGone(tr, at)];
}

/**
 * For a local step that deleted whole footnote entries and nothing else, as the editor does to an
 * entry whose marker went, the steps that delete again each of those entries where it now stands,
 * last first: one with a footnote id wherever that footnote's entry is, one without inside the range
 * as mapped (`within`). Mapped through the shared steps, which may have written the entries again,
 * the range alone could take another footnote's entry, and the typing in it. Null for any other
 * step.
 */
export function entriesDeletedAgain(
  origin: Node,
  step: Step,
  at: { doc: Node; within: { from: number; to: number } | null },
): ReplaceStep[] | null {
  if (!(step instanceof ReplaceStep) || step.slice.size > 0 || step.from === step.to) return null;
  const area = areaOf(origin, step);
  const [$from, $to] = [origin.resolve(step.from), origin.resolve(step.to)];
  if (!area || $from.parent !== area.node || $to.parent !== area.node) return null;
  const ids = new Set<string | null>();
  let whole = true;
  area.node.nodesBetween(step.from - area.start, step.to - area.start, (node) => {
    if (node.type.name === ENTRY) ids.add(idOf(node));
    else whole = false;
    return false;
  });
  if (!whole) return null;
  const { doc, within } = at;
  const again: ReplaceStep[] = [];
  doc.descendants((node, pos) => {
    const id = node.type.name === ENTRY ? idOf(node) : undefined;
    const inside = within !== null && pos >= within.from && pos + node.nodeSize <= within.to;
    if (id !== undefined && ids.has(id) && (id !== null || inside))
      again.unshift(new ReplaceStep(pos, pos + node.nodeSize, Slice.empty));
    return node.type.name !== ENTRY;
  });
  return again;
}

// After a step that wrote footnote entries again, made as recorded, the steps that gave each entry
// back the text it held, then the entries the shared steps added or deleted as they left them.
export function textBack(
  tr: Transform,
  at: { prior: Node; origin: Node; step: Step | null },
): Step[] {
  if (!writesEntries(at.step)) return [];
  const fixes = entryFixes(at.prior, tr.doc, at.step).filter((fix) => !tr.maybeStep(fix).failed);
  return [...fixes, ...entriesAsShared(tr, { prior: at.prior, origin: at.origin, step: at.step })];
}
