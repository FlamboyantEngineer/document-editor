import { describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { findNode, parseMarkup } from '../../test/document-markup.js';
import { harfBuzzWasm, referenceFaces, scriptFaces } from '../../test/font-files-node.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { createPagesTextEngine } from '../pagination/text-engine.js';
import { graphemeSegmenter } from '../utils/segmentation.js';
import { createFontFileMeasurer } from './font-files/measurer.js';
import { isLoneCluster, type ReserveCluster, reservedBoxes } from './reserved-boxes.js';

const FONT = '400 12px "Lab Geist"';

const measurer = () =>
  createFontFileMeasurer({ wasm: harfBuzzWasm(), faces: [...referenceFaces(), ...scriptFaces()] });

// The same answers in one font, whatever font the engine asks in.
const inFont = (reserve: ReserveCluster): ReserveCluster =>
  Object.assign((cluster: string) => reserve(cluster, FONT), {
    none: (text: string) => reserve.none?.(text, FONT) ?? false,
  });

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

describe('DOCE-PAGINATION-12.4 reserved boxes of plain text', () => {
  it('classifies an unseen code unit in one segmentation and reuses the answer', () => {
    const segment = vi.spyOn(graphemeSegmenter(), 'segment');
    try {
      const code = '·'.charCodeAt(0);
      expect(isLoneCluster(code)).toBe(true);
      expect(isLoneCluster(code)).toBe(true);
      expect(segment).toHaveBeenCalledTimes(1);
    } finally {
      segment.mockRestore();
    }
  });

  it('tells the code units that are clusters of their own beside any other such unit', () => {
    for (const unit of ['a', 'Z', ' ', '.', '\t', '\n', 'é', 'ж', 'क', '한', '漢', '☃'])
      expect(isLoneCluster(unit.charCodeAt(0))).toBe(true);
    // A mark, a joiner, a spacing mark, a prepended mark, CR, a jamo and a surrogate join others.
    for (const unit of ['́', '‍', '‌', 'ำ', '؀', '\r', 'ᄀ', 'ᅡ'])
      expect(isLoneCluster(unit.charCodeAt(0))).toBe(false);
    expect(isLoneCluster('😀'.charCodeAt(0))).toBe(false);
  });

  // A whole-plane scan: a few seconds alone, several times slower beside the other files on a
  // runner, so it has a timeout of its own.
  it('splits any two such units apart, across the whole basic plane', { timeout: 30_000 }, () => {
    const lone = Array.from({ length: 0x1_00_00 }, (_, code) => code).filter(isLoneCluster);
    const next = rng(3);
    const pick = () => String.fromCharCode(lone[Math.floor(next() * lone.length)] ?? 0x61);
    const joined: string[] = [];
    for (let round = 0; round < 20_000; round += 1) {
      const pair = pick() + pick();
      if ([...graphemeSegmenter().segment(pair)].length !== 2) joined.push(pair);
    }
    expect(joined).toEqual([]);
  });

  it('lays a document of plain served text out without segmenting it', async () => {
    installFakeCanvas();
    const { reserve } = await measurer();
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, reserve: inFont(reserve) });
    const words = 'the quick brown fox jumps over a lazy dog, then rests.';
    // Each code unit is asked once in a font; the text items are never segmented.
    engine.measureBlock(paragraph(words), null);
    const segment = vi.spyOn(graphemeSegmenter(), 'segment');
    for (let index = 0; index < 50; index += 1)
      engine.measureBlock(paragraph(`${words} <strong>${String(index)}</strong> ${words}`), null);
    expect(segment).toHaveBeenCalledTimes(0);
    // A cluster no face draws takes the full path, and its box.
    const table = engine.lines(paragraph('aሰb'), { scope: null });
    expect(segment).toHaveBeenCalled();
    expect(table?.reserved).toEqual([{ from: 1, to: 2, width: 12 }]);
    segment.mockRestore();
    engine.destroy();
  });

  it('gives mixed text the boxes it gets cluster by cluster', async () => {
    const { reserve } = await measurer();
    const full: ReserveCluster = (cluster, font) => reserve(cluster, font);
    const pieces = [
      ...Array.from('abc xyz.,'),
      '\t',
      '\n',
      '\r',
      '\r\n',
      'é',
      '́',
      '‍',
      '👩‍👩‍👧',
      '👍🏽',
      '🇨🇦',
      'ሰ',
      '☃',
      '각',
      'ᅡ',
      '한',
      'क्ष',
      'ภาษา',
      'ำ',
      '؀',
      '漢字',
      '️',
      '\ud83d',
    ];
    const next = rng(7);
    for (let round = 0; round < 400; round += 1) {
      const length = 1 + Math.floor(next() * 12);
      const text = Array.from(
        { length },
        () => pieces[Math.floor(next() * pieces.length)] ?? 'a',
      ).join('');
      for (const font of [FONT, '700 16px "Lab Geist"', '400 12px "Noto Sans Thai"'])
        expect(reservedBoxes(text, { offset: 3, font, reserve })).toEqual(
          reservedBoxes(text, { offset: 3, font, reserve: full }),
        );
    }
  });
});

function paragraph(markup: string) {
  const node = findNode(parseMarkup(`<p>${markup}</p>`), 'paragraph');
  if (!node) throw new Error('no paragraph');
  return node;
}
