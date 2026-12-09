import type { Node } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  type Mapping,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  StepMap,
} from 'prosemirror-transform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import {
  changedNodes,
  changedRanges,
  mapRangesToEnd,
  type RangeAfter,
  type RangeSides,
  replacedEnds,
  stepSpan,
} from './changed-ranges.js';

// ProseMirror's internal mapping of one position, which both `map` and `mapResult` run.
declare module 'prosemirror-transform' {
  interface StepMap {
    _map(pos: number, assoc: number, simple: boolean): number;
  }
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

function stateOf(count: number) {
  const content = Array.from({ length: count }, (_, index) => paragraph(`Block ${String(index)}`));
  const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
  return EditorState.create({ doc });
}

// The position of each paragraph in a document.
function paragraphs(state: EditorState): number[] {
  const found: number[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph') found.push(pos);
    return node.type.name !== 'paragraph';
  });
  return found;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// Each range walked with `nodesBetween`, a node seen again keeping its first answer.
const perRange = (tr: Transaction, descend: (node: Node) => boolean) => {
  const seen = new Map<number, boolean>();
  for (const { from, to } of changedRanges([tr])) {
    const start = Math.max(0, Math.min(from, tr.doc.content.size));
    const end = Math.min(tr.doc.content.size, Math.max(to, start + 1));
    tr.doc.nodesBetween(start, end, (node, pos) => {
      const known = seen.get(pos);
      if (known !== undefined) return known;
      seen.set(pos, descend(node));
      return descend(node);
    });
  }
  return [...seen.keys()].sort((a, b) => a - b);
};

describe('changedNodes', () => {
  it('DOCE-LABS-2.3 honors a pruned container across every changed range', () => {
    const state = stateOf(2);
    const tr = state.tr;
    for (const pos of paragraphs(state)) tr.setNodeAttribute(pos, 'className', 'changed');
    const visited: string[] = [];
    changedNodes(tr.doc, [tr], (node) => {
      visited.push(node.type.name);
      return node.type.name !== 'page_content';
    });
    expect(visited).toEqual(['page_section', 'page', 'page_content']);
  });

  it('DOCE-LABS-2.3 visits the nodes walking each range from the start would, in one walk', () => {
    const prunes = [
      () => true,
      (node: Node) => !node.isTextblock,
      (node: Node) => node.type.name !== 'page_content',
    ];
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = randomOf(seed);
      const tr = stateOf(12).tr;
      for (let step = 0; step < 1 + Math.floor(random() * 10); step += 1) randomEdit(tr, random);
      for (const descend of prunes) {
        const walked: number[] = [];
        changedNodes(tr.doc, [tr], (node, pos) => {
          walked.push(pos);
          return descend(node);
        });
        expect(walked, `seed ${String(seed)}`).toEqual(perRange(tr, descend));
      }
    }
  });
});

describe('changedRanges', () => {
  it('DOCE-LABS-2.3 maps a range only through the later steps that move positions', () => {
    const state = stateOf(400);
    const tr = state.tr;
    for (const pos of paragraphs(state)) tr.setNodeAttribute(pos, 'dataId', null);
    for (const pos of paragraphs(state)) tr.setNodeMarkup(pos, undefined, { dataId: null });
    const mapped = vi.spyOn(StepMap.prototype, 'map');
    const ranges = changedRanges([tr]);
    // Neither an attribute's step nor a node's markup moves a position: nothing is mapped.
    expect(mapped).not.toHaveBeenCalled();
    expect(ranges).toHaveLength(400 + 800);
  });

  it('DOCE-LABS-2.3 still maps a range through a later step that inserts or deletes', () => {
    const state = stateOf(3);
    const [first = 0, second = 0] = paragraphs(state);
    const tr = state.tr.setNodeAttribute(second, 'dataId', null);
    tr.insertText('ab', first + 1);
    tr.setNodeMarkup(first, undefined, { dataId: null });
    tr.delete(first + 1, first + 2);
    const ranges = changedRanges([tr]);
    // The attribute step's node moved two forward with the insert and one back with the delete.
    expect(ranges[0]).toEqual({ from: second + 1, to: second + 2 });
    expect(ranges.at(-1)).toEqual({ from: first + 1, to: first + 1 });
  });

  it('DOCE-LABS-2.3 maps a range through a step that replaces one token by two', () => {
    const state = stateOf(3);
    const [first = 0, second = 0] = paragraphs(state);
    const tr = state.tr.setNodeAttribute(second, 'dataId', null);
    // One character replaced by two: the same start, but every later position moves one forward,
    // the attribute step's node with them.
    tr.insertText('xy', first + 1, first + 2);
    expect(changedRanges([tr])[0]).toEqual({ from: second + 1, to: second + 2 });
  });
});

