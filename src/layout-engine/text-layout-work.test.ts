import { clearCache } from '@chenglou/pretext';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTextWidth } from '../../test/canvas-fixtures.js';
import { documentSchema, findNode, parseMarkup } from '../../test/document-markup.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { lineMarks } from './line-marks.js';
import { layoutLines } from './lines.js';
import { createTextLayout } from './text-layout.js';

// The texts Pretext measured through the fake Canvas since the test began. A test clears Pretext's
// own width cache (`clearCache`) to see what the engine measures again rather than keeps.
const measured: string[] = [];

// The fake Canvas of test/canvas-fixtures.ts, recording each text it measures.
class CountingContext {
  font = '10px sans-serif';
  letterSpacing = '0px';
  textRendering = 'auto';
  fontKerning = 'auto';
  measureText(text: string) {
    measured.push(text);
    return { width: fakeTextWidth(text, this.font) };
  }
}

class CountingCanvas {
  getContext() {
    return new CountingContext();
  }
}

function paragraph(text: string): ProseMirrorNode {
  const node = documentSchema.nodes.paragraph?.create(null, documentSchema.text(text));
  if (!node) throw new Error('schema has no paragraph');
  return node;
}

beforeEach(() => {
  vi.stubGlobal('OffscreenCanvas', CountingCanvas);
  clearCache();
  measured.length = 0;
});

