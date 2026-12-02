import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { DecorationSet, type EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalState, edit, mount } from '../../test/projection-fixtures.js';
import {
  createSearch,
  SEARCH_MATCH_ATTR,
  searchKey,
  searchState,
  selectNextMatch,
  setSearch,
} from '../engine/search.js';

// Paragraphs of matching words, each laid out taller the more text it holds, so typing moves the
// page breaks.
const TEXTS = Array.from({ length: 12 }, (_, index) => `word${String(index)} ab ab xab ab`);

// A random number generator that repeats its numbers for a seed.
function seeded(seed: number) {
  let value = seed;
  return (below: number) => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value % below;
  };
}

// A paragraph of a document by its index: its position and size.
function paragraphAt(doc: Node, index: number) {
  const found: { pos: number; size: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return true;
    found.push({ pos, size: node.nodeSize });
    return false;
  });
  const paragraph = found[index];
  if (!paragraph) throw new Error(`no paragraph ${String(index)}`);
  return paragraph;
}

// The search marks the pages draw, by place and kind.
function drawnMarks(view: EditorView) {
  const found: string[] = [];
  view.someProp('decorations', (decorations) => {
    const set = decorations.call(view as never, view.state);
    if (!(set instanceof DecorationSet)) return;
    for (const mark of set.find()) {
      const attrs = (mark as unknown as { type: { attrs: Record<string, string> } }).type.attrs;
      const kind = attrs[SEARCH_MATCH_ATTR];
      if (kind) found.push(`${String(mark.from)}-${String(mark.to)} ${kind}`);
    }
  });
  return found.sort();
}

// The search marks of the canonical state mapped whole onto the pages, as they were drawn before.
function mappedMarks(projection: ReturnType<typeof mount>['projection']) {
  const set = searchState(projection.state)?.decorations ?? DecorationSet.empty;
  const { map } = projection;
  return set
    .map(map.toProjectionMapping(), map.projection)
    .find()
    .map((mark) => {
      const attrs = (mark as unknown as { type: { attrs: Record<string, string> } }).type.attrs;
      return `${String(mark.from)}-${String(mark.to)} ${attrs[SEARCH_MATCH_ATTR] ?? ''}`;
    })
    .sort();
}

const commandTr = (command: typeof selectNextMatch) => (state: EditorState) => {
  let made: Transaction | null = null;
  command(state, (tr) => (made = tr));
  if (!made) throw new Error('the command did nothing');
  return made;
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('search marks on the pages', () => {
  it('DOCE-PAGINATION-7.13 draws a recorded change again only where it changed, as mapping the whole set draws it', () => {
    const { projection, drain } = mount(
      { state: canonicalState([createSearch()], TEXTS) },
      { paragraph: (node) => 200 + node.textContent.length * 8 },
    );
    drain();
    edit(projection, commandTr(setSearch('ab')));
    drain();
    expect(drawnMarks(projection.view)).toEqual(mappedMarks(projection));
    const random = seeded(3);
    const pages = () => projection.map.projection.child(0).childCount;
    const before = pages();
    // How many times the pages mapped more than a paragraph's worth of marks onto themselves.
    let wholeSets = 0;
    let counting = true;
    const original = DecorationSet.prototype.map;
    vi.spyOn(DecorationSet.prototype, 'map').mockImplementation(function (
      this: DecorationSet,
      ...args: Parameters<DecorationSet['map']>
    ) {
      const onPages = args[0] === projection.map.toProjectionMapping();
      if (counting && onPages && this.find().length > 10) wholeSets += 1;
      return original.apply(this, args);
    });
    for (let round = 0; round < 40; round += 1) {
      const { pos, size } = paragraphAt(projection.state.doc, random(TEXTS.length));
      const at = pos + 1 + random(size - 1);
      if (round % 7 === 6) edit(projection, commandTr(selectNextMatch));
      else edit(projection, (state) => state.tr.insertText(random(2) ? 'ab ' : 'xyzxyz ', at));
      drain();
      counting = false;
      expect(drawnMarks(projection.view)).toEqual(mappedMarks(projection));
      counting = true;
    }
    expect(pages()).toBeGreaterThan(before);
    expect(wholeSets).toBe(0);
    expect(searchKey.getState(projection.state)?.list.length).toBeGreaterThan(40);
  });
});