// The quadratic mappings `changedRanges` replaced, kept here to compare with it. The list joins'
// positions: each step's replaced ranges, mapped through every later step, the start kept before
// what is inserted at it and the end after.
function joinPositions(transactions: readonly Transaction[]): number[] {
  const positions: number[] = [];
  transactions.forEach((tr, index) => {
    const later = transactions.slice(index + 1);
    const map = (pos: number, side: number) =>
      later.reduce((at, next) => next.mapping.map(at, side), pos);
    tr.mapping.maps.forEach((stepMap, step) => {
      stepMap.forEach((...range) => {
        const [, , start, end] = range;
        const rest = tr.mapping.slice(step + 1);
        const from = map(rest.map(start, -1), -1);
        positions.push(from, Math.max(from, map(rest.map(end, 1), 1)));
      });
    });
  });
  return positions;
}
const spanOf = (step: Step, after: Mapping) => {
  const span = (from: number, to: number) => ({
    from: after.map(from, -1),
    to: Math.max(after.map(from, -1), after.map(to, 1)),
  });
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
    return [span(step.from, step.to)];
  }
  if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return [];
  const map = step.getMap();
  return [span(map.map(step.from, -1), map.map(step.to, 1))];
};

// The comment anchors' ranges: each replacing or marking step's span, mapped through every later
// step.
function anchorRanges(tr: Transaction) {
  return tr.steps.flatMap((step, index) => spanOf(step, tr.mapping.slice(index + 1)));
}

// A seeded random number generator, so a failing run can be repeated.
function randomOf(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

// A random edit: typing, deleting within or across blocks, a mark added or removed, a block's
// markup or attribute changed, or a block split.
function randomEdit(tr: Transaction, random: () => number) {
  const blocks = paragraphs(EditorState.create({ doc: tr.doc }));
  const pick = () => blocks[Math.floor(random() * blocks.length)] ?? 0;
  const at = pick();
  const strong = documentSchema.marks.strong;
  if (!strong) throw new Error('The schema has strong');
  const edits = [
    () => tr.insertText('ab', at + 1),
    () => tr.delete(at + 1, at + 3),
    () => tr.delete(at + 2, Math.max(at + 2, pick() + 2)),
    () => tr.addMark(at + 1, at + 4, strong.create()),
    () => tr.removeMark(at + 1, at + 3, strong),
    () => tr.setNodeMarkup(at, undefined, { dataId: null }),
    () => tr.setNodeAttribute(at, 'dataId', null),
    () => tr.split(at + 2),
    // A block replaced by a copy of its own size, as a layout patches a changed block.
    () => tr.replaceWith(at + 1, at + 3, documentSchema.text(tr.doc.textBetween(at + 1, at + 3))),
  ];
  edits[Math.floor(random() * edits.length)]?.();
}

describe('changedRanges for the list joins and the comment anchors', () => {
  it('DOCE-EDITING-2.2 DOCE-COMMENTS-1.8 gives the ranges every later step would map to', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = randomOf(seed);
      let state = stateOf(12);
      const transactions: Transaction[] = [];
      for (let count = 0; count < 3; count += 1) {
        const tr = state.tr;
        for (let step = 0; step < 1 + Math.floor(random() * 8); step += 1) randomEdit(tr, random);
        transactions.push(tr);
        state = state.apply(tr);
      }
      expect(replacedEnds(transactions), `seed ${String(seed)}`).toEqual(
        joinPositions(transactions),
      );
      for (const tr of transactions) {
        expect(changedRanges([tr], stepSpan), `seed ${String(seed)}`).toEqual(anchorRanges(tr));
      }
    }
  });

  it('DOCE-EDITING-2.2 DOCE-COMMENTS-1.8 maps a transaction of N markup steps about N times', () => {
    const state = stateOf(200);
    const tr = state.tr;
    for (const pos of paragraphs(state)) tr.setNodeMarkup(pos, undefined, { dataId: null });
    const mapped = vi.spyOn(StepMap.prototype, '_map');
    replacedEnds([tr]);
    changedRanges([tr], stepSpan);
    // One map of each step's own span; none through the later steps, which move nothing.
    expect(mapped.mock.calls.length).toBeLessThanOrEqual(2 * 200);
    mapped.mockClear();
    joinPositions([tr]);
    anchorRanges(tr);
    expect(mapped.mock.calls.length).toBeGreaterThan(200 * 200);
  });

  it('DOCE-EDITING-2.2 DOCE-COMMENTS-1.8 maps a layout of N same-size patches from the last about N times', () => {
    const state = stateOf(200);
    const tr = state.tr;
    for (const pos of paragraphs(state).reverse()) {
      tr.replaceWith(pos + 1, pos + 3, documentSchema.text(tr.doc.textBetween(pos + 1, pos + 3)));
    }
    const mapped = vi.spyOn(StepMap.prototype, '_map');
    const ranges = changedRanges([tr], stepSpan);
    expect(mapped.mock.calls.length).toBeLessThanOrEqual(2 * 200);
    mapped.mockClear();
    expect(ranges).toEqual(anchorRanges(tr));
    expect(mapped.mock.calls.length).toBeGreaterThan(200 * 200);
  });
});

