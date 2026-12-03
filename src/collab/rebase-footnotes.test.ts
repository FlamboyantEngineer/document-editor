// A local change that wrote a page's footnote entries again, made again after another writer typed
// in an entry (DOCE-COLLAB-4.13): the order comes from the change, the text from the shared steps.

import type { Node } from 'prosemirror-model';
import { type Step, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import footnotes from '../../test/fixtures/documents/footnotes-in-structures.json' with { type: 'json' };
import type { DocumentFile } from '../model/index.js';
import { rebaseSteps } from './rebase.js';

const START = readFixture(footnotes as unknown as DocumentFile);

// The first footnote area, where its content starts, and its entries.
function area(doc: Node): { start: number; node: Node } {
  let found: { start: number; node: Node } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.type.name === 'page_footnotes') found = { start: pos + 1, node };
    return !found;
  });
  if (!found) throw new Error('No footnote area.');
  return found;
}

const entryTexts = (doc: Node) => {
  const texts: string[] = [];
  area(doc).node.forEach((entry) => texts.push(entry.textContent));
  return texts;
};

const applied = (doc: Node, steps: readonly Step[]) =>
  steps.reduce((each, step) => step.apply(each).doc as Node, doc);

describe('footnote entries written again after another writer typed in one', () => {
  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 keeps the typing, the entries in the order the change wrote', () => {
    const { start, node } = area(START);
    const entries: Node[] = [];
    node.forEach((entry) => entries.unshift(entry));
    expect(entries.length).toBeGreaterThan(1);
    // As the editor's reconcile writes the area again: every entry a copy, in another order.
    const local = new Transform(START).replaceWith(start, start + node.content.size, entries).steps;
    const first = START.resolve(start + 1).start();
    const shared = new Transform(START).insert(first, schema.text('X')).steps;
    const tr = new Transform(applied(START, local));
    const rebased = rebaseSteps(tr, { base: START, local, shared, flow: true });
    expect(rebased?.lost).toBe(false);
    const typed = entryTexts(applied(START, shared));
    expect(entryTexts(tr.doc)).toEqual([...typed].reverse());
  });
});
