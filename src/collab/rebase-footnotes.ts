// A local change that put a page's footnote entries in order, made again after the shared steps
// (DOCE-COLLAB-4.13, DOCE-FOOTNOTES-1.9). The editor keeps each footnote's entry with its marker by
// writing the page's footnote area again, every entry a copy of its text. Made again as recorded
// after another writer typed in an entry, or deleted from one, the copy would write the text as it
// was: their typing lost, or text they deleted back. Made again, each entry the area still holds
// keeps the text it holds now, and only the order, and the entries the change added or removed,
// come from the change.

import { Fragment, type Node, Slice } from 'prosemirror-model';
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

// Whether a step writes footnote entries again, as the editor's reconcile does.
function writesEntries({ slice }: ReplaceStep): boolean {
  let entries = false;
  slice.content.descendants((node) => {
    entries ||= node.type.name === ENTRY;
    return !entries && node.type.name !== ENTRY;
  });
  return entries;
}

/**
 * A local step that writes a page's footnote entries again, as a step that writes that area as the
 * step leaves it, each entry it kept with the text the area holds now; null for any other step, or
 * one that does not apply here. `doc` is the document the step is made on.
 */
export function refreshedEntries(doc: Node, step: Step): ReplaceStep | null {
  if (!(step instanceof ReplaceStep) || !writesEntries(step)) return null;
  const area = areaOf(doc, step);
  const after = area && step.apply(doc).doc;
  if (!area || !after) return null;
  const now = new Map<string, Node>();
  area.node.forEach((entry) => {
    const id = idOf(entry);
    if (id && !now.has(id)) now.set(id, entry);
  });
  const written = after.resolve(area.start).parent;
  const entries: Node[] = [];
  written.forEach((entry) => {
    const kept = entry.type.name === ENTRY ? now.get(idOf(entry) ?? '') : undefined;
    entries.push(kept ? entry.type.create(entry.attrs, kept.content, entry.marks) : entry);
  });
  const slice = new Slice(Fragment.from(entries), 0, 0);
  return new ReplaceStep(area.start, area.start + area.node.content.size, slice);
}
