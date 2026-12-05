// A local change that wrote a page's footnote entries again, made again after another writer typed
// in an entry (DOCE-COLLAB-4.13): the order comes from the change, the text from the shared steps.

import { Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, type Step, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import footnotes from '../../test/fixtures/documents/footnotes-in-structures.json' with { type: 'json' };
import { expectPresent } from '../../test/narrowing.js';
import type { DocumentFile } from '../model/index.js';
import { rebaseSteps } from './rebase.js';
import { entriesAsShared } from './rebase-footnotes.js';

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
  steps.reduce((each, step) => expectPresent(step.apply(each).doc), doc);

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
    const rebased = rebaseSteps(tr, { base: START, local, shared });
    expect(rebased?.lost).toBe(false);
    const typed = entryTexts(applied(START, shared));
    expect(entryTexts(tr.doc)).toEqual([...typed].reverse());
  });

  it('DOCE-COLLAB-4.13 DOCE-FOOTNOTES-1.9 keeps an entry another writer added among the entries written again', () => {
    const { start, node } = area(START);
    const entries: Node[] = [];
    node.forEach((entry) => entries.push(entry));
    // Grace adds a footnote's entry between the first two; Ada's editor, meanwhile, writes the
    // area again, every entry a copy, as its reconcile does.
    const entry = schema.nodes['footnote_entry'];
    if (!entry || !entries[0]) throw new Error('No footnote entries.');
    const added = entry.create({ footnoteId: 'fn-b0000001' }, schema.text('Grace’s note'));
    const between = start + entries[0].nodeSize;
    const shared = new Transform(START).insert(between, added).steps;
    const local = new Transform(START).replaceWith(start, start + node.content.size, entries).steps;
    const tr = new Transform(applied(START, local));
    const rebased = rebaseSteps(tr, { base: START, local, shared });
    expect(rebased?.lost).toBe(false);
    expect(entryTexts(tr.doc)).toEqual(entryTexts(applied(START, shared)));
  });

  it('DOCE-COLLAB-4.13 DOCE-FOOTNOTES-1.3 deletes again an entry another writer deleted, which the entries written again copied', () => {
    const { start, node } = area(START);
    const entries: Node[] = [];
    node.forEach((entry) => entries.push(entry));
    const [first, second] = entries;
    if (!first || !second) throw new Error('No footnote entries.');
    // Grace deletes the first footnote's marker and its editor its entry; Ada's editor, meanwhile,
    // writes the area again without the second footnote's entry, every other entry a copy.
    let marker = -1;
    START.descendants((each, pos) => {
      const cites = each.type.name === 'footnote_reference';
      if (cites && each.attrs.footnoteId === first.attrs.footnoteId) marker = pos;
      return marker < 0;
    });
    const shared = new Transform(START)
      .delete(start, start + first.nodeSize)
      .delete(marker, marker + 1).steps;
    const kept = entries.filter((entry) => entry !== second);
    const local = new Transform(START).replaceWith(start, start + node.content.size, kept).steps;
    const tr = new Transform(applied(START, local));
    const rebased = rebaseSteps(tr, { base: START, local, shared });
    expect(rebased?.lost).toBe(false);
    expect(entryTexts(tr.doc)).toEqual(entries.slice(2).map((entry) => entry.textContent));
  });
});

describe('a footnote entry the change inserted, then wrote again with the others', () => {
  it('DOCE-COLLAB-4.13 DOCE-FOOTNOTES-1.3 keeps one entry when the entries written again end before it', () => {
    const { start, node } = area(START);
    const entries: Node[] = [];
    node.forEach((entry) => entries.push(entry));
    const entry = schema.nodes['footnote_entry'];
    if (!entry) throw new Error('No footnote entries.');
    // Ada's editor inserted a new footnote's entry after the last, then wrote the area again with
    // it; made again after another writer's change, the writing ends where the new entry starts.
    const end = start + node.content.size;
    const added = entry.create({ footnoteId: 'fn-a0000009' });
    const prior = new Transform(START).insert(end, added).doc;
    const step = new ReplaceStep(start, end, new Slice(Fragment.from([...entries, added]), 0, 0));
    const tr = new Transform(prior).step(step);
    entriesAsShared(tr, { prior, origin: prior, step });
    const ids: string[] = [];
    area(tr.doc).node.forEach((each) => ids.push(String(each.attrs.footnoteId)));
    expect(ids).toEqual([...entries, added].map((each) => String(each.attrs.footnoteId)));
  });
});