// Each range mapped through every map after its own, one by one.
function mappedOneByOne(
  maps: readonly StepMap[],
  ranges: readonly RangeAfter[],
  sides: RangeSides,
) {
  return ranges.map(({ from, to, after }) =>
    maps.slice(after + 1).reduce(
      (range, map) => ({
        from: map.map(range.from, sides.from),
        to: map.map(range.to, sides.to),
      }),
      { from, to },
    ),
  );
}

// A replace all: each match of "Block" replaced by `replacement`, from the last match or the first,
// with each replacement's range found after its own step.
function replaceAllOf(
  count: number,
  { replacement, fromLast }: { replacement: string; fromLast: boolean },
) {
  const state = stateOf(count);
  const tr = state.tr;
  const starts = paragraphs(state).map((pos) => pos + 1);
  const found: RangeAfter[] = [];
  for (const start of fromLast ? starts.toReversed() : starts) {
    const from = tr.mapping.map(start);
    tr.replaceWith(from, from + 'Block'.length, documentSchema.text(replacement));
    found.push({ from, to: from + replacement.length, after: tr.steps.length - 1 });
  }
  return { maps: tr.mapping.maps, found };
}

describe('mapRangesToEnd', () => {
  const sides: RangeSides[] = [
    { from: -1, to: 1 },
    { from: 1, to: -1 },
  ];

  it('DOCE-LABS-2.3 DOCE-SEARCH-1.3 maps each range as every later map would, in the order given', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const random = randomOf(seed);
      const tr = stateOf(12).tr;
      const found: RangeAfter[] = [];
      for (let step = 0; step < 2 + Math.floor(random() * 10); step += 1) {
        randomEdit(tr, random);
        const after = tr.steps.length - 1;
        tr.mapping.maps[after]?.forEach((...[, , from, to]) => found.push({ from, to, after }));
        if (random() < 0.3) found.push({ from: 1, to: tr.doc.content.size - 1, after });
      }
      found.reverse();
      for (const side of sides) {
        expect(mapRangesToEnd(tr.mapping.maps, found, side), `seed ${String(seed)}`).toEqual(
          mappedOneByOne(tr.mapping.maps, found, side),
        );
      }
    }
  });

  it('DOCE-LABS-2.3 DOCE-SEARCH-1.3 maps the ranges of a replace all of N matches about N times', () => {
    for (const replacement of ['Blk', 'BLOCK', 'Paragraph']) {
      for (const fromLast of [true, false]) {
        const { maps, found } = replaceAllOf(300, { replacement, fromLast });
        const mapped = vi.spyOn(StepMap.prototype, '_map');
        const ranges = mapRangesToEnd(maps, found);
        expect(mapped.mock.calls.length, `${replacement} ${String(fromLast)}`).toBeLessThanOrEqual(
          2 * 300,
        );
        mapped.mockRestore();
        expect(ranges).toEqual(mappedOneByOne(maps, found, { from: -1, to: 1 }));
      }
    }
  });
});
