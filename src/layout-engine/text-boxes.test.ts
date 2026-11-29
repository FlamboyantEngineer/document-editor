import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { textWidth } from './metrics.js';
import { createTextLayout, type TextLayoutOptions } from './text-layout.js';
import { fontString } from './typography.js';

const mark = (name: string, attrs?: Record<string, unknown>) => {
  const made = documentSchema.marks[name]?.create(attrs);
  if (!made) throw new Error(`schema has no ${name} mark`);
  return made;
};

function create(type: string, children: ProseMirrorNode[], attrs?: Record<string, unknown>) {
  const node = documentSchema.nodes[type]?.create(attrs ?? null, children);
  if (!node) throw new Error(`schema has no ${type}`);
  return node;
}

function laid(node: ProseMirrorNode, options: Partial<TextLayoutOptions>, label?: string) {
  const result = createTextLayout({ template: BASE_TEMPLATE, ...options }).layoutText(node, {
    width: 60,
    label,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.table;
}

// Reserves each ☃, at the font's size.
const reserve = (cluster: string, font: string) =>
  cluster === '☃' ? Number(/(\d+)px/u.exec(font)?.[1]) : null;

beforeEach(() => {
  installFakeCanvas();
});

describe('reserved boxes of unbreakable items', () => {
  it('DOCE-PAGINATION-12.4 reserves the clusters of a citation’s identifier as of any text', () => {
    const reference = mark('reference', {
      refType: 'external-document',
      referenceBaseline: JSON.stringify({
        version: 1,
        documentId: 'doc-7',
        numbering: 'SYS☃',
        title: 'Requirements',
        revisionLabel: 'Rev B',
        defaultLabel: 'SYS☃',
      }),
    });
    const node = create('paragraph', [
      documentSchema.text('aa '),
      documentSchema.text('SYS☃', [reference]),
    ]);
    expect(laid(node, { reserve }).reserved).toEqual([{ from: 6, to: 7, width: 12 }]);
  });

  it('DOCE-PAGINATION-12.4 records every reserved cluster of a long text node', () => {
    const count = 131_072;
    const paragraph = create('paragraph', [documentSchema.text('字'.repeat(count))]);
    const engine = createTextLayout({ template: BASE_TEMPLATE, reserve: () => 12 });
    const result = engine.layoutText(paragraph, { width: 2_000_000 });
    if (!result.ok) throw new Error(result.reason);
    expect(result.table.reserved).toHaveLength(count);
    expect(result.table.reserved?.at(-1)).toEqual({ from: count - 1, to: count, width: 12 });
  });

  it('DOCE-PAGINATION-12.4 stops looking for fallback boxes once the whole atom takes one', () => {
    let checks = 0;
    const embed = create('embed_inline', [], { text: '字'.repeat(256) });
    const table = laid(create('paragraph', [embed]), {
      reserve: () => {
        checks += 1;
        return 12;
      },
    });
    expect(table.reserved).toHaveLength(1);
    expect(checks).toBe(1);
  });

  it('DOCE-PAGINATION-12.4 reserves a text atom’s collapsed edge spaces inside its drawing', () => {
    const embed = create('embed_inline', [], { kind: 'cell', source: 'book!B2', text: '   ☃   ' });
    const block = create('paragraph', [
      documentSchema.text('aaaaaaaaa '),
      embed,
      documentSchema.text(' z'),
    ]);
    const table = laid(block, { reserve });
    expect(table.reserved).toEqual([{ from: 10, to: 11, width: 12 }]);
    expect(table.lines[1]?.from).toBe(10);
  });

  it('DOCE-PAGINATION-12.4 draws a text atom with a reserved cluster in a box of its whole width', () => {
    const mention = documentSchema.nodes.mention?.create({ userId: 'u1', label: 'A☃' });
    if (!mention) throw new Error('schema has no mention');
    const node = create('paragraph', [documentSchema.text('aa '), mention]);
    const font = fontString(createTextLayout({ template: BASE_TEMPLATE }).typography(node).font);
    // The atom is one element the page cannot reach inside: its box is the whole atom.
    expect(laid(node, { reserve }).reserved).toEqual([
      { from: 3, to: 4, width: textWidth('@A☃', font) },
    ]);
    expect(laid(create('paragraph', [documentSchema.text('aa ')]), { reserve }).reserved).toBe(
      undefined,
    );
  });
});

describe('caption labels', () => {
  it('DOCE-PAGINATION-9.11 records a label that ends its line though hidden content starts the caption', () => {
    const caption = (hidden: boolean) =>
      create('table_caption', [
        ...(hidden ? [documentSchema.text('xx', [mark('deletion', { id: 's1' })])] : []),
        documentSchema.text('ffffffffff'),
      ]);
    // `Table 1 - ` is 51px: the content goes on the next line, so the label ends its own.
    const plain = laid(caption(false), {}, 'Table 1 - ');
    expect(plain.label).toBe('Table 1 - \n');
    const hidden = laid(caption(true), { hidden: () => 'deletion' }, 'Table 1 - ');
    expect(hidden.lines.map((line) => line.from)).toEqual([0, 2]);
    expect(hidden.label).toBe('Table 1 - \n');
  });
});

describe('line widths', () => {
  // A block's last line is the line it would be before a hard break: Chromium counts the spaces
  // and tabs that end it in both cases, hanging only those past the room.
  const atEnd = (
    children: ProseMirrorNode[],
    place: { width?: number; align?: 'left' | 'center' | 'right' } = {},
  ) => {
    const layout = createTextLayout({ template: BASE_TEMPLATE });
    const lines = (content: ProseMirrorNode[]) => {
      const result = layout.layoutText(create('paragraph', content), {
        width: place.width ?? 400,
        align: place.align ?? 'center',
      });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines;
    };
    const ending = lines(children);
    const broken = lines([...children, create('hard_break', []), documentSchema.text('x')]);
    const line = ending.at(-1);
    const before = broken.at(-2);
    return {
      ending: [line?.from, line?.width, line?.left, line?.end],
      broken: [before?.from, before?.width, before?.left, 'end'],
    };
  };

  it('DOCE-PAGINATION-9.4 counts the spaces that end a block, as before a hard break', () => {
    const plain = (text: string) => documentSchema.text(text);
    for (const align of ['left', 'center', 'right'] as const) {
      const { ending, broken } = atEnd([plain('aaa bbb   ')], { align });
      expect(ending).toEqual(broken);
    }
    // `aaa bbb ` is 42px with the fake Canvas, `aaa bbb` 39px.
    expect(atEnd([plain('aaa bbb ')], { align: 'right' }).ending).toEqual([0, 42, 358, 'end']);
    // Spaces past the room hang: the line takes the room and no more.
    expect(atEnd([plain('abc   ')], { width: 20 }).ending).toEqual([0, 20, 0, 'end']);
    expect(atEnd([plain('abc   ')], { width: 20 }).broken).toEqual([0, 20, 0, 'end']);
  });

  it('DOCE-PAGINATION-9.4 counts the spaces that end a block across elements in other fonts', () => {
    const bold = (text: string) => documentSchema.text(text, [mark('strong')]);
    const italic = (text: string) => documentSchema.text(text, [mark('em')]);
    const plain = (text: string) => documentSchema.text(text);
    for (const children of [
      [bold('word '), plain(' ')],
      [plain('word '), bold(' ')],
      [plain('word '), italic('  ')],
    ]) {
      const { ending, broken } = atEnd(children);
      expect(ending).toEqual(broken);
    }
  });

  it('DOCE-PAGINATION-9.4 counts the tabs that end a block, as before a hard break', () => {
    const plain = (text: string) => documentSchema.text(text);
    const bold = (text: string) => documentSchema.text(text, [mark('strong')]);
    const code = (text: string) => documentSchema.text(text, [mark('code')]);
    const mention = create('mention', [], { userId: 'u1', label: 'A' });
    for (const [children, width] of [
      [[plain('abc \t\t ')], 400],
      [[plain('abc\tdef\t')], 400],
      [[plain('abc '), bold('\t '), plain('\t')], 400],
      [[plain('abc\t')], 20],
      [[plain('abcdef\t')], 25],
      [[code('abc\t')], 400],
      [[plain('abc'), code('\t')], 400],
      [[mention, plain('\t')], 400],
    ] as const) {
      const { ending, broken } = atEnd([...children], { width });
      expect(ending).toEqual(broken);
    }
    // The fake Canvas' 3px space places the first tab stop at 24px.
    expect(atEnd([plain('abc\t')], { width: 60, align: 'left' }).ending).toEqual([0, 24, 0, 'end']);
  });

  it('DOCE-PAGINATION-9.1 counts the spaces a label ends an empty caption with', () => {
    const width = (label: string) =>
      laid(create('table_caption', []), {}, label).lines[0]?.width ?? 0;
    // The editor draws a trailing break after the label, before which its spaces count.
    expect(width('Table 1 - ')).toBeGreaterThan(width('Table 1 -'));
  });
});