describe('work the engine does again', () => {
  it('DOCE-PAGINATION-9.9 measures a number text once per engine', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const number = { label: '1.', level: 1, levelStyle: { styleConfig: null } };
    const lay = (text: string) => engine.layoutText(paragraph(text), { width: 400, number });
    lay('aaaa');
    expect(measured).toContain('1.');
    // Another paragraph with the same number: the engine keeps the number's measured text.
    measured.length = 0;
    for (let index = 0; index < 10; index += 1) {
      clearCache();
      lay(`bbbb ${String(index)}`);
    }
    expect(measured).not.toContain('1.');
  });

  it('DOCE-PAGINATION-9.5 measures repeated atom edge spaces and fallback labels once per font', () => {
    const embed = documentSchema.node('embed_inline', { source: 'c1', text: ' ☃ ' });
    const node = documentSchema.node('paragraph', null, [embed]);
    const engine = createTextLayout({
      template: BASE_TEMPLATE,
      reserve: (glyph) => (glyph === '☃' ? 12 : null),
    });
    const first = engine.layoutText(node, { width: 400 });
    expect(measured).toContain('☃');
    measured.length = 0;
    for (let i = 0; i < 8; i += 1) {
      clearCache();
      expect(engine.layoutText(node, { width: 400 })).toEqual(first);
    }
    expect(measured).toEqual([]);
  });

  it('DOCE-PAGINATION-9.2 merges the styles of a scope once per template', () => {
    // Each merge reads the template's styles.
    let styleReads = 0;
    const template = { ...BASE_TEMPLATE };
    Object.defineProperty(template, 'styles', {
      enumerable: true,
      get: () => {
        styleReads += 1;
        return BASE_TEMPLATE.styles;
      },
    });
    const engine = createTextLayout({ template });
    engine.layoutText(paragraph('text'), { width: 400 });
    const once = styleReads;
    expect(once).toBeGreaterThan(0);
    for (let index = 0; index < 10; index += 1)
      engine.layoutText(paragraph(`text ${String(index)}`), { width: 400 });
    expect(styleReads).toBe(once);
  });

  it('DOCE-PAGINATION-9.5 locates wrapped line starts in a long variable by word offset', () => {
    const count = 512;
    let reads = 0;
    const words = Array.from({ length: count }, (_, index) => ({
      get start() {
        reads += 1;
        return index * 2;
      },
      side: index * 2,
    }));
    const breaks = words.map((_word, index) => ({
      item: 0,
      sourceStart: index * 2,
      width: 10,
      firstItem: 0,
      lastItem: 0,
    }));
    const run = {
      start: 0,
      end: 2,
      endsWithBreak: false,
      items: [{ text: 'x '.repeat(count), font: '16px serif' }],
      offsets: [1],
      atoms: [null],
      sides: [0],
      nodes: [2],
      words: [words],
    };
    const { lines } = layoutLines(
      { lines: () => breaks, stats: () => ({ hits: 0, misses: 0 }) },
      {
        runs: [run],
        width: 10,
        leading: 20,
        strut: { ascent: 16, descent: 4 },
        align: 'left',
        padding: 0,
        firstStart: 0,
        restStart: 0,
        block: {},
      },
    );
    expect(lines.slice(1).map((line) => line.side)).toEqual(
      words.slice(1).map((word) => word.side - 1),
    );
    expect(reads).toBeLessThan(count * 12);
  });

  it('DOCE-PAGINATION-11.2 assigns long variable values to their justified lines in one walk', () => {
    const count = 256;
    const variable = documentSchema.node('template_variable', { variableKey: 'title' });
    const node = documentSchema.node('paragraph', null, [variable]);
    let reads = 0;
    const lines = Array.from({ length: count }, (_, index) => ({
      get from() {
        reads += 1;
        return 1;
      },
      to: 1,
      side: 4 * index - 1,
      top: 20 * index,
      height: 20,
      left: 0,
      width: 20,
      end: 'wrap' as const,
    }));
    const valueWords = Array.from({ length: count * 2 }, (_, index) => ({
      at: 1,
      side: index * 2,
      spaces: 1,
    }));
    const marks = lineMarks(node, {
      width: 30,
      height: count * 20,
      overhead: 0,
      justify: true,
      lines,
      valueWords,
    });
    expect(marks.filter((mark) => mark.class.endsWith('__gap')).map((mark) => mark.side)).toEqual(
      lines.map((_line, index) => index * 4 + 1),
    );
    expect(reads).toBeLessThan(20 * count);
  });

  it('DOCE-PAGINATION-11.12 DOCE-PAGINATION-13.1 bounds child and hidden-range reads when drawing many lines', () => {
    const count = 256;
    const markup = '<b>aaaa </b><del data-id="removed">old </del><i>bbbb </i>';
    const node = findNode(parseMarkup(`<p>${markup.repeat(count)}</p>`), 'paragraph');
    if (!node) throw new Error('no paragraph');
    const laid = createTextLayout({ template: BASE_TEMPLATE, hidden: () => 'deletion' }).layoutText(
      node,
      { width: 60 },
    );
    if (!laid.ok) throw new Error(laid.reason);
    expect(laid.table.lines).toHaveLength(count);
    expect(laid.table.hidden).toHaveLength(count);

    let childReads = 0;
    node.forEach((child) => {
      const size = child.nodeSize;
      Object.defineProperty(child, 'nodeSize', {
        get() {
          childReads += 1;
          return size;
        },
      });
    });
    childReads = 0;
    let hiddenReads = 0;
    const hidden = laid.table.hidden?.map(([from, to]): [number, number] => {
      const range: [number, number] = [from, to];
      Object.defineProperties(range, {
        0: {
          get() {
            hiddenReads += 1;
            return from;
          },
        },
        1: {
          get() {
            hiddenReads += 1;
            return to;
          },
        },
      });
      return range;
    });
    const lines = laid.table.lines.map((line) => ({ ...line, left: 5 }));
    const marks = lineMarks(node, { ...laid.table, justify: true, hidden, lines });
    expect(marks.filter((mark) => mark.class.endsWith('__start'))).toHaveLength(count);
    expect(marks.filter((mark) => mark.class.endsWith('__end'))).toHaveLength(count - 1);
    expect(marks.filter((mark) => mark.class.endsWith('__justified'))).toHaveLength(count - 1);
    expect(childReads).toBeLessThanOrEqual(4 * node.childCount);
    expect(hiddenReads).toBeLessThanOrEqual(40 * count);
  });
});
