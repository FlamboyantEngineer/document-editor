import { setLocale, setMeasureContext } from '@chenglou/pretext';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema, findNode, parseMarkup } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import type { TemplateFile } from '../model/format/template-format.js';
import { splitCode } from '../model/pagination/code-split.js';
import { type LayoutBlock, layoutNextPage } from '../model/pagination/page-layout.js';
import { planParagraphSplit } from '../model/pagination/text-split.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { linkedCodeFigure } from './blocks/linked-code.js';
import type { InsertedText } from './inserted-text.js';
import { lineMarks } from './line-marks.js';
import type { LineTable } from './line-table.js';
import { pageBoxWidth } from './page-box.js';
import { createTextLayout, lineTableMeasurement, type TextLayoutOptions } from './text-layout.js';
import { fontString } from './typography.js';

// With the fake Canvas, a 12px character is 6px wide and a space 3px: `aaaa ` is 27px.
const WORDS = 'aaaa bbbb cccc dddd eeee';

function block(markup: string, type = 'paragraph'): ProseMirrorNode {
  const node = findNode(parseMarkup(markup), type);
  if (!node) throw new Error(`no ${type} in ${markup}`);
  return node;
}

function table(node: ProseMirrorNode, width: number, options?: Partial<TextLayoutOptions>) {
  const result = createTextLayout({ template: BASE_TEMPLATE, ...options }).layoutText(node, {
    width,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.table;
}

const starts = (lines: LineTable) => lines.lines.map((line) => [line.from, line.to, line.end]);

beforeEach(() => {
  installFakeCanvas();
});

const layoutWith = (digits: number) =>
  createTextLayout({
    template: BASE_TEMPLATE,
    bodyVariables: {
      text: (key) => (key === 'document.title' ? 'bb cc' : ''),
      digits: () => digits,
    },
  });

const aligned = () => ({ width: 30, height: 60, align: 'top' as const });

const raised = () => ({ width: 30, height: 44, baseline: 44 });

const box = () => ({ width: 30, height: 10 });
// Reserves each ☃ and the joined family, in any font, at the font's size.
const reserve = (cluster: string, font: string) =>
  cluster === '☃' || cluster.includes('\u200d') ? Number(/(\d+)px/u.exec(font)?.[1]) : null;

const small = () => ({ width: 30, height: 10 });

const proportionalDigitWidth = (digit: string) => (digit === '8' ? 12 : 5);

const embed = (text: string) =>
  documentSchema.nodes.embed_inline?.create({ kind: 'cell', source: 'book!B2', text });

const variable = (key: string) =>
  documentSchema.nodes.template_variable?.create({ variableKey: key });

const paragraph = (...children: ProseMirrorNode[]) => {
  const node = documentSchema.nodes.paragraph?.create(null, children);
  if (!node) throw new Error('schema has no paragraph');
  return node;
};

const caption = (text: string) =>
  documentSchema.nodes.table_caption?.create(null, text ? [documentSchema.text(text)] : []);

// Reserves each ideograph, in any font, at the font's size.
const reserveCluster = (cluster: string, font: string) =>
  /\p{Script=Han}/u.test(cluster) ? Number(/(\d+)px/u.exec(font)?.[1]) : null;

const measuredWidth = (text: string) => {
  const atom = embed(text);
  if (!atom) throw new Error('schema lacks an inline embed');
  const node = documentSchema.node('paragraph', null, [
    documentSchema.text('x '),
    atom,
    documentSchema.text(' y'),
  ]);
  return table(node, 400).lines[0]?.width;
};

const variableBox = (key: string) => {
  const node = documentSchema.nodes.template_variable?.create({ variableKey: key });
  if (!node) throw new Error('schema has no template variable');
  return node;
};

const layText = (text: string, width: number) => {
  const node = caption(text);
  if (!node) throw new Error('no table caption');
  const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
    width,
    label: 'Table 1 - ',
  });
  if (!result.ok) throw new Error(result.reason);
  return result.table;
};

// A text's metrics with its width scaled, as a wider font would measure it.
const widened = (metrics: TextMetrics, scale: number): TextMetrics => ({
  actualBoundingBoxAscent: metrics.actualBoundingBoxAscent,
  actualBoundingBoxDescent: metrics.actualBoundingBoxDescent,
  actualBoundingBoxLeft: metrics.actualBoundingBoxLeft,
  actualBoundingBoxRight: metrics.actualBoundingBoxRight,
  alphabeticBaseline: metrics.alphabeticBaseline,
  emHeightAscent: metrics.emHeightAscent,
  emHeightDescent: metrics.emHeightDescent,
  fontBoundingBoxAscent: metrics.fontBoundingBoxAscent,
  fontBoundingBoxDescent: metrics.fontBoundingBoxDescent,
  hangingBaseline: metrics.hangingBaseline,
  ideographicBaseline: metrics.ideographicBaseline,
  width: scale * metrics.width,
});

