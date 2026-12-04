import { Blob as NodeBlob } from 'node:buffer';
import { DecompressionStream as NodeDecompressionStream } from 'node:stream/web';
import type { MeasureContext } from '@chenglou/pretext';
import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { fontsourceFaces, harfBuzzWasm } from '../../test/font-files-node.js';
import { createFontFileMeasurer } from '../layout-engine/font-files/measurer.js';
import type { TextLine } from '../layout-engine/line-table.js';
import { splitTextNode } from '../model/pagination/text-split.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { createPagesTextEngine } from './text-engine.js';
import type { PagesTextEngine } from './text-engine-types.js';

const schema = createDocumentSchema();

// A small deterministic generator, so a failing seed can be laid out again.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const WORDS = [
  'a',
  'of',
  'the',
  'pages',
  'layout',
  'engine',
  'measured',
  'paragraph',
  'extraordinarily',
  'well-known',
  'x/y',
  'co-operate',
  'שלום',
  'עולם',
  'مرحبا',
  '日本語',
  '1,234.5',
  '(note)',
  'end.',
  'Supercalifragilisticexpialidociousandmorelettersthatdonotfitononelineofthepagewhateverthewidthis',
  '😀',
  'a­b­c­defghij',
  'non breaking',
  'tab\tbed',
  '—',
  // Decomposed: each accent a combining mark after its letter.
  'e\u0301te\u0301',
];

const mark = (name: string): Mark => {
  const type = schema.marks[name];
  if (!type) throw new Error(`schema lacks ${name}`);
  return type.create();
};

const MARKS: readonly (readonly Mark[])[] = [
  [],
  [mark('strong')],
  [mark('em')],
  [mark('code')],
  [mark('strong'), mark('em')],
];

// A paragraph or heading of random words in random marks, with hard breaks, tabs, double spaces,
// words longer than a line, right-to-left words, CJK, emoji and soft hyphens.
function randomBlock(seed: number): ProseMirrorNode {
  const next = random(seed);
  const heading = next() >= 0.8;
  const attrs = heading ? { level: 1 + Math.floor(next() * 3), numbered: false } : {};
  const children: ProseMirrorNode[] = [];
  const count = 20 + Math.floor(next() * 120);
  for (let index = 0; index < count; index += 1) {
    if (next() < 0.04 && children.length) {
      children.push(schema.node('hard_break'));
      if (next() < 0.2) children.push(schema.node('hard_break'));
      continue;
    }
    const word = WORDS[Math.floor(next() * WORDS.length)] ?? 'a';
    const space = next() < 0.08 ? '  ' : next() < 0.04 ? '' : ' ';
    const marks = MARKS[next() < 0.75 ? 0 : Math.floor(next() * MARKS.length)] ?? [];
    children.push(schema.text(word + space, marks));
  }
  return schema.node(heading ? 'heading' : 'paragraph', { dataId: 'p1', ...attrs }, children);
}

const aligned = (alignment: string) =>
  JSON.parse(
    JSON.stringify(BASE_TEMPLATE).replaceAll('"alignment":"left"', `"alignment":"${alignment}"`),
  ) as typeof BASE_TEMPLATE;

const engineFor = (alignment: string) => createPagesTextEngine({ template: aligned(alignment) });

const shown = (line: TextLine, shift = 0) => ({
  from: line.from + shift,
  to: line.to + shift,
  width: line.width,
  left: line.left,
  height: line.height,
  end: line.end,
});

const linesOf = (
  engine: PagesTextEngine,
  node: ProseMirrorNode,
  next?: ProseMirrorNode,
): readonly TextLine[] =>
  engine.lines(node, next ? { scope: null, next } : { scope: null })?.lines ?? [];

// Splits a block at each line start a split allows, as `splitParagraph` and `breakToTail` do,
// and gives each split's parts as the pages lay them out, beside the whole block's lines.
function* splits(engine: PagesTextEngine, node: ProseMirrorNode) {
  const whole = linesOf(engine, node);
  for (let index = 1; index < whole.length; index += 1) {
    const at = whole[index]?.from ?? 0;
    if (at <= 0 || at >= node.content.size || at === whole[index - 1]?.from) continue;
    // A split after a hard break moves the break to the second part (DOCE-PAGINATION-3.6).
    const before = node.childBefore(at);
    const afterBreak =
      before.node?.type.name === 'hard_break' &&
      before.offset + before.node.nodeSize === at &&
      before.offset > 0;
    const cut = afterBreak ? before.offset : at;
    const [head, tail] = splitTextNode(node, { end: cut, next: cut, headHeight: 0, tailHeight: 0 });
    // A part continues into the next unless the next starts at the moved break (`continuingParts`).
    const headLines = linesOf(engine, head, afterBreak ? undefined : tail);
    // The tail's moved break starts no line.
    const tailLines = linesOf(engine, tail).map((line) =>
      afterBreak && line.from === 0 ? { ...line, from: 1 } : line,
    );
    yield { whole, index, at, cut, afterBreak, headLines, tailLines };
  }
}

