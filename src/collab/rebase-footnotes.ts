// A local change that put a page's footnote entries in order, made again after the shared steps
// (DOCE-COLLAB-4.13, DOCE-FOOTNOTES-1.9). The editor keeps each footnote's entry with its marker by
// writing the page's footnote area again, every entry a copy of its text. Made again as recorded
// after another writer typed in an entry, or deleted from one, the copy would write the text as it
// was: their typing lost, or text they deleted back. So it is made again as recorded, which keeps
// every later local step's place in the entries, and then each entry it kept is given back the text
// it held before, with the least change.

import { type Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, type Step } from 'prosemirror-transform';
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
export function entryFixes(prior: Node, doc: Node, step: ReplaceStep): ReplaceStep[] {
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