describe('createTextLayout', () => {
  it('DOCE-PAGINATION-11.12 lays a paragraph out without the suggestions its markup hides', () => {
    const node = block(
      `<p>aaaa <del data-id="s1">${WORDS} ${WORDS}</del><ins data-id="s2">bbbb </ins>cccc</p>`,
    );
    const shown = table(node, 100);
    expect(shown.lines.length).toBeGreaterThan(2);
    expect(shown.hidden).toBeUndefined();
    // As if accepted, the deletion takes no room: one line, which still tiles the content.
    const final = table(node, 100, { hidden: () => 'deletion' });
    const deleted = 5 + 2 * WORDS.length + 1;
    expect(final.hidden).toEqual([[5, deleted]]);
    expect(starts(final)).toEqual([[0, node.content.size, 'end']]);
    expect(final.lines[0]?.width).toBe(table(block('<p>aaaa bbbb cccc</p>'), 100).lines[0]?.width);
    // As if rejected, the insertion does.
    const original = table(node, 100, { hidden: () => 'insertion' });
    expect(original.hidden).toEqual([[deleted, deleted + 5]]);
    expect(original.lines.length).toBeGreaterThan(2);
  });

  it('DOCE-PAGINATION-11.12 leaves spaces around a hidden deletion hanging after a mention', () => {
    const deletion = documentSchema.mark('deletion', { id: 'removed', author: 'Ann' });
    const mention = documentSchema.node('mention', { userId: 'u1', label: 'Ann' });
    const node = paragraph(
      documentSchema.text('Hi '),
      mention,
      documentSchema.text(' '),
      documentSchema.text('old', [deletion]),
      documentSchema.text(' next'),
    );
    const drawn = table(node, 48, { hidden: () => 'deletion' });
    expect(starts(drawn)).toEqual([
      [0, 9, 'wrap'],
      [9, 13, 'end'],
    ]);
    expect(lineMarks(node, { ...drawn, justify: true })).toEqual([
      { from: 0, to: 4, class: 'de-forced-lines__justified', style: '--de-word-spacing: 9.000px' },
      { from: 9, to: 9, class: 'de-forced-lines__end', side: -1 },
    ]);
  });

  it('DOCE-PAGINATION-11.2 stretches a no-break space just before the hanging spaces', () => {
    const node = paragraph(documentSchema.text('a b\u00a0  next'));
    const drawn = table(node, 30);
    expect(lineMarks(node, { ...drawn, justify: true })).toContainEqual({
      from: 0,
      to: 4,
      class: 'de-forced-lines__justified',
      style: '--de-word-spacing: 4.500px',
    });
  });

  it('DOCE-PAGINATION-9.1 lays a paragraph out on lines that tile its content', () => {
    const lines = table(block(`<p>${WORDS}</p>`), 60);
    expect(starts(lines)).toEqual([
      [0, 10, 'wrap'],
      [10, 20, 'wrap'],
      [20, 24, 'end'],
    ]);
    expect(lines.lines.map((line) => [line.width, line.top, line.height])).toEqual([
      [51, 0, 18],
      [51, 18, 18],
      [24, 36, 18],
    ]);
    expect(lines).toMatchObject({ width: 60, height: 54, overhead: 0 });
  });

  it('DOCE-PAGINATION-9.1 counts the runs it prepares and the runs it finds prepared', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const node = block('<p>aa<br>bb</p>');
    engine.layoutText(node, { width: 60 });
    expect(engine.stats()).toEqual({ hits: 0, misses: 2 });
    engine.layoutText(node, { width: 30 });
    expect(engine.stats()).toEqual({ hits: 2, misses: 2 });
  });

  it('DOCE-PAGINATION-9.1 keeps every block of a long document prepared while its node lives', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    // More blocks than the 4,000 runs kept by their text alone; made from the schema, not parsed.
    const paragraph = documentSchema.nodes.paragraph;
    if (!paragraph) throw new Error('no paragraph');
    const nodes = Array.from({ length: 4500 }, (_, index) =>
      paragraph.create(null, documentSchema.text(`run ${String(index)}`)),
    );
    for (const node of nodes) engine.layoutText(node, { width: 60 });
    expect(engine.stats()).toEqual({ hits: 0, misses: 4500 });
    for (const node of nodes) engine.layoutText(node, { width: 30 });
    expect(engine.stats()).toEqual({ hits: 4500, misses: 4500 });
  }, 20_000);

  it('DOCE-PAGINATION-9.1 DOCE-PAGINATION-9.7 uses the document’s language and reuses its measured widths', () => {
    let measured = 0;
    setMeasureContext(() => {
      const context = Object.assign(expectPresent(new OffscreenCanvas(1, 1).getContext('2d')), {
        lang: '',
      });
      const measure = context.measureText.bind(context);
      context.measureText = (text: string) => {
        measured += 1;
        const metrics = measure(text);
        return context.lang === 'fr' ? widened(metrics, 2) : metrics;
      };
      return context;
    });
    try {
      const node = block(`<p>${WORDS}</p>`);
      const german = () => table(node, 60, { language: 'de-CH' });
      const original = german();
      const first = measured;
      expect(first).toBeGreaterThan(5);
      setLocale('fr');
      expect(german()).toEqual(original);
      expect(measured - first).toBeLessThanOrEqual(1);
      expect(table(block('<p>aaaa</p>'), 60, { language: 'fr' }).lines[0]?.width).toBe(48);
      const afterFrench = measured;
      expect(german()).toEqual(original);
      expect(measured - afterFrench).toBeLessThanOrEqual(1);
    } finally {
      setLocale();
      setMeasureContext();
    }
  });

  it('DOCE-PAGINATION-9.1 gives an empty paragraph one line', () => {
    expect(table(block('<p></p>'), 60).lines).toEqual([
      { from: 0, to: 0, width: 0, left: 0, top: 0, height: 18, end: 'end' },
    ]);
  });

  it('DOCE-PAGINATION-12.4 lists the clusters its reserve option reserves a width for', () => {
    const node = block('<p>aa ☃ <strong>b👩\u200d👧</strong></p>');
    expect(table(node, 200, { reserve }).reserved).toEqual([
      { from: 3, to: 4, width: 12 },
      { from: 6, to: 11, width: 12 },
    ]);
    expect(table(node, 200).reserved).toBeUndefined();
    expect(table(block('<p>aa</p>'), 200, { reserve }).reserved).toBeUndefined();
  });

  it('DOCE-PAGINATION-12.4 lists the reserved clusters of a heading’s number and a caption’s label', () => {
    const heading = block('<h1>aaaa</h1>', 'heading');
    const size = createTextLayout({ template: BASE_TEMPLATE }).typography(heading).font.size;
    const numbered = createTextLayout({
      template: BASE_TEMPLATE,
      reserve: reserveCluster,
    }).layoutText(heading, {
      width: 400,
      prefix: '第1章 ',
    });
    if (!numbered.ok) throw new Error(numbered.reason);
    // The pages draw the number as they draw a caption's label, each ideograph in its box.
    expect(numbered.table.label).toBe('第1章 ');
    expect(numbered.table.prefixReserved).toEqual([
      { from: 0, to: 1, width: size },
      { from: 2, to: 3, width: size },
    ]);
    // The heading's content holds none.
    expect(numbered.table.reserved).toBeUndefined();
    const plain = createTextLayout({ template: BASE_TEMPLATE, reserve: reserveCluster }).layoutText(
      heading,
      {
        width: 400,
        prefix: '1. ',
      },
    );
    expect(plain.ok && plain.table.prefixReserved).toBeUndefined();

    const caption = documentSchema.nodes.table_caption?.create(null, [documentSchema.text('ff')]);
    if (!caption) throw new Error('no table caption');
    const labelled = createTextLayout({
      template: BASE_TEMPLATE,
      reserve: reserveCluster,
    }).layoutText(caption, {
      width: 400,
      label: '表 1 - ',
    });
    if (!labelled.ok) throw new Error(labelled.reason);
    // The pages draw the label, which shares its line with the content, with its box.
    expect(labelled.table).toMatchObject({
      label: '表 1 - ',
      prefixReserved: [{ from: 0, to: 1 }],
    });
    const latin = createTextLayout({ template: BASE_TEMPLATE, reserve: reserveCluster }).layoutText(
      caption,
      {
        width: 400,
        label: 'Table 1 - ',
      },
    );
    expect(latin.ok && latin.table).toMatchObject({ lines: [{ from: 0 }] });
    expect(latin.ok && [latin.table.label, latin.table.prefixReserved]).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('DOCE-PAGINATION-9.3 lays text out in its marks’ fonts, each text node as its own item', () => {
    const plain = table(block(`<p>${WORDS}</p>`), 60);
    const linked = table(
      block('<p>aaaa <a href="https://example.com">bbbb</a> cccc dddd eeee</p>'),
      60,
    );
    expect(starts(linked)).toEqual(starts(plain));
    const bold = table(block('<p><strong>aaaa</strong></p>'), 60);
    expect(bold.lines[0]?.width).toBe(24);
    const code = table(block('<p><code>aaaa</code></p>'), 60);
    expect(code.lines[0]?.width).toBe(26);
    // A line ending inside the code fits without its 3px end padding: "aa aa" with both pads is
    // 28.5px, and fits in 26px.
    expect(table(block('<p><code>aa aa aa</code></p>'), 26).lines).toHaveLength(2);
    expect(table(block('<p><code>aa aa aa</code></p>'), 25).lines).toHaveLength(3);
  });

  it('DOCE-PAGINATION-9.4 ends a line at each hard break, and a final break makes an empty line', () => {
    const lines = table(block('<p>aa<br>bb<br></p>'), 200);
    expect(starts(lines)).toEqual([
      [0, 3, 'break'],
      [3, 6, 'break'],
      [6, 6, 'end'],
    ]);
    expect(lines.height).toBe(54);
  });

  it('DOCE-PAGINATION-9.4 keeps runs of spaces and tabs, which hang at a line end', () => {
    const spaced = documentSchema.nodes.paragraph?.create(
      null,
      documentSchema.text('aaaa    bbbb'),
    );
    if (!spaced) throw new Error('schema has no paragraph');
    const lines = table(spaced, 40);
    expect(starts(lines)).toEqual([
      [0, 8, 'wrap'],
      [8, 12, 'end'],
    ]);
    expect(lines.lines[0]?.width).toBe(24);
    const code = table(block('<pre><code>a\tb</code></pre>', 'code_block'), 400);
    expect(code.lines[0]?.width).toBeGreaterThan(10);
  });

  it('DOCE-PAGINATION-9.3 never grows a line for inline code, a superscript or a subscript, however large', () => {
    const template = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        codeBlock: { ...BASE_TEMPLATE.styles?.codeBlock, size: '32px' },
      },
    };
    // A 12px paragraph at 1.5 draws 18px lines; 32px code would take a 48px box at 1.5, but takes
    // no line height of its own, as the stylesheet draws it.
    const lines = table(
      block(
        '<p>aa<br><code>b</code> a<br><sup>c</sup><br><sub>d</sub> <strong><code>e</code></strong></p>',
      ),
      400,
      { template },
    );
    expect(lines.lines.map((line) => line.height)).toEqual([18, 18, 18, 18]);
  });

  it('DOCE-PAGINATION-9.5 draws a prefix before the first line and sizes inline atoms', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const heading = block('<h1>aaaa</h1>', 'heading');
    const numbered = engine.layoutText(heading, { width: 400, prefix: '1. ' });
    if (!numbered.ok) throw new Error(numbered.reason);
    // 22px: two prefix characters and a space, then four letters.
    expect(numbered.table.lines[0]).toMatchObject({ from: 0, width: 11 * 2 + 5.5 + 11 * 4 });
    const atom = documentSchema.nodes.math_inline?.create();
    const math = documentSchema.nodes.paragraph?.create(null, [
      documentSchema.text('aa'),
      ...(atom ? [atom] : []),
      documentSchema.text('bb'),
    ]);
    if (!math) throw new Error('schema has no paragraph');
    expect(engine.layoutText(math, { width: 400 })).toEqual({
      ok: false,
      reason: 'no size for inline math_inline',
    });
    // The fake Canvas has no font metrics: a 12px font rises 9.6px and falls 2.4px, rounded to 10
    // and 2 with a pixel moved to the shortened descent, 9 and 3, so an 18px line's strut is 12px
    // above the baseline and 6px below.
    const sized = table(math, 400, { measureAtom: () => ({ width: 30, height: 40 }) });
    expect(sized.lines[0]).toMatchObject({ width: 6 * 4 + 30, height: 46 });
    const centred = table(math, 400, {
      measureAtom: () => ({ width: 30, height: 40, baseline: 30 }),
    });
    expect(centred.lines[0]?.height).toBe(40);
    const small = table(math, 400, { measureAtom: () => ({ width: 30, height: 10, baseline: 8 }) });
    expect(small.lines[0]?.height).toBe(18);
  });

  it('DOCE-PAGINATION-14.1 keeps inline code open across an inline node a host rule sizes', () => {
    const { code } = documentSchema.marks;
    const atom = documentSchema.nodes.math_inline?.create();
    if (!code || !atom) throw new Error('schema has no code mark or inline math');
    const marks = [code.create()];
    const coded = documentSchema.nodes.paragraph?.create(null, [
      documentSchema.text('aa', marks),
      atom.mark(marks),
      documentSchema.text('aa', marks),
    ]);
    if (!coded) throw new Error('schema has no paragraph');
    // One code element: its 3px paddings at its two ends only, around 5px code characters.
    const measured = table(coded, 400, { measureAtom: box });
    expect(measured.lines[0]?.width).toBe(3 + 10 + 30 + 10 + 3);
    expect(table(coded, 400, { sizeAtom: box }).lines[0]?.width).toBe(measured.lines[0]?.width);
    const alone = documentSchema.node('paragraph', null, [atom.mark(marks)]);
    expect(table(alone, 400, { sizeAtom: box }).lines[0]?.width).toBe(36);
    expect(table(alone, 400, { measureAtom: box }).lines[0]?.width).toBe(36);
  });

  it('DOCE-PAGINATION-9.3 DOCE-PAGINATION-14.1 gives a sized atom in inline code the line it takes alone, without the code font’s box', () => {
    const marked = documentSchema.node('math_inline').mark([documentSchema.mark('code')]);
    const paragraph = documentSchema.node('paragraph', null, [marked]);
    const template = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        codeBlock: { ...BASE_TEMPLATE.styles?.codeBlock, size: '32px' },
      },
    };
    // The 32px code would take a 48px box; it takes none, so a small object keeps the 18px line.
    expect(table(paragraph, 400, { template, sizeAtom: small }).lines[0]?.height).toBe(18);
    expect(table(paragraph, 400, { template, measureAtom: small }).lines[0]?.height).toBe(18);
    // The object rises 44px above the baseline; the paragraph's strut extends 6px below it.
    expect(table(paragraph, 400, { template, sizeAtom: raised }).lines[0]?.height).toBe(50);
    expect(table(paragraph, 400, { template, measureAtom: aligned }).lines[0]?.height).toBe(60);
  });

  it('DOCE-PAGINATION-12.10 scales inline math wider than its whole line down to fit, and records where it placed it', () => {
    const atom = documentSchema.nodes.math_inline?.create(null, documentSchema.text('x'));
    const paragraph = atom && documentSchema.nodes.paragraph?.create(null, [atom]);
    if (!atom || !paragraph) throw new Error('schema has no inline math');
    const svg = { tag: 'svg', attrs: {}, children: [] };
    const math = { math: { width: 800, ascent: 40, descent: 8, svg, missing: '' } };
    const placed = vi.fn();
    const lines = table(paragraph, 400, {
      measureAtom: () => ({ width: 800, height: 48, baseline: 40, math }),
      onMath: placed,
    });
    // Half the size on a 400px line: 400px wide, 20px above the baseline and 4px below.
    expect(lines.lines[0]).toMatchObject({ width: 400, height: 26 });
    expect(placed).toHaveBeenCalledWith(atom, {
      ...math,
      box: { width: 400, ascent: 20, descent: 4, scale: 0.5 },
      end: 0,
    });
    // Math that fits keeps its size.
    const narrow = { math: { ...math.math, width: 100 } };
    const fitted = table(paragraph, 400, {
      measureAtom: () => ({ width: 100, height: 48, baseline: 40, math: narrow }),
    });
    expect(fitted.lines[0]).toMatchObject({ width: 100, height: 48 });
  });

  it("DOCE-PAGINATION-9.4 counts a tab's stops in the block's font, as Chromium does in smaller text", () => {
    // The 12px paragraph's space is 3px, so its stops are 24px apart; a subscript's 10px space is
    // 2.5px. `a` in subscript is 5px: its tab ends at the paragraph's stop, 24px, then `b`.
    const sub = documentSchema.marks.subscript;
    if (!sub) throw new Error('schema has no subscript');
    const node = paragraph(documentSchema.text('a\tb', [sub.create()]));
    expect(table(node, 400).lines[0]?.width).toBe(29);
  });

  it('DOCE-PAGINATION-9.5 lays a text atom out with its white space collapsed and a space at either end kept', () => {
    // `x a b y` is 33px: white space inside collapses to one space, as `white-space: nowrap`
    // draws it, a tab and a line feed too.
    expect([
      measuredWidth('a b'),
      measuredWidth('a  b'),
      measuredWidth('a\tb'),
      measuredWidth('a\nb'),
    ]).toEqual([33, 33, 33, 33]);
    // A space at either end is drawn, after the space before it, which is kept: `x  a  y`.
    expect(measuredWidth(' a ')).toBe(30);
    expect(measuredWidth('  a')).toBe(27);
    // White space alone is one space.
    expect(measuredWidth('   ')).toBe(21);
    expect(measuredWidth('\u00a0a\u00a0')).toBe(measuredWidth('xax'));
    expect(measuredWidth('\u3000\u3000')).toBe(measuredWidth('xx'));
    expect(measuredWidth(' \u2003 ')).toBe(measuredWidth(' x '));
  });

  it('DOCE-PAGINATION-9.5 lays footnote markers, mentions and glossary references out as their text', () => {
    const { nodes } = documentSchema;
    const marker = nodes.footnote_reference?.create({ footnoteId: 'f1' });
    const mention = nodes.mention?.create({ userId: 'u1', label: 'Ann Lee' });
    const glossary = nodes.abbreviation_reference?.create({
      entryId: 'g1',
      display: 'short',
      abbr: 'ABC',
      expansion: 'A B C',
    });
    if (!marker || !mention || !glossary) throw new Error('schema lacks an inline atom');
    const paragraph = (atom: ProseMirrorNode) =>
      nodes.paragraph?.create(null, [documentSchema.text('aaaa '), atom]) ?? atom;
    const numbered = (number: string | undefined) =>
      table(paragraph(marker), 400, { textAtoms: { footnoteOf: () => number } });
    // A 12px block's marker is drawn at `font-size: smaller`, 10px: 5px a character.
    expect(numbered('7').lines[0]?.width).toBe(27 + 5);
    expect(numbered('12').lines[0]?.width).toBe(27 + 10);
    expect(numbered(undefined).lines[0]?.width).toBe(27);
    // `@Ann Lee` and `ABC` in the block's font, never broken inside.
    expect(table(paragraph(mention), 400).lines[0]?.width).toBe(27 + 8 * 6 - 3);
    expect(table(paragraph(glossary), 400).lines[0]?.width).toBe(27 + 18);
    expect(starts(table(paragraph(mention), 60))).toEqual([
      [0, 5, 'wrap'],
      [5, 6, 'end'],
    ]);
    // A fragment continuing a split paragraph skips the break it starts with, then lays the
    // mention out as text on its first line.
    const brk = nodes.hard_break?.create();
    const continued = brk
      ? nodes.paragraph?.create({ splitPartIndex: 1 }, [brk, mention, documentSchema.text(' a')])
      : undefined;
    if (!continued) throw new Error('schema lacks a hard break');
    const lines = table(continued, 400).lines;
    expect(lines).toHaveLength(1);
    const whole = nodes.paragraph?.create(null, [mention, documentSchema.text(' a')]);
    if (!whole) throw new Error('schema lacks a paragraph');
    expect(lines[0]?.width).toBe(table(whole, 400).lines[0]?.width);
    // A type the host draws itself is measured as an atom.
    const drawn = createTextLayout({ template: BASE_TEMPLATE, textAtoms: { types: new Set() } });
    expect(drawn.layoutText(paragraph(mention), { width: 400 })).toEqual({
      ok: false,
      reason: 'no size for inline mention',
    });
  });

  it('DOCE-PAGINATION-9.5 lays an inline embed out as its stored text, never broken inside', () => {
    const { nodes } = documentSchema;
    const embed = (text: string) =>
      nodes.paragraph?.create(null, [
        documentSchema.text('aaaa '),
        ...(nodes.embed_inline ? [nodes.embed_inline.create({ source: 'c1', text })] : []),
      ]);
    const stored = embed('Q3 total');
    const empty = embed('');
    if (!stored || !empty || !nodes.embed_inline) throw new Error('schema lacks inline embeds');
    expect(table(stored, 400).lines[0]?.width).toBe(27 + 8 * 6 - 3);
    expect(table(empty, 400).lines[0]?.width).toBe(27);
    expect(starts(table(stored, 60))).toEqual([
      [0, 5, 'wrap'],
      [5, 6, 'end'],
    ]);
  });

  it('DOCE-PAGINATION-9.5 DOCE-PAGINATION-14.1 tells an inline atom its block, scope and line width', () => {
    const atom = documentSchema.nodes.math_inline?.create(null, documentSchema.text('x'));
    const heading = documentSchema.nodes.heading?.create({ level: 2 }, atom ? [atom] : []);
    if (!atom || !heading) throw new Error('schema lacks math or headings');
    const measureAtom = vi.fn(() => ({ width: 10, height: 10 }));
    createTextLayout({ template: BASE_TEMPLATE, measureAtom }).layoutText(heading, {
      width: 400,
      scope: 'appendix',
    });
    expect(measureAtom).toHaveBeenCalledWith(atom, {
      parent: heading,
      scope: 'appendix',
      width: 400,
    });
  });

  it('DOCE-PAGINATION-9.5 lays a template variable out as the text it holds where no values are given', () => {
    const variable = documentSchema.nodes.template_variable?.create(
      { variableKey: 'document.title' },
      documentSchema.text('bb cc'),
    );
    const paragraph = documentSchema.nodes.paragraph?.create(null, [
      documentSchema.text('aaaa '),
      ...(variable ? [variable] : []),
    ]);
    if (!paragraph) throw new Error('schema has no paragraph');
    const shown = createTextLayout({ template: BASE_TEMPLATE }).layoutText(paragraph, {
      width: 60,
    });
    if (!shown.ok) throw new Error(shown.reason);
    // Its text stays on one line, as the page cannot break inside the variable.
    const written = table(block('<p>aaaa bbcc</p>'), 60);
    expect(shown.table.lines.length).toBe(written.lines.length);
    expect(shown.table.height).toBe(written.height);
  });

  it('DOCE-PAGINATION-9.5 lays a template variable out as the text it shows, unbroken, where its values are known', () => {
    const title = variable('document.title');
    const empty = variable('page.total');
    if (!title || !empty) throw new Error('schema has no template variable');
    const layout = createTextLayout({ template: BASE_TEMPLATE });
    const shown = layout.layoutText(paragraph(documentSchema.text('aaaa '), title, empty), {
      width: 60,
      variables: new Map([
        ['document.title', 'bb cc'],
        ['page.total', ''],
      ]),
    });
    if (!shown.ok) throw new Error(shown.reason);
    // The value stays on one line, as the page cannot break inside the variable.
    const written = table(block('<p>aaaa bbcc</p>'), 60);
    expect(shown.table.lines.length).toBe(written.lines.length);
    expect(shown.table.height).toBe(written.height);
  });

  it('DOCE-PAGINATION-11.13 lays a body variable out as its text and a page variable in a box of room for its digits', () => {
    const paragraph = documentSchema.nodes.paragraph?.create(null, [
      documentSchema.text('aaaa '),
      variableBox('document.title'),
      documentSchema.text(' '),
      variableBox('page.current'),
    ]);
    if (!paragraph) throw new Error('schema has no paragraph');
    const font = fontString(layoutWith(3).typography(paragraph).font);
    // After 'aaaa ', the empty title variable and a space.
    const page = 5 + 2 + 1;
    for (const digits of [3, 4]) {
      const shown = layoutWith(digits).layoutText(paragraph, { width: 600 });
      if (!shown.ok) throw new Error(shown.reason);
      // The page's number takes a box whatever it reads, and the title's text is laid out.
      expect(shown.table.reserved).toEqual([
        { from: page, to: page + 2, width: pageBoxWidth(digits, font) },
      ]);
      const written = table(block('<p>aaaa bbcc 0</p>'), 600);
      expect(shown.table.lines).toHaveLength(written.lines.length);
    }
    expect(pageBoxWidth(4, font)).toBe(pageBoxWidth(3, font));
    // In a region, never the body's values: with none given, the text each variable holds.
    const inRegion = layoutWith(3).layoutText(paragraph, { width: 600, inRegion: true });
    if (!inRegion.ok) throw new Error(inRegion.reason);
    expect(inRegion.table.reserved ?? []).toEqual([]);
  });

  it('DOCE-PAGINATION-11.10 keeps both page counters indivisible and reserves the widest digits', () => {
    const layout = createTextLayout({ template: BASE_TEMPLATE });
    for (const key of ['page.current', 'page.total']) {
      const counter = variableBox(key);
      const node = paragraph(documentSchema.text('aaaa '), counter);
      const lines = (value: string) => {
        const measured = layout.layoutText(node, {
          width: 24,
          inRegion: true,
          variables: new Map([[key, value]]),
        });
        if (!measured.ok) throw new Error(measured.reason);
        return measured.table;
      };
      const short = lines('9');
      expect(short.lines).toHaveLength(2);
      expect(short.lines[1]).toMatchObject({ from: 5, to: 7 });
      for (const value of ['10', '99', '100', '9999']) expect(lines(value)).toEqual(short);
      const long = lines('12345');
      expect(long.lines).toHaveLength(2);
      expect(long.lines[1]).toMatchObject({ from: 5, to: 7 });
      expect(long.reserved?.[0]?.width).toBeGreaterThan(short.reserved?.[0]?.width ?? 0);
    }
    expect(pageBoxWidth('1111', '12px serif', proportionalDigitWidth)).toBe(48);
    expect(pageBoxWidth('8888', '12px serif', proportionalDigitWidth)).toBe(48);
    expect(pageBoxWidth('11811', '12px serif', proportionalDigitWidth)).toBe(48);
    expect(pageBoxWidth('88888', '12px serif', proportionalDigitWidth)).toBe(60);
  });

  it('DOCE-PAGINATION-9.5 lays reserved value rows at their explicit breaks and keeps their spaces', () => {
    const node = block('<p><span data-template-variable="document.title"></span></p>');
    const layout = createTextLayout({
      template: BASE_TEMPLATE,
      reserve: (cluster) => (/[אב]/u.test(cluster) ? 6 : null),
    });
    const result = layout.layoutText(node, {
      width: 200,
      align: 'center',
      variables: new Map([['document.title', 'alpha\r\nאב  ב\romega']]),
    });
    if (!result.ok) throw new Error(result.reason);
    expect(
      result.table.lines.map(({ width, left, side, end }) => [width, left, side, end]),
    ).toEqual([
      [30, 85, -1, 'break'],
      [24, 88, 1, 'break'],
      [30, 85, 5, 'end'],
    ]);
    expect(result.table.valueBoxes).toEqual([{ at: 1, side: 2, through: 4, width: 24 }]);
  });

  it('DOCE-PAGINATION-9.6 aligns lines and pads a code block', () => {
    const centred: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        paragraph: { ...BASE_TEMPLATE.styles?.paragraph, alignment: 'center' },
      },
    };
    expect(table(block('<p>aaaa</p>'), 60, { template: centred }).lines[0]?.left).toBe(18);
    const right: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        paragraph: { ...BASE_TEMPLATE.styles?.paragraph, alignment: 'right' },
      },
    };
    expect(table(block('<p>aaaa</p>'), 60, { template: right }).lines[0]?.left).toBe(36);
    const code = table(block('<pre><code>aaaa</code></pre>', 'code_block'), 100);
    expect(code).toMatchObject({ width: 100, height: 14, overhead: 16 });
    expect(code.lines[0]).toMatchObject({ left: 8, width: 20 });
  });

  it('DOCE-PAGINATION-9.6 lays code out beside its gutter of line numbers', () => {
    // 10px code: a zero is 5px wide, so a gutter of three digits is 15 + 14px.
    const code = block(`<pre><code>${'a'.repeat(12)}</code></pre>`, 'code_block');
    expect(table(code, 100).lines).toHaveLength(1);
    const numbered = table(code, 100, { codeLineNumbers: true });
    expect(numbered.lines.map((line) => [line.left, line.width])).toEqual([
      [37, 55],
      [37, 5],
    ]);
    const long = `${Array.from({ length: 999 }, () => 'a').join('\n')}\n${'a'.repeat(12)}`;
    const thousand = table(block(`<pre><code>${long}</code></pre>`, 'code_block'), 100, {
      codeLineNumbers: true,
    });
    expect(thousand.lines.at(-1)?.left).toBe(8 + 34);
  });

  it.each(['code_block', 'linked_code_block'] as const)(
    'DOCE-PAGINATION-3.3 DOCE-PAGINATION-9.6 keeps the source gutter across splits of %s',
    (type) => {
      const text = 'ABCDEFGHIJKL\nx\ny\nz';
      const editable = type === 'code_block';
      const code = editable
        ? documentSchema.node(type, { dataId: 'a', codeLineStart: 998 }, documentSchema.text(text))
        : documentSchema.node(type, { dataId: 'a', code: text, startLine: 998 });
      const layout = (part: ProseMirrorNode) => {
        const block = editable ? part : linkedCodeFigure(part)?.code;
        if (!block) throw new Error('Linked code has no text block');
        return table(block, 105, { codeLineNumbers: true });
      };
      const whole = layout(code);
      expect(whole.inset).toBe(34);
      expect(whole.lines.map(({ from }) => from)).toEqual([0, 11, 13, 15, 17]);
      const block = {
        node: code,
        height: whole.height + whole.overhead,
        marginTop: 0,
        marginBottom: 0,
        measurement: lineTableMeasurement(whole),
      };
      const split = splitCode(block, 44);
      const tail = split?.tail[0];
      if (!split || !tail) throw new Error('No split at the first source line');
      for (const part of [split.head, tail]) {
        const laid = layout(part.node);
        expect(laid.inset).toBe(whole.inset);
        expect(laid.height + laid.overhead).toBe(part.height);
      }
      expect(layout(split.head.node).lines.map(({ from }) => from)).toEqual([0, 11]);
      const again = splitCode(tail, 30);
      if (!again) throw new Error('No split in the tail');
      expect(layout(again.head.node).inset).toBe(34);

      const wrapped = splitCode(block, 30, {
        pageHeight: 30,
        remainingHeight: 30,
        rules: {},
        context: null,
      });
      if (!wrapped) throw new Error('No split at the first wrap');
      expect(wrapped.tail[0]?.node.attrs.codeLineContinued).toBe(true);
      expect(layout(wrapped.head.node).inset).toBe(34);
    },
  );

  it('DOCE-PAGINATION-9.6 sizes the linked gutter for its drawn lines, without a caret row', () => {
    const text = 'ABCDEFGHIJKL\n';
    const editable = documentSchema.node('code_block', { codeLineStart: 999 }, [
      documentSchema.text(text),
    ]);
    const linked = documentSchema.node('linked_code_block', { code: text, startLine: 999 });
    const shown = linkedCodeFigure(linked)?.code;
    if (!shown) throw new Error('Linked code has no text block');
    const options = { codeLineNumbers: true };
    expect(table(editable, 105, options)).toMatchObject({ height: 42, inset: 34 });
    expect(table(shown, 105, options)).toMatchObject({ height: 14, inset: 29 });
  });

  it('DOCE-PAGINATION-3.3 DOCE-PAGINATION-3.4 keeps the caret row after only an editable code newline', () => {
    const text = 'a\n';
    const editable = documentSchema.node('code_block', null, [documentSchema.text(text)]);
    const linked = documentSchema.node('linked_code_block', { code: text });
    const shown = linkedCodeFigure(linked)?.code;
    if (!shown) throw new Error('Linked code has no text block');
    expect(table(editable, 100)).toMatchObject({
      height: 28,
      lines: [
        { from: 0, to: 2, height: 14 },
        { from: 2, to: 2, height: 14 },
      ],
    });
    expect(table(shown, 100)).toMatchObject({
      height: 14,
      lines: [{ from: 0, to: 2, height: 14 }],
    });
  });

  it('DOCE-PAGINATION-9.4 keeps a citation’s identifier whole on its line', () => {
    const baseline = {
      version: 1,
      documentId: 'doc-7',
      numbering: 'SYS-REQ',
      title: 'Requirements',
      revisionLabel: 'Rev B',
      defaultLabel: 'SYS-REQ',
    };
    const reference = documentSchema.marks.reference?.create({
      refType: 'external-document',
      referenceBaseline: JSON.stringify(baseline),
    });
    if (!reference) throw new Error('schema has no reference mark');
    const cited = documentSchema.nodes.paragraph?.create(null, [
      documentSchema.text('aaaa '),
      documentSchema.text('SYS-REQ', [reference]),
    ]);
    const plain = documentSchema.nodes.paragraph?.create(null, documentSchema.text('aaaa SYS-REQ'));
    if (!cited || !plain) throw new Error('schema has no paragraph');
    // `aaaa SYS-` is 51px: a hyphen before letters breaks, unless the identifier is kept whole.
    expect(starts(table(plain, 60))).toEqual([
      [0, 9, 'wrap'],
      [9, 12, 'end'],
    ]);
    expect(starts(table(cited, 60))).toEqual([
      [0, 5, 'wrap'],
      [5, 12, 'end'],
    ]);
  });

  it('DOCE-PAGINATION-11.11 lays inserted words out on the lines, breaking only between words', () => {
    const node = block('<p>aaaa bbbb</p>');
    const lay = (width: number, inserted: readonly InsertedText[]) => {
      const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
        width,
        inserted,
      });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines.map((line) => [line.from, line.to, line.end, line.side]);
    };
    const deleted = { offset: 5, pieces: ['xxxx ', 'yyyy '], sides: [-4, -2] };
    // `aaaa xxxx ` is 54px: the second word goes on the next line, whose break is drawn before it.
    expect(lay(60, [deleted])).toEqual([
      [0, 5, 'wrap', undefined],
      [5, 9, 'end', -3],
    ]);
    // `aaaa xxxx yyyy ` is 81px: the content goes on the next line, after both words.
    expect(lay(85, [deleted])).toEqual([
      [0, 5, 'wrap', undefined],
      [5, 9, 'end', -1],
    ]);
    // A word inside a text node cuts it: `aaxxxx ` is 36px, and `aa bbbb` goes after the word.
    expect(lay(40, [{ offset: 2, pieces: ['xxxx '], sides: [-2] }])).toEqual([
      [0, 2, 'wrap', undefined],
      [2, 9, 'end', -1],
    ]);
    // A deleted block's text before the content is on lines of its own.
    expect(lay(200, [{ offset: 0, pieces: ['zz'], sides: [-2], alone: 'before' }])).toEqual([
      [0, 0, 'break', -3],
      [0, 9, 'end', undefined],
    ]);
  });

  it('DOCE-PAGINATION-9.5 wraps a variable’s value as text, between its words, inside the variable', () => {
    const variable = documentSchema.nodes.template_variable?.create({ variableKey: 'title' });
    if (!variable) throw new Error('schema has no template variable');
    const node = documentSchema.node('paragraph', null, [
      documentSchema.text('xx '),
      variable,
      documentSchema.text(' yy'),
    ]);
    const lay = (value: string, width: number) => {
      const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
        width,
        variables: new Map([['title', value]]),
      });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines.map(({ from, to, side, end, width: drawn }) => [
        from,
        to,
        side,
        end,
        drawn,
      ]);
    };
    // `xx aaaa` is 39px. Each later line starts inside the variable (offset 4), before the
    // element of the word it starts with, whose side is 2 for `bbbb ` and 4 for `cccc`.
    expect(lay('aaaa bbbb cccc', 40)).toEqual([
      [0, 4, undefined, 'wrap', 39],
      [4, 4, 1, 'wrap', 24],
      [4, node.content.size, 3, 'end', 39],
    ]);
    // Its white space is kept, as the page draws it: `xx aa  bb yy` is 60px, its two spaces 6px.
    expect(lay('aa  bb', 200)).toEqual([[0, node.content.size, undefined, 'end', 60]]);
    // A line feed in it ends its line, which the next starts after.
    expect(lay('aaaa\nbb', 200)).toEqual([
      [0, 4, undefined, 'break', 39],
      [4, node.content.size, 1, 'end', 27],
    ]);
  });

  it('DOCE-PAGINATION-9.5 pads a code variable’s value once, as one code element with the code before it', () => {
    const code = documentSchema.marks.code?.create();
    if (!code) throw new Error('schema has no code mark');
    const variable = documentSchema.nodes.template_variable?.create(
      { variableKey: 'title' },
      null,
      [code],
    );
    if (!variable) throw new Error('schema has no template variable');
    const layout = createTextLayout({ template: BASE_TEMPLATE });
    const lay = (content: ProseMirrorNode[], value: string, width = 600) => {
      const node = documentSchema.node('paragraph', null, content);
      const result = layout.layoutText(node, { width, variables: new Map([['title', value]]) });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines.map((line) => [line.end, line.width]);
    };
    const x = documentSchema.text('x ');
    const y = documentSchema.text(' y');
    const coded = (text: string) => documentSchema.text(text, [code]);
    // The value takes the widths the same text in code takes: 34, 46.5, 59 and 71.5px.
    for (const value of ['aa', 'aa bb', 'aa bb cc', 'aa bb cc dd'])
      expect([value, lay([x, variable, y], value)]).toEqual([value, lay([x, coded(value), y], '')]);
    // After code text with the same marks, the value continues its element.
    expect(lay([x, coded('aa '), variable, y], 'bb cc')).toEqual(
      lay([x, coded('aa bb cc'), y], ''),
    );
    // Wrapped, each line takes the widths wrapped code text does.
    expect(lay([x, variable, y], 'aaaa bbbb cccc', 50)).toEqual(
      lay([x, coded('aaaa bbbb cccc'), y], '', 50),
    );
  });

  it('DOCE-PAGINATION-11.11 shifts the whole tabbed line before a deleted block', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const mention = documentSchema.node('mention', { userId: 'u1', label: 'Ann' });
    for (const end of [documentSchema.text('Done'), mention]) {
      const node = paragraph(documentSchema.text('Task\t'), end);
      const offset = node.content.size;
      const result = engine.layoutText(node, {
        width: 200,
        align: 'right',
        inserted: [{ offset, pieces: ['Old status'], sides: [2], alone: 'after' }],
      });
      if (!result.ok) throw new Error(result.reason);
      const marks = lineMarks(node, { ...result.table, justify: false });
      expect(marks.find((mark) => mark.class === 'de-forced-lines__shifted')).toMatchObject({
        from: 0,
        to: offset,
      });
    }
  });

  it('DOCE-PAGINATION-11.11 lays an inserted word before the template variable at its anchor', () => {
    const variable = documentSchema.nodes.template_variable?.create({
      variableKey: 'document.title',
    });
    if (!variable) throw new Error('schema has no template variable');
    const node = documentSchema.node('paragraph', null, [documentSchema.text('aaaa '), variable]);
    const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
      width: 60,
      variables: new Map([['document.title', 'bb cc']]),
      inserted: [{ offset: 5, pieces: ['xxxx '], sides: [-2] }],
    });
    if (!result.ok) throw new Error(result.reason);
    // The word goes on the first line, before the variable, whose value starts the second inside
    // the variable, before its first word's element (DOCE-PAGINATION-9.5).
    expect(result.table.lines.map(({ from, to, side }) => [from, to, side])).toEqual([
      [0, 6, undefined],
      [6, node.content.size, -1],
    ]);
  });

  it('DOCE-PAGINATION-11.11 places an oversized paragraph whole when a split would keep its content unchanged', () => {
    const node = block('<p>kept</p>');
    const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
      width: 30,
      inserted: [
        {
          offset: 0,
          pieces: ['aaaa ', 'bbbb ', 'cccc ', 'dddd'],
          sides: [-8, -6, -4, -2],
          alone: 'before',
        },
      ],
    });
    if (!result.ok) throw new Error(result.reason);
    expect(result.table.lines.map(({ from }) => from)).toEqual([0, 0, 0, 0, 0]);
    const measured: LayoutBlock = {
      node,
      height: result.table.height,
      marginTop: 0,
      marginBottom: 0,
      measurement: lineTableMeasurement(result.table),
    };
    const queue = [measured];
    expect(layoutNextPage(queue, 0, { pageHeight: 40 })).toEqual([measured]);
    expect(queue).toEqual([]);
  });

  it('DOCE-PAGINATION-11.11 lays a block out again when its inserted words change', () => {
    const node = block('<p>aaaa bbbb</p>');
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const lay = (pieces: readonly string[]) => {
      const sides = pieces.map((_, index) => -2 * (pieces.length - index));
      const result = engine.layoutText(node, {
        width: 60,
        inserted: [{ offset: 5, pieces, sides }],
      });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines.map((line) => [line.from, line.to, line.end]);
    };
    expect(lay(['x '])).toEqual([[0, 9, 'end']]);
    // The same node, kept prepared, with a longer word: it takes a line, and the content the next.
    expect(lay(['xxxxxxxx '])).toEqual([
      [0, 5, 'wrap'],
      [5, 5, 'wrap'],
      [5, 9, 'end'],
    ]);
    expect(lay(['x '])).toEqual([[0, 9, 'end']]);
  });

  it("DOCE-PAGINATION-9.11 lays a later part's caption out over the first part's text and its kind's continued suffix", () => {
    const caption = documentSchema.nodes.code_caption?.create({ continuedText: 'Listing' });
    if (!caption) throw new Error('no code caption');
    const laid = table(caption, 200);
    expect(laid.text).toBe('Listing (continued)');
    expect(starts(laid)).toEqual([[0, 19, 'end']]);
    // A table's suffix is the template's, none in the base template.
    const later = documentSchema.nodes.table_caption?.create({ continuedText: 'Totals' });
    if (!later) throw new Error('no table caption');
    expect(table(later, 200).text).toBe('Totals');
    expect(table(block('<p>Totals</p>'), 200).text).toBeUndefined();
  });

  it('DOCE-PAGINATION-9.11 records the parts of a caption label its lines break inside or after', () => {
    // `Table 1 - ` is 51px: at 40px a line breaks inside it, before the content.
    expect(layText('ff gg', 40)).toMatchObject({ label: 'Table 1 \n- ' });
    expect(starts(layText('ff gg', 40))).toEqual([
      [0, 0, 'wrap'],
      [0, 5, 'end'],
    ]);
    // The label and the content start on one line: nothing is recorded.
    expect(layText('ff gg', 66).label).toBeUndefined();
    // The label fills its line, the content starting on the next.
    expect(layText('ffffffffff', 60)).toMatchObject({ label: 'Table 1 - \n' });
  });

  it('DOCE-PAGINATION-9.7 refuses a block whose font is not served', () => {
    const engine = createTextLayout({
      template: BASE_TEMPLATE,
      isFontServed: (family) => family === 'Arial',
    });
    expect(engine.layoutText(block('<p>aaaa</p>'), { width: 60 }).ok).toBe(true);
    expect(engine.layoutText(block('<p><code>aaaa</code></p>'), { width: 60 })).toEqual({
      ok: false,
      reason: 'font not served: Courier New',
    });
    expect(
      engine.layoutText(documentSchema.nodes.horizontal_rule?.create() ?? block('<p></p>'), {
        width: 60,
      }).ok,
    ).toBe(false);
  });

  it('DOCE-PAGINATION-9.8 measures ranges and splits a paragraph at a line start', () => {
    const lines = table(block(`<p>${WORDS} ffff gggg</p>`), 60);
    const measurement = lineTableMeasurement(lines);
    expect(measurement.measure(0, 24)).toEqual({ height: 54, lines: 3 });
    expect(measurement.measure(12, 12)).toEqual({ height: 18, lines: 1 });
    const text = `${WORDS} ffff gggg`;
    const plan = planParagraphSplit({ text, height: lines.height, fitting: 40, measurement });
    expect(plan).toEqual({ end: 20, next: 20, headHeight: 36, tailHeight: 36 });
    const tail = planParagraphSplit({
      text: text.slice(20),
      height: 36,
      fitting: 20,
      measurement: lineTableMeasurement(lines, 20),
    });
    expect(tail).toBeNull();
  });

  it('DOCE-PAGINATION-9.8 measures duplicate offsets, empty lines, and ranges in the whole block', () => {
    const table: LineTable = {
      width: 50,
      height: 65,
      overhead: 4,
      lines: (
        [
          { from: 0, to: 4, top: 0, height: 10, end: 'wrap' },
          { from: 4, to: 4, top: 10, height: 12, end: 'wrap' },
          { from: 4, to: 4, top: 22, height: 7, end: 'wrap' },
          { from: 4, to: 9, top: 29, height: 18, end: 'break' },
          { from: 9, to: 9, top: 47, height: 18, end: 'end' },
        ] as const
      ).map((line) => ({ ...line, width: 40, left: 0 })),
    };
    const measurement = lineTableMeasurement(table, 4);
    expect(measurement).toMatchObject({ offset: 4, overhead: 4, lines: table });
    expect(measurement.measure(0, 4)).toEqual({ height: 10, lines: 1 });
    expect(measurement.measure(3, 5)).toEqual({ height: 47, lines: 4 });
    expect(measurement.measure(4, 4)).toEqual({ height: 37, lines: 3 });
    expect(measurement.measure(4.5, 4.5)).toEqual({ height: 37, lines: 3 });
    expect(measurement.measure(4, 9)).toEqual({ height: 18, lines: 1 });
    expect(measurement.measure(9, 9)).toEqual({ height: 18, lines: 1 });
    expect(measurement.measure(9, 10)).toEqual({ height: 0, lines: 0 });
    expect(measurement.measure(0, Number.POSITIVE_INFINITY)).toEqual({ height: 65, lines: 5 });
    expect(measurement.measure(Number.NaN, 9)).toEqual({ height: 0, lines: 0 });
  });

  it('DOCE-PAGINATION-9.8 finds ranges in a long line table without reading every line for each call', () => {
    let reads = 0;
    const lines: LineTable['lines'] = Array.from({ length: 4096 }, (_, index) => ({
      get from() {
        reads += 1;
        return index * 10;
      },
      to: (index + 1) * 10,
      top: index * 12,
      height: 12,
      width: 57,
      left: 0,
      end: 'wrap',
    }));
    const measurement = lineTableMeasurement({ width: 60, overhead: 0, height: 49_152, lines });
    expect(measurement.measure(0, 21)).toEqual({ height: 36, lines: 3 });
    reads = 0;
    for (let page = 1; page <= 64; page += 1) {
      const offset = page * 300;
      expect(measurement.measure(offset, offset + 21)).toEqual({ height: 36, lines: 3 });
    }
    expect(reads).toBeLessThan(1000);
  });
});
