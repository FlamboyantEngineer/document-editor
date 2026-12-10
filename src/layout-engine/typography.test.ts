import type { Attrs, Node as ProseMirrorNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema, findNode, parseMarkup } from '../../test/document-markup.js';
import type { TemplateFile } from '../model/format/template-format.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import type { Writable } from '../utils/writable.js';
import { keptTypography } from './kept-typography.js';
import { resolveLength, resolveSize } from './template-lengths.js';
import { blockTypography, fontString, markedFont } from './typography.js';

const template: TemplateFile = {
  ...BASE_TEMPLATE,
  styles: {
    ...BASE_TEMPLATE.styles,
    custom: { Quote: { font: 'Georgia', italic: true, lineHeight: 2, spaceAfter: '1em' } },
  },
  sections: [
    {
      name: 'annex',
      styles: { paragraph: { size: '10px', alignment: 'justify' } },
    },
  ],
};

function first(markup: string, type: string): ProseMirrorNode {
  const node = findNode(parseMarkup(markup), type);
  if (!node) throw new Error(`no ${type} in ${markup}`);
  return node;
}

const margins = (spaceBefore: string, spaceAfter: string) =>
  blockTypography(first('<p>a</p>', 'paragraph'), {
    template: { ...BASE_TEMPLATE, styles: { paragraph: { spaceBefore, spaceAfter } } },
  });
const at = (size: string, lineHeight: number) =>
  blockTypography(first('<p>a</p>', 'paragraph'), {
    template: { ...BASE_TEMPLATE, styles: { paragraph: { size, lineHeight } } },
  }).leading;

