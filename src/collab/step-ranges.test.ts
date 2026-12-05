// @vitest-environment node
import type { Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { changedRanges } from './step-ranges.js';

const SEEDS = 2000;

function node(name: string, content: Node[] = []): Node {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(`No node type ${name}.`);
  return type.create(null, content);
}

function strong() {
  const type = documentSchema.marks.strong;
  if (!type) throw new Error('No strong mark.');
  return type.create();
}

const start = () =>
  node('doc', [
    node('paragraph', [documentSchema.text('abcdefghijklmnopqrstuvwxyz')]),
    node('paragraph', [documentSchema.text('ABCDEFGHIJ')]),
  ]);

// Where each text block's content starts and ends.
function textblockSpans(doc: Node): [number, number][] {
  const spans: [number, number][] = [];
  doc.descendants((child, pos) => {
    if (child.isTextblock) spans.push([pos + 1, pos + 1 + child.content.size]);
    return !child.isTextblock;
  });
  return spans;
}

// One random step: typing, deleting, replacing, formatting, a split or a deletion across blocks.
function randomStep(tr: Transform, random: () => number): void {
  const spans = textblockSpans(tr.doc);
  const pick = <T>(list: readonly T[]) => expectPresent(list[Math.floor(random() * list.length)]);
  const [from, to] = pick(spans);
  const at = from + Math.floor(random() * (to - from + 1));
  const end = Math.min(to, at + Math.floor(random() * 4));
  const roll = random();
  if (roll < 0.4) tr.insert(at, documentSchema.text('XYZ'.slice(0, 1 + Math.floor(random() * 3))));
  else if (roll < 0.7 && end > at) tr.delete(at, end);
  else if (roll < 0.85) tr.replaceWith(at, end, documentSchema.text('Q'));
  else if (roll < 0.92 && end > at) tr.addMark(at, end, strong());
  else if (roll < 0.96) tr.split(at);
  else {
    const ends = spans.flat();
    const [a, b] = [pick(ends), pick(ends)];
    if (a !== b) tr.delete(Math.min(a, b), Math.max(a, b));
  }
}

// The blocks of a document, each as its type and text, which the ranges must rebuild.
const shape = (doc: Node) => {
  const blocks: string[] = [];
  doc.forEach((child) => blocks.push(`${child.type.name}:${child.textContent}`));
  return blocks.join('|');
};

describe('the ranges steps changed', () => {
  it('DOCE-COLLAB-4.12 rebuild the document a run of steps leads to from the one it started on', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const random = seededRandom(seed);
      const base = start();
      const tr = new Transform(base);
      const count = 1 + Math.floor(random() * 6);
      for (let step = 0; step < count; step += 1) randomStep(tr, random);
      const ranges = changedRanges(tr.steps);
      let rebuilt = base;
      let shift = 0;
      ranges.forEach((range, index) => {
        if (index > 0) expect(range.fromA).toBeGreaterThan((ranges[index - 1]?.toA ?? 0) - 1);
        rebuilt = rebuilt.replace(
          range.fromA + shift,
          range.toA + shift,
          tr.doc.slice(range.fromB, range.toB),
        );
        shift += range.toB - range.fromB - (range.toA - range.fromA);
      });
      expect(shape(rebuilt), `seed ${String(seed)}`).toBe(shape(tr.doc));
    }
  });

  it('DOCE-COLLAB-4.12 give a run of typing as one range from where it started', () => {
    const tr = new Transform(start());
    for (const [index, letter] of Array.from('that ').entries()) {
      tr.insert(5 + index, documentSchema.text(letter));
    }
    expect(changedRanges(tr.steps)).toEqual([{ fromA: 5, toA: 5, fromB: 5, toB: 10 }]);
  });

  it('DOCE-COLLAB-4.12 give a replacement as the whole old range and the whole new text', () => {
    const tr = new Transform(start());
    tr.replaceWith(3, 5, documentSchema.text('1'));
    tr.insert(4, documentSchema.text('5'));
    expect(changedRanges(tr.steps)).toEqual([{ fromA: 3, toA: 5, fromB: 3, toB: 5 }]);
  });

  it('DOCE-COLLAB-4.12 give no range for a change of formatting', () => {
    const tr = new Transform(start()).addMark(2, 6, strong());
    expect(changedRanges(tr.steps)).toEqual([]);
  });
});