describe('a footnote entry deleted locally, after another writer wrote the entries again', () => {
  it('DOCE-COLLAB-4.13 DOCE-FOOTNOTES-1.9 deletes that footnote’s entry again, never another’s', () => {
    const { start, node } = area(START);
    const entries: Node[] = [];
    node.forEach((entry) => entries.push(entry));
    const [first] = entries;
    if (!first || entries.length < 3) throw new Error('Too few footnote entries.');
    // Grace's editor writes the area again, the entries in another order; Ada's, meanwhile, deletes
    // the first footnote's entry, as it does once that footnote's marker went.
    const shared = new Transform(START).replaceWith(start, start + node.content.size, [
      ...entries.slice(1).reverse(),
      first,
    ]).steps;
    const local = new Transform(START).delete(start, start + first.nodeSize).steps;
    const tr = new Transform(applied(START, local));
    const rebased = rebaseSteps(tr, { base: START, local, shared });
    expect(rebased?.lost).toBe(false);
    const ids = (doc: Node) => {
      const all: string[] = [];
      area(doc).node.forEach((entry) => all.push(String(entry.attrs.footnoteId)));
      return all;
    };
    const left = ids(applied(START, shared)).filter((id) => id !== String(first.attrs.footnoteId));
    expect(ids(tr.doc)).toEqual(left);
  });
});

// A paragraph with a footnote marker between two sentences, and the footnote's entry.
const NOTED = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'one two three' },
            {
              type: 'footnote',
              attrs: { id: 'fn-a0000002', elementId: 'a0000003' },
              content: [{ type: 'text', text: 'A note.' }],
            },
            { type: 'text', text: ' four five six' },
          ],
        },
      ],
    },
  ],
} as unknown as DocumentFile);

// Where a text starts in a document, the first time.
function positionOf(doc: Node, value: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  if (at < 0) throw new Error(`No text ${value}.`);
  return at;
}

const markers = (doc: Node) => {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === 'footnote_reference') count += 1;
  });
  return count;
};

describe('a footnote marker a local deletion took, after another writer deleted the text around it', () => {
  it('DOCE-COLLAB-4.13 DOCE-FOOTNOTES-1.9 deletes the marker again with the entry the change deleted', () => {
    const note = positionOf(NOTED, ' four');
    expect(NOTED.nodeAt(note - 1)?.type.name).toBe('footnote_reference');
    // Grace deletes the words on both sides of the marker; Ada, meanwhile, from inside the words
    // before it into those after it, and her editor deletes the marker's entry.
    const shared = new Transform(NOTED)
      .delete(note, note + ' four'.length)
      .delete(positionOf(NOTED, 'two'), note - 1).steps;
    const { start, node } = area(NOTED);
    const local = new Transform(NOTED)
      .delete(start, start + node.content.size)
      .delete(positionOf(NOTED, 'wo three'), note + ' fo'.length).steps;
    const tr = new Transform(applied(NOTED, local));
    const rebased = rebaseSteps(tr, { base: NOTED, local, shared });
    expect(rebased?.lost).toBe(false);
    expect(markers(applied(NOTED, shared))).toBe(1);
    expect(markers(tr.doc)).toBe(0);
    expect(entryTexts(tr.doc)).toEqual([]);
    expect(tr.doc.textBetween(0, tr.doc.content.size)).toBe('one  five six');
  });
});