describe('typography', () => {
  it('DOCE-PAGINATION-9.2 keeps a block typography that equals the one worked out afresh', () => {
    // blockTypography reads the template, the font stacks and the scope, which the kept one is
    // made from or keyed by, and of the node its type, title flag, level and custom style.
    const fontStacks = { Georgia: 'Georgia, serif' };
    const kept = keptTypography({ template, fontStacks });
    const types = [
      'paragraph',
      'heading',
      'code_block',
      'footnote_entry',
      'figure_caption',
      'table_caption',
      'code_caption',
    ];
    let state = 5;
    const pick = <T>(values: readonly T[]): T => {
      state = (state * 1_664_525 + 1_013_904_223) >>> 0;
      const index = state % values.length;
      for (const [at, value] of values.entries()) if (at === index) return value;
      throw new Error('nothing to pick');
    };
    for (let round = 0; round < 600; round += 1) {
      const type = documentSchema.nodes[pick(types)];
      const attrs: Writable<Attrs> = {};
      if (type?.spec.attrs?.level) attrs.level = pick([1, 2, 3, 4, 5, 6]);
      if (type?.spec.attrs?.docTitle) attrs.docTitle = pick([true, false]);
      if (type?.spec.attrs?.className) attrs.className = pick(['', 'Quote', 'Other', 'Quote ']);
      const node = type?.create(attrs);
      if (!node) throw new Error('no node type');
      const scope = pick([null, undefined, '', 'annex', 'missing']);
      expect(kept(node, scope)).toEqual(blockTypography(node, { template, fontStacks, scope }));
    }
  });

  it('DOCE-PAGINATION-9.2 takes a paragraph, a heading and the title from the template', () => {
    const paragraph = blockTypography(first('<p>a</p>', 'paragraph'), { template });
    expect(paragraph).toMatchObject({
      font: { family: 'Arial', size: 12, weight: 400, italic: false },
      leading: 18,
      align: 'left',
      marginTop: 0,
      marginBottom: 8,
      padding: 0,
    });
    const heading = blockTypography(first('<h2>a</h2>', 'heading'), { template });
    expect(heading).toMatchObject({ font: { size: 20, weight: 700 }, leading: 24 });
    const title = documentSchema.nodes.heading?.create({ level: 1, docTitle: true });
    expect(title && blockTypography(title, { template }).font.size).toBe(24);
  });

  it('DOCE-PAGINATION-9.2 takes a section scope over the template', () => {
    const paragraph = first('<p>a</p>', 'paragraph');
    const annex = blockTypography(paragraph, { template, scope: 'annex' });
    expect(annex).toMatchObject({
      font: { family: 'Arial', size: 10 },
      leading: 15,
      align: 'justify',
    });
  });

  it('DOCE-PAGINATION-9.2 truncates a leading to the layout unit, as Chromium does', () => {
    // 11pt snaps to 14.671875px; times 1.4 is 20.540625, which Chromium draws as 20.53125.
    expect(at('11pt', 1.4)).toBe(20.53125);
    expect(at('13.7px', 1.5)).toBe(20.546875);
    expect(at('8pt', 1.5)).toBe(16);
  });

  it('DOCE-PAGINATION-9.2 DOCE-PAGINATION-2.2 truncates a margin to the layout unit, as Chromium draws it', () => {
    // 8pt is 10.667px, which Chromium keeps as 682/64 px; 14pt is 18.667px, kept as 1194/64 px.
    expect(margins('8pt', '14pt')).toMatchObject({ marginTop: 10.65625, marginBottom: 18.65625 });
    expect(margins('6pt', '0.5em')).toMatchObject({ marginTop: 8, marginBottom: 6 });
  });

  it('DOCE-PAGINATION-9.2 DOCE-PAGINATION-9.5 keeps the size CSS draws at beside the one it measures at', () => {
    // 8pt is 10.667px: measured at 682.67/64 px to the unit, 683/64, and drawn at 10.667px, whose
    // `em` margins Chromium truncates (10.65625) and whose struts it reads at 10.66px.
    const eightPoint = blockTypography(first('<p>a</p>', 'paragraph'), {
      template: { ...BASE_TEMPLATE, styles: { paragraph: { size: '8pt', spaceBefore: '1em' } } },
    });
    expect(eightPoint).toMatchObject({ font: { size: 10.671875, cssSize: 32 / 3 } });
    expect(eightPoint.marginTop).toBe(10.65625);
    // A size of whole layout units keeps no other.
    expect(at('12px', 1.5)).toBe(18);
    expect(margins('1em', '1em').font).not.toHaveProperty('cssSize');
  });

  it('DOCE-PAGINATION-9.2 resolves a relative paragraph size once, against the default size', () => {
    const at = (size: string) =>
      blockTypography(first('<p>a</p>', 'paragraph'), {
        template: { ...BASE_TEMPLATE, styles: { paragraph: { size, lineHeight: 1.5 } } },
      });
    expect(at('150%')).toMatchObject({ font: { size: 18 }, leading: 27 });
    expect(at('1.5em').font.size).toBe(18);
    // A heading's relative size still resolves against the paragraph's.
    const heading = blockTypography(first('<h1>a</h1>', 'heading'), {
      template: { ...BASE_TEMPLATE, styles: { paragraph: { size: '150%' } } },
    });
    expect(heading.font.size).toBe(36);
    // A custom style's relative size resolves against the paragraph's.
    const custom = blockTypography(
      documentSchema.nodes.paragraph?.create({ className: 'Big' }) ??
        first('<p>a</p>', 'paragraph'),
      {
        template: {
          ...BASE_TEMPLATE,
          styles: { paragraph: { size: '150%' }, custom: { Big: { size: '2em' } } },
        },
      },
    );
    expect(custom.font.size).toBe(36);
    // An unset heading takes 2em of the default paragraph size.
    const unset = { ...BASE_TEMPLATE, styles: {} };
    expect(blockTypography(first('<h1>a</h1>', 'heading'), { template: unset }).font.size).toBe(24);
  });

  it('DOCE-PAGINATION-9.2 lays a custom style over a paragraph and only its size and slant over a heading', () => {
    const paragraph = documentSchema.nodes.paragraph?.create({ className: 'Quote' });
    const heading = documentSchema.nodes.heading?.create({ level: 1, className: 'Quote' });
    if (!paragraph || !heading) throw new Error('schema has no paragraph or heading');
    expect(blockTypography(paragraph, { template })).toMatchObject({
      font: { family: 'Georgia', size: 12, weight: 400, italic: true },
      leading: 24,
      marginBottom: 12,
    });
    expect(blockTypography(heading, { template })).toMatchObject({
      font: { family: 'Arial', size: 22, weight: 700, italic: true },
    });
  });

  it('DOCE-PAGINATION-9.2 falls back as the reference stylesheet does', () => {
    const bare: TemplateFile = { formatVersion: 1, id: 'bare', name: 'Bare' };
    const paragraph = blockTypography(first('<p>a</p>', 'paragraph'), { template: bare });
    expect(paragraph).toMatchObject({ font: { family: 'serif', size: 12 }, leading: 18 });
    const heading = blockTypography(first('<h1>a</h1>', 'heading'), { template: bare });
    expect(heading).toMatchObject({ font: { family: 'serif', size: 24, weight: 700 } });
    expect(heading.leading).toBeCloseTo(28.8, 1);
    const code = blockTypography(first('<pre><code>a</code></pre>', 'code_block'), {
      template: bare,
    });
    expect(code).toMatchObject({ font: { family: 'monospace' }, padding: 8, codeSize: null });
    expect(resolveSize('50%', 12)).toBe(6);
    expect(resolveLength('2rem', 12)).toBe(32);
    expect(resolveLength('auto', 12)).toBeNull();
  });

  it('DOCE-PAGINATION-10.9 pads a code block’s text with the template’s code box padding', () => {
    const code = first('<pre><code>a</code></pre>', 'code_block');
    const padded: TemplateFile = {
      ...template,
      styles: { ...template.styles, blocks: { codePadding: '11pt' } },
      sections: [
        {
          name: 'annex',
          styles: { paragraph: { size: '10px' }, blocks: { codePadding: '1.5em' } },
        },
      ],
    };
    expect(blockTypography(code, { template: padded }).padding).toBeCloseTo(14.667, 3);
    // An em length counts in the scope's paragraph size, not in the code's own.
    expect(blockTypography(code, { template: padded, scope: 'annex' }).padding).toBe(15);
    expect(blockTypography(code, { template }).padding).toBe(8);
  });

  it('DOCE-PAGINATION-9.2 reads the lengths the stylesheet is given, and no other', () => {
    // The template's custom properties hold only lengths the format takes (`cssLength`), so the
    // stylesheet falls back for any other form, as the engine does.
    for (const value of ['.5em', '+1em', '12PT', 18, ' 12pt ', '-2pt', '1pc', '10%'])
      expect([value, resolveLength(value, 12)]).toEqual([value, null]);
    expect(resolveLength('0.5em', 12)).toBe(6);
    expect(resolveLength('12pt', 12)).toBe(16);
    // A percentage is a font size's alone, of the size around it.
    expect(resolveSize('150%', 12)).toBe(18);
    expect(resolveSize('-150%', 12)).toBeNull();
  });

  it('DOCE-PAGINATION-9.2 serves a family through the host font stacks', () => {
    const paragraph = blockTypography(first('<p>a</p>', 'paragraph'), {
      template,
      fontStacks: { Arial: '"Served Sans", sans-serif' },
    });
    expect(fontString(paragraph.font)).toBe('400 12px "Served Sans", sans-serif');
  });

  it('DOCE-PAGINATION-9.3 gives marks their fonts', () => {
    const doc = parseMarkup(
      '<p><strong>b</strong><em>i</em><code>c</code><sup>s</sup><sub><code>x</code></sub></p>',
    );
    const paragraph = findNode(doc, 'paragraph');
    if (!paragraph) throw new Error('no paragraph');
    const typography = blockTypography(paragraph, { template });
    const fonts: string[] = [];
    paragraph.forEach((child) => fonts.push(fontString(markedFont(typography, child.marks))));
    expect(fonts).toEqual([
      '700 12px Arial',
      'italic 400 12px Arial',
      '400 10px "Courier New"',
      '400 10px Arial',
      // Code is the outer element, so the subscript is smaller than the code's size.
      '400 8.328125px "Courier New"',
    ]);
    const heading = blockTypography(first('<h1>a</h1>', 'heading'), { template });
    const strong = documentSchema.marks.strong?.create();
    expect(strong && markedFont(heading, [strong]).weight).toBe(900);
  });
});

