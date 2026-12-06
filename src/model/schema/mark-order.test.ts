import { Fragment, type Mark, type Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../../test/narrowing.js';
import {
  addMarkInOrder,
  compareMarks,
  isSelfOverlapping,
  orderDocumentMarks,
  orderMarks,
} from './mark-order.js';

const { marks, nodes } = documentSchema;
const comment = (id: string) => expectPresent(marks.comment_highlight?.create({ commentId: id }));
const insertion = (id: string) =>
  expectPresent(marks.insertion?.create({ dataId: id, dataAuthor: 'ada' }));
const strong = expectPresent(marks.strong?.create());

// A paragraph whose text "Alpha blue" carries `held` on its last word, in the given order. A
// transform on it counts positions in its content: "blue" is 6 to 10.
function paragraphWith(held: readonly Mark[]): Node {
  return expectPresent(
    nodes.paragraph?.create(null, [
      documentSchema.text('Alpha '),
      documentSchema.text('blue', held),
    ]),
  );
}

const ids = (node: Node | null | undefined) =>
  (node?.marks ?? []).map((mark) => String(mark.attrs.dataId ?? mark.attrs.commentId));

function addAll(doc: Node, added: readonly Mark[]): Node {
  const tr = new Transform(doc);
  for (const mark of added) addMarkInOrder(tr, { from: 0, to: 10 }, mark);
  return tr.doc;
}

const copied = (count: number) => {
  const changed = paragraphWith([comment('c2'), comment('c1')]);
  const unchanged = paragraphWith([]);
  const doc = nodes.page_content?.create(null, [
    changed,
    ...Array<Node>(count - 1).fill(unchanged),
  ]);
  if (!doc) throw new Error('Expected a page content node');
  const append = vi.spyOn(Fragment.prototype, 'append');
  const ordered = orderDocumentMarks(doc);
  const childVisits = append.mock.contexts.reduce<number>(
    (sum, fragment) => sum + expectInstance(fragment, Fragment).childCount,
    0,
  );
  append.mockRestore();
  expect(ordered.childCount).toBe(count);
  expect(ids(ordered.firstChild?.lastChild)).toEqual(['c1', 'c2']);
  expect(ordered.lastChild).toBe(unchanged);
  return childVisits;
};

describe('mark order', () => {
  it('DOCE-SCHEMA-5.1 tells the mark types that overlap themselves', () => {
    expect(marks.comment_highlight && isSelfOverlapping(marks.comment_highlight)).toBe(true);
    expect(marks.insertion && isSelfOverlapping(marks.insertion)).toBe(true);
    expect(marks.deletion && isSelfOverlapping(marks.deletion)).toBe(true);
    expect(marks.strong && isSelfOverlapping(marks.strong)).toBe(false);
  });

  it('DOCE-SCHEMA-5.1 orders marks of one type by id, then by their other attributes', () => {
    expect(compareMarks(comment('a'), comment('b'))).toBeLessThan(0);
    expect(compareMarks(insertion('b'), insertion('a'))).toBeGreaterThan(0);
    expect(compareMarks(comment('a'), comment('a'))).toBe(0);
    const resolved = marks.comment_highlight?.create({ commentId: 'a', commentState: 'resolved' });
    expect(resolved && compareMarks(comment('a'), resolved)).not.toBe(0);
  });

  it('DOCE-SCHEMA-5.1 sorts a mark set by type, then overlapping marks by id', () => {
    const set = [strong, comment('c2'), comment('c1')];
    expect(orderMarks(set).map((mark) => String(mark.attrs.commentId ?? mark.type.name))).toEqual([
      'strong',
      'c1',
      'c2',
    ]);
    const ordered = [strong, comment('c1'), comment('c2')];
    expect(orderMarks(ordered)).toBe(ordered);
  });

  it('DOCE-SCHEMA-5.1 gives equal documents whichever order marks are added in', () => {
    const doc = paragraphWith([]);
    const forward = addAll(doc, [comment('c1'), comment('c2'), comment('c3')]);
    const backward = addAll(doc, [comment('c3'), comment('c1'), comment('c2')]);
    expect(forward.eq(backward)).toBe(true);
    expect(ids(forward.firstChild)).toEqual(['c1', 'c2', 'c3']);
  });

  it('DOCE-SCHEMA-5.1 orders the marks a range already held where only part of it gets the new one', () => {
    const doc = addAll(paragraphWith([]), [comment('c2')]);
    const tr = new Transform(doc);
    addMarkInOrder(tr, { from: 6, to: 10 }, comment('c1'));
    expect(ids(tr.doc.nodeAt(0))).toEqual(['c2']);
    expect(ids(tr.doc.nodeAt(6))).toEqual(['c1', 'c2']);
  });

  it('DOCE-SCHEMA-5.1 adds a mark that excludes itself as ProseMirror does', () => {
    const doc = paragraphWith([]);
    const tr = new Transform(doc);
    addMarkInOrder(tr, { from: 0, to: 10 }, strong);
    expect(tr.doc.eq(new Transform(doc).addMark(0, 10, strong).doc)).toBe(true);
  });

  it('DOCE-SCHEMA-5.1 puts a document in canonical order and joins the runs that then match', () => {
    const doc = expectPresent(
      nodes.paragraph?.create(null, [
        documentSchema.text('Alpha ', [comment('c2'), comment('c1')]),
        documentSchema.text('blue', [comment('c1'), comment('c2')]),
      ]),
    );
    const ordered = orderDocumentMarks(doc);
    expect(ordered.childCount).toBe(1);
    expect(ids(ordered.firstChild)).toEqual(['c1', 'c2']);
    expect(orderDocumentMarks(ordered)).toBe(ordered);
  });

  it('DOCE-SCHEMA-5.1 rebuilds changed fragments in work proportional to their child count', () => {
    expect(copied(2000)).toBeLessThanOrEqual(copied(500) * 5 + 2000);
  });

  it('DOCE-SCHEMA-5.1 orders the marks of an inline node that holds content, as of a run', () => {
    const math = expectPresent(
      nodes.math_inline?.create(null, documentSchema.text('x^2'), [comment('c2'), comment('c1')]),
    );
    const doc = expectPresent(nodes.paragraph?.create(null, [documentSchema.text('Alpha '), math]));
    const ordered = orderDocumentMarks(doc);
    expect(ids(ordered.lastChild)).toEqual(['c1', 'c2']);
    expect(orderDocumentMarks(ordered)).toBe(ordered);
  });

  it('DOCE-SUGGESTIONS-1.6 orders overlapping suggested insertions by suggestion id', () => {
    const reversed = paragraphWith([insertion('s2'), insertion('s1')]);
    expect(ids(reversed.child(1))).toEqual(['s2', 's1']);
    const ordered = orderDocumentMarks(reversed);
    expect(ids(ordered.child(1))).toEqual(['s1', 's2']);
    const doc = paragraphWith([]);
    expect(
      addAll(doc, [insertion('s2'), insertion('s1')]).eq(
        addAll(doc, [insertion('s1'), insertion('s2')]),
      ),
    ).toBe(true);
  });
});