describe('split parts on the whole block’s lines', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it.each(['left', 'justify', 'center', 'right'])(
    'DOCE-PAGINATION-3.7 lays each part of a random block out on the whole block’s lines (%s)',
    (alignment) => {
      const engine = engineFor(alignment);
      let checked = 0;
      for (let seed = 1; seed <= 400; seed += 1) {
        const node = randomBlock(seed);
        for (const split of splits(engine, node)) {
          const { whole, index, cut, afterBreak, headLines, tailLines } = split;
          checked += 1;
          const head = whole.slice(0, index).map((line) => shown(line));
          // A head that a moved break ends draws that line as the block's last.
          const last = head.at(-1);
          if (afterBreak && last) head[head.length - 1] = { ...last, to: cut, end: 'end' };
          expect(
            headLines.map((line) => shown(line)),
            `seed ${String(seed)} at ${String(cut)}`,
          ).toEqual(head);
          const tail = whole.slice(index).map((line) => shown(line, -cut));
          expect(
            tailLines.map((line) => shown(line)),
            `seed ${String(seed)} at ${String(cut)}`,
          ).toEqual(tail);
        }
      }
      // Every line start a split allows in 400 blocks.
      expect(checked).toBe(4727);
      engine.destroy();
    },
  );

  it('DOCE-PAGINATION-3.7 keeps a part that ends inside inline code on the lines it was given', () => {
    // Seed 288, whose fourth line ends inside `co-operate`, after `co-`: alone, the part's code
    // element would end there and fit its end padding too, which takes the line one more.
    const engine = engineFor('left');
    const node = randomBlock(288);
    const split = [...splits(engine, node)].find(({ at }) => at === 233);
    expect(split?.whole[3]).toMatchObject({ from: 128, to: 233, end: 'wrap' });
    const height = (lines: readonly TextLine[]) =>
      lines.reduce((sum, { height }) => sum + height, 0);
    expect(split?.headLines.length).toBe(4);
    expect(height(split?.headLines ?? [])).toBe(height(split?.whole.slice(0, 4) ?? []));
    engine.destroy();
  });
});

describe('split parts on the whole block’s lines, in a served font', () => {
  // Arimo's real widths, kerning and soft hyphens, which the fake Canvas does not have.
  const FAMILY = 'Body';
  let context: () => MeasureContext;

  beforeAll(async () => {
    // jsdom's Blob cannot stream nor inflate, which reading a WOFF file needs.
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('DecompressionStream', NodeDecompressionStream);
    const measurer = await createFontFileMeasurer({
      wasm: harfBuzzWasm(),
      faces: fontsourceFaces('arimo', FAMILY),
    });
    context = () => measurer.createContext() as unknown as MeasureContext;
    vi.unstubAllGlobals();
  });

  it.each(['left', 'justify'])(
    'DOCE-PAGINATION-3.7 lays each part out on the whole block’s lines, a soft hyphen counted (%s)',
    (alignment) => {
      const template = JSON.parse(
        JSON.stringify(aligned(alignment)).replaceAll(
          /"(?:Arial|Courier New)"/gu,
          JSON.stringify(FAMILY),
        ),
      ) as typeof BASE_TEMPLATE;
      const engine = createPagesTextEngine({
        template,
        measureContext: context,
        isFontServed: (family) => family === FAMILY,
      });
      let atSoftHyphen = 0;
      for (let seed = 1; seed <= 150; seed += 1) {
        const node = randomBlock(seed);
        for (const { whole, index, cut, afterBreak, headLines, tailLines } of splits(
          engine,
          node,
        )) {
          const head = whole.slice(0, index).map((line) => shown(line));
          const last = head.at(-1);
          if (afterBreak && last) head[head.length - 1] = { ...last, to: cut, end: 'end' };
          const where = `seed ${String(seed)} at ${String(cut)}`;
          expect(
            headLines.map((line) => shown(line)),
            where,
          ).toEqual(head);
          expect(
            tailLines.map((line) => shown(line)),
            where,
          ).toEqual(whole.slice(index).map((line) => shown(line, -cut)));
          if (node.textBetween(cut - 1, cut) === '\u00ad') atSoftHyphen += 1;
        }
      }
      // Parts that end at a soft hyphen, whose last line counts the hyphen it is drawn with.
      expect(atSoftHyphen).toBeGreaterThan(0);
      engine.destroy();
    },
  );
});