describe('fallbacks as the stylesheet inherits them', () => {
  it('DOCE-PAGINATION-9.11 slants a caption as an italic paragraph style when its own sets nothing', () => {
    const italic: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, paragraph: { italic: true } },
    };
    const caption = documentSchema.nodes.table_caption?.create();
    if (!caption) throw new Error('no table caption');
    // The caption text's font style is `inherit`, from the page content's paragraph style.
    expect(blockTypography(caption, { template: italic }).font.italic).toBe(true);
    // A heading's is its own, `normal` when unset.
    expect(blockTypography(first('<h2>a</h2>', 'heading'), { template: italic }).font.italic).toBe(
      false,
    );
  });

  it('DOCE-PAGINATION-9.3 sizes inline code in `em` against the block it is in', () => {
    const relative: TemplateFile = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, codeBlock: { size: '0.5em' } },
    };
    const code = documentSchema.marks.code?.create();
    if (!code) throw new Error('no code mark');
    const sized = (markup: string, type: string) =>
      markedFont(blockTypography(first(markup, type), { template: relative }), [code]).size;
    // The stylesheet gives inline code `font-size: 0.5em`, of the element around it.
    expect(sized('<p>a</p>', 'paragraph')).toBe(6);
    // The base template's first heading is 22px.
    expect(sized('<h1>a</h1>', 'heading')).toBe(11);
  });
});
