import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import type { Fields } from '../../utils/value-guards.js';
import {
  CUSTOM_STYLE_NAME,
  getTemplateProperties,
  isNumberingFormat,
  isStoredFile,
  isTemplateBullet,
  TEMPLATE_SHAPE,
  type TemplateFile,
  validateTemplateFile,
} from '../index.js';
import { BASE_TEMPLATE } from '../templates/base-template.js';

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'report',
  name: 'Report',
  parent: 'base',
  page: { size: 'A4', orientation: 'portrait', margins: { top: '25mm', left: '1in' } },
  styles: {
    paragraph: {
      font: 'Arial',
      size: '11pt',
      lineHeight: 1.4,
      numbering: { format: '1.', levels: [{ format: 'a)', textIndent: '12pt' }] },
    },
    heading1: { weight: 700, color: '#111827', numbering: { format: '1.', prefix: '' } },
    table: { caption: { placement: 'above', label: { weight: 600 } }, repeatHeader: true },
    custom: { lead: { size: '14pt' } },
  },
  header: {
    content: [
      { type: 'paragraph', content: [{ type: 'variable', attrs: { key: 'page.current' } }] },
    ],
  },
  footnotes: { numbering: 'page', separator: { enabled: false } },
  references: {
    formats: { 'internal-figure': 'Figure {{ref.numbering}}' },
    links: { 'internal-table': false },
  },
  sections: [{ name: 'scope', required: true, content: [{ type: 'paragraph' }] }],
  extensions: { host: { anything: [1, 2] } },
};

const page = (left: string, right: string) => ({
  size: 'A4' as const,
  margins: { left, right },
});

const colored = (color: string) =>
  validateTemplateFile({ formatVersion: 1, id: 'colors', styles: { paragraph: { color } } });

const sectioned = (section: Fields) =>
  validateTemplateFile({
    formatVersion: 1,
    id: 'sectioned',
    sections: [{ name: 'body', ...section }],
  });

// A template of A6 pages between margins of 64 mm, with regions of its own.
const smallPages = (regions: Partial<TemplateFile>) =>
  validateTemplateFile({
    ...TEMPLATE,
    page: { size: 'A6', margins: { top: '64mm', bottom: '64mm' } },
    ...regions,
    sections: [{ name: 'body' }],
  });

describe('stored template format', () => {
  it('DOCE-FORMAT-2.1 accepts every setting of the format', () => {
    expect(validateTemplateFile(TEMPLATE, { schema: documentSchema })).toEqual([]);
    expect(TEMPLATE_SHAPE).toHaveProperty('object.sections');
  });

  it('DOCE-FORMAT-2.2 names each setting that is unknown or of the wrong kind', () => {
    const errors = validateTemplateFile(
      {
        ...TEMPLATE,
        page: { size: 'B7', margins: { top: 12 } },
        styles: { paragraph: { fontColor: '#000', lineHeight: 0, size: '11' } },
        footnotes: { numbering: 'per-page' },
      },
      { schema: documentSchema },
    );
    expect(errors).toEqual([
      expect.stringContaining('template.page.size must be one of A0'),
      'template.page.margins.top must be an absolute length, such as 12pt or 20mm, not a font-relative one',
      'template.styles.paragraph.fontColor is not a template setting',
      'template.styles.paragraph.lineHeight must be a positive number',
      'template.styles.paragraph.size must be a font size with a unit, such as 12pt or 120%',
      'template.footnotes.numbering must be one of document, page',
    ]);
  });

  it('DOCE-FORMAT-2.2 takes a percentage only for a font size, and no negative length', () => {
    const errors = validateTemplateFile(
      {
        ...TEMPLATE,
        styles: {
          paragraph: { size: '150%', spaceBefore: '10%', indentation: '-2pt' },
          heading1: { size: '-1em', spaceAfter: '.5em' },
        },
      },
      { schema: documentSchema },
    );
    expect(errors).toEqual([
      'template.styles.paragraph.spaceBefore must be a length with a unit, such as 12pt',
      'template.styles.paragraph.indentation must be a length with a unit, such as 12pt',
      'template.styles.heading1.size must be a font size with a unit, such as 12pt or 120%',
      'template.styles.heading1.spaceAfter must be a length with a unit, such as 12pt',
    ]);
  });

  it('DOCE-FORMAT-2.2 takes only an absolute length for a page margin and a header or footer', () => {
    const errors = validateTemplateFile(
      {
        ...TEMPLATE,
        page: { margins: { top: '2em', left: '1in' } },
        header: { height: '1.5em', spacingToContent: '0.5em' },
        footer: { height: '0pt', spacingToContent: '1rem' },
        // A footnote area's lengths are in its text's size, as the layout reads them.
        footnotes: { spacingToContent: '1em', entrySpacing: '0.5em' },
        sections: [{ name: 'body', header: { spacingToContent: '0.5em' } }],
      },
      { schema: documentSchema },
    );
    const absolute = 'must be an absolute length, such as 12pt or 20mm, not a font-relative one';
    expect(errors).toEqual([
      `template.page.margins.top ${absolute}`,
      `template.header.height ${absolute}`,
      `template.header.spacingToContent ${absolute}`,
      `template.sections[0].header.spacingToContent ${absolute}`,
      `template.footer.spacingToContent ${absolute}`,
    ]);
  });

  it("DOCE-FORMAT-2.1 keeps a section's own extensions, and rejects keys it does not know", () => {
    expect(sectioned({ extensions: { review: { stage: 'draft' } } })).toEqual([]);
    expect(sectioned({ workflow: 'draft' })).toEqual([
      'template.sections[0].workflow is not a template setting',
    ]);
  });

  it('DOCE-FORMAT-2.1 takes any plain CSS color, and no color that carries more', () => {
    for (const color of [
      '#1f2937',
      'rgb(31 41 55)',
      'rgba(31, 41, 55, 0.5)',
      'hsl(210 20% 30%)',
      'navy',
    ])
      expect(colored(color)).toEqual([]);
    for (const color of ['red; position: fixed', 'url(x)', 'rgb(var(--x))'])
      expect(colored(color)).toEqual(['template.styles.paragraph.color must be a color']);
    expect(
      getTemplateProperties({
        formatVersion: 1,
        id: 'colors',
        styles: { paragraph: { color: 'navy' } },
      })['--doc-paragraph-color'],
    ).toBe('navy');
  });

  it('DOCE-FORMAT-2.2 names a setting called like a member of every object', () => {
    // As a host parses a stored template: `__proto__` is then a setting of its own.
    const stored: unknown = JSON.parse(
      '{"formatVersion":1,"id":"plain","constructor":{"size":"A4"},"__proto__":{"size":"A4"},' +
        '"toString":null,"styles":{"hasOwnProperty":{},"paragraph":{"valueOf":"12pt"}}}',
    );
    expect(isStoredFile(stored) && validateTemplateFile(stored)).toEqual([
      'template.constructor is not a template setting',
      'template.__proto__ is not a template setting',
      'template.toString is not a template setting',
      'template.styles.hasOwnProperty is not a template setting',
      'template.styles.paragraph.valueOf is not a template setting',
    ]);
  });

  it('DOCE-FORMAT-2.3 checks the template identity, references and sections', () => {
    const errors = validateTemplateFile({
      ...TEMPLATE,
      id: 'my report',
      name: 'Bad\u0007name',
      references: { formats: { poster: 'x', 'internal-heading': '{{nope}}' } },
      sections: [{ name: 'Scope' }, { name: 'a' }, { name: 'a' }],
    });
    expect(errors).toEqual([
      'template.id must use letters, digits, underscores or hyphens',
      'template.name must not contain control or formatting characters',
      'template.references.formats.poster is not a reference type',
      expect.stringContaining('template.references.formats.internal-heading: Use only'),
      'template.sections[0].name must use lower-case letters, digits or underscores',
      'template.sections[2].name is used by another section',
    ]);
    expect(validateTemplateFile({ ...TEMPLATE, formatVersion: 0 })).toEqual([
      'template.formatVersion must be 1',
    ]);
  });

  it('DOCE-FORMAT-2.4 checks template content against the schema', () => {
    const errors = validateTemplateFile(
      { ...TEMPLATE, header: { content: [{ type: 'poster' }] } },
      { schema: documentSchema },
    );
    expect(errors).toEqual(['template.header.content: [0]: unknown node poster']);
    expect(validateTemplateFile({ ...TEMPLATE, header: { content: 'Header' } })).toEqual([
      'template.header.content must be a list of content',
    ]);
  });

  it('DOCE-FORMAT-2.3 reports a missing section without interrupting asset validation', () => {
    expect(validateTemplateFile({ ...TEMPLATE, sections: [null] })).toContain(
      'template.sections[0].name must use lower-case letters, digits or underscores',
    );
  });

  it('DOCE-FORMAT-2.4 checks the shape of content and its images when no schema was supplied', () => {
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        header: { content: [{ type: 'future' }, { type: 'image', attrs: {} }] },
      }),
    ).toEqual(['template.header.content[1]: a template image must name its asset (assetId)']);
    const malformed = { content: [null, { type: 'future', content: {} }] };
    expect(validateTemplateFile({ ...TEMPLATE, header: malformed })).toEqual([
      'template.header.content must be a list of content',
    ]);
  });

  it('DOCE-FORMAT-2.4 reports content a page header or footer cannot hold', () => {
    const columns = {
      type: 'columns',
      content: [{ type: 'column', content: [{ type: 'paragraph' }] }],
    };
    const errors = validateTemplateFile(
      {
        ...TEMPLATE,
        header: { content: [{ type: 'paragraph' }, columns] },
        sections: [{ name: 'body', content: [columns], footer: { content: [columns] } }],
      },
      { schema: documentSchema },
    );
    expect(errors).toEqual([
      'template.header.content: [1]: a page header or footer does not allow columns',
      'template.sections[0].footer.content: [0]: a page header or footer does not allow columns',
    ]);
  });
  it('DOCE-FORMAT-2.4 reports body-only content in a page header or footer, at any depth', () => {
    const marker = { type: 'footnote', attrs: { id: 'n1' } };
    const errors = validateTemplateFile({
      ...TEMPLATE,
      header: { content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }, marker] }] },
      footer: { content: [{ type: 'paragraph' }, { type: 'pageBreak' }] },
      sections: [
        {
          name: 'body',
          content: [{ type: 'pageBreak' }, { type: 'contents' }],
          header: { content: [{ type: 'contents', attrs: { kind: 'figures' } }] },
          footer: { content: [{ type: 'contents' }] },
        },
      ],
    });
    expect(errors).toEqual([
      'template.header.content: [0].content[1]: a page header or footer does not allow a footnote marker',
      'template.sections[0].header.content: [0]: a page header or footer does not allow a list of figures',
      'template.sections[0].footer.content: [0]: a page header or footer does not allow a list of contents',
      'template.footer.content: [1]: a page header or footer does not allow a page break',
    ]);
  });

  it('DOCE-FORMAT-2.4 reports stored list tokens and oversized regions together', () => {
    const list = { type: 'paragraph', content: [{ type: 'text', text: '{{ list_of_tables }}' }] };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'lists',
      header: { content: [{ type: 'blockquote', content: [list] }], height: '300mm' },
      footer: { content: [list] },
      sections: [{ name: 'scope', content: [list] }],
    };
    const expected = [
      'template.header.content: [0].content[0]: a page header or footer does not allow the list token {{list_of_tables}}',
      'template.footer.content: [0]: a page header or footer does not allow the list token {{list_of_tables}}',
      'template.header.height takes more than a third of the page between its margins',
    ];
    expect(validateTemplateFile(template)).toEqual(expected);
    expect(validateTemplateFile(template, { schema: documentSchema })).toEqual(expected);
    expect(template.footer?.content).toEqual([list]);
  });

  it('DOCE-FORMAT-2.4 reports a header or footer that takes more than a third of the page between its margins', () => {
    const tall = { content: [{ type: 'paragraph' }], height: '160mm' };
    const past = 'takes more than a third of the page between its margins';
    // A4 less its margins is 246.2 mm, a third of it 82.07 mm: regions of 160 mm take more, on the
    // template's pages, which a section taking the same pages does not report again, and on a
    // section's own pages, larger or smaller, but not on a section with its own short regions.
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        header: tall,
        footer: tall,
        sections: [
          { name: 'body' },
          { name: 'wide', page: { size: 'A3' } },
          { name: 'short', header: { height: '20mm' }, footer: { inherit: false, height: '1mm' } },
          {
            name: 'small',
            page: { size: 'A6' },
            header: { height: '90mm' },
            footer: { inherit: false, height: '1mm' },
          },
        ],
      }),
    ).toEqual([
      `template.header.height ${past}`,
      `template.footer.height ${past}`,
      `template.sections[1].header.height ${past}`,
      `template.sections[1].footer.height ${past}`,
      `template.sections[3].header.height ${past}`,
    ]);
    // A region without content takes its height too: the pages keep it.
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        header: { height: '99999px' },
        sections: [{ name: 'body' }],
      }),
    ).toEqual([`template.header.height ${past}`]);
    // A height within the share that its space to the content takes past it is reported there.
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        footer: { height: '80mm', spacingToContent: '10mm' },
        sections: [{ name: 'body' }],
      }),
    ).toEqual([
      'template.footer.spacingToContent with the space above it takes more than a third of the page between its margins',
    ]);
    // The page size and margins a template does not set are its parent's: the base template's
    // unless another is given.
    const parent: TemplateFile = { formatVersion: 1, id: 'tall', page: { size: 'A0' } };
    expect(
      validateTemplateFile(
        { formatVersion: 1, id: 'child', header: tall, footer: tall },
        { parent },
      ),
    ).toEqual([]);
    expect(
      validateTemplateFile({ formatVersion: 1, id: 'child', header: tall, footer: tall }),
    ).toEqual([`template.header.height ${past}`, `template.footer.height ${past}`]);
    expect(
      validateTemplateFile(
        { formatVersion: 1, id: 'root', header: tall, footer: tall },
        { parent: null },
      ),
    ).toEqual([]);
  });

  it('DOCE-FORMAT-2.4 accepts an exact third of the page in absolute units', () => {
    const parent: TemplateFile = {
      formatVersion: 1,
      id: 'parent',
      page: { size: 'A6', margins: { top: '14mm', bottom: '14mm' } },
      footer: { height: '35mm' },
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'child',
      parent: 'parent',
      header: { height: '40mm' },
      footer: { spacingToContent: '0.5cm' },
    };
    expect(validateTemplateFile(template, { parent })).toEqual([]);
    expect(
      validateTemplateFile({ ...template, footer: { spacingToContent: '0.500001cm' } }, { parent }),
    ).toEqual([
      'template.footer.spacingToContent with the space above it takes more than a third of the page between its margins',
    ]);
  });

  it('DOCE-FORMAT-2.4 checks the content and the inherited geometry of a section independently', () => {
    const parent: TemplateFile = {
      formatVersion: 1,
      id: 'parent',
      header: {
        height: '55mm',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Parent header' }] }],
      },
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'child',
      parent: parent.id,
      page: { size: 'A4' },
      sections: [
        {
          name: 'smaller',
          page: { size: 'A6' },
          header: { inherit: true, height: '3mm' },
          content: [{ type: 'image', attrs: {} }],
        },
        { name: 'unchanged' },
      ],
    };
    expect(validateTemplateFile(template, { parent })).toEqual([
      'template.sections[0].content[0]: a template image must name its asset (assetId)',
      'template.sections[0].header.height takes more than a third of the page between its margins',
    ]);
  });

  it('DOCE-FORMAT-2.4 reports pages whose margins, header and footer leave no three lines for text', () => {
    const roomDown =
      'leaves no room for three lines of text between its margins, header and footer';
    // Regions within their share beside margins that leave little: 20 mm of A6 between margins of
    // 64 mm hold three lines of the paragraph text, but not less a header and a footer of 6.5 mm.
    expect(smallPages({})).toEqual([]);
    expect(smallPages({ header: { height: '6.5mm' }, footer: { height: '6.5mm' } })).toEqual([
      `template.page ${roomDown}`,
    ]);
  });
  it('DOCE-FORMAT-2.5 reports margins that leave no ten characters of text across', () => {
    const across = 'leave no room for ten characters of text between the left and right margins';
    // A4 is 210 mm across; ten characters of the 11pt paragraph text take 29.1 mm.
    expect(validateTemplateFile({ ...TEMPLATE, page: page('105mm', '105mm') })).toEqual([
      `template.page.margins ${across}`,
    ]);
    expect(validateTemplateFile({ ...TEMPLATE, page: page('104.8mm', '104.8mm') })).toEqual([
      `template.page.margins ${across}`,
    ]);
    expect(validateTemplateFile({ ...TEMPLATE, page: page('70mm', '70mm') })).toEqual([]);
    // A section's own page, landscape, is measured across its long side.
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        page: page('100mm', '100mm'),
        sections: [{ name: 'wide', page: { orientation: 'landscape' } }],
      }),
    ).toEqual([`template.page.margins ${across}`]);
  });

  it('DOCE-FORMAT-2.5 resolves a paragraph’s em and percentage sizes using the layout default', () => {
    for (const size of ['0.1em', '10%']) {
      const template = { ...TEMPLATE, styles: { paragraph: { size } } };
      expect(validateTemplateFile(template)).toEqual([
        'template.styles.paragraph.size is too small to read: a font size must be at least 1pt',
      ]);
      expect(
        Number.parseFloat(getTemplateProperties(template)['--doc-paragraph-font-size'] ?? ''),
      ).toBeCloseTo(1.2);
    }
    expect(
      validateTemplateFile({ ...TEMPLATE, styles: { paragraph: { size: '0.1rem' } } }),
    ).toEqual([]);
  });

  it('DOCE-FORMAT-2.5 bounds text sizes, line heights and lengths by the room for text', () => {
    const errors = validateTemplateFile({
      ...TEMPLATE,
      styles: {
        paragraph: { size: '0pt', lineHeight: 40, spaceBefore: '300mm', indentation: '400mm' },
        heading1: { size: '900pt', spaceAfter: '161mm' },
        heading2: { size: '0.5pt', lineHeight: 0.4 },
        list: { indentation: '150mm' },
        figure: { defaultWidth: '400mm' },
        custom: { lead: { size: '1pt' } },
      },
      footnotes: { spacingToContent: '280mm', text: { size: '0.05em' } },
    });
    expect(errors).toEqual([
      'template.styles.paragraph.size is too small to read: a font size must be at least 1pt',
      'template.styles.paragraph.lineHeight must be from 0.5 to 5 times the font size',
      'template.styles.paragraph.spaceBefore is larger than the room the page leaves for text',
      'template.styles.paragraph.indentation leaves no room for ten characters of text between the margins',
      'template.styles.heading1.size is too large: a line of it does not fit between the margins, header and footer',
      'template.styles.heading1.spaceAfter is larger than the room the page leaves for text',
      'template.styles.heading2.size is too small to read: a font size must be at least 1pt',
      'template.styles.heading2.lineHeight must be from 0.5 to 5 times the font size',
      'template.styles.list.indentation leaves no room for ten characters of text between the margins',
      'template.footnotes.spacingToContent is larger than the room the page leaves for text',
      'template.footnotes.text.size is too small to read: a font size must be at least 1pt',
    ]);
    // Generous bounds: the base template, a large heading, deep spacing and indentation that leaves
    // text beside it.
    expect(validateTemplateFile(BASE_TEMPLATE)).toEqual([]);
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        styles: {
          paragraph: { size: '300%', lineHeight: 5, spaceBefore: '5em', indentation: '80mm' },
          heading1: { size: '10em', lineHeight: 0.5 },
          custom: { lead: { size: '1pt' } },
        },
      }),
    ).toEqual([]);
  });
  it('DOCE-FORMAT-2.5 reads the text bounds of a section on its own pages', () => {
    // A heading that fits A4 is too tall for an A7 section that takes it, and a section's own
    // small size is reported where it is.
    expect(
      validateTemplateFile({
        ...TEMPLATE,
        page: { size: 'A4', margins: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } },
        styles: { heading1: { size: '250pt' } },
        sections: [
          { name: 'body' },
          { name: 'pocket', page: { size: 'A7' } },
          { name: 'notes', styles: { paragraph: { size: '0.5pt' } } },
        ],
      }),
    ).toEqual([
      'template.sections[1].styles.heading1.size is too large: a line of it does not fit between the margins, header and footer',
      'template.sections[2].styles.paragraph.size is too small to read: a font size must be at least 1pt',
    ]);
  });
});

const image = (attrs: Fields) => ({
  type: 'paragraph',
  content: [{ type: 'image', attrs }],
});

describe('template setting rules', () => {
  it('DOCE-TEMPLATES-10.1 accepts numbering formats of up to six levels with their separators', () => {
    for (const format of ['', '1', '1.1.', 'A-1', 'a)', 'I.1.a', '1:1_1/1 1)', '1.1.1.1.1.1.']) {
      expect(isNumberingFormat(format)).toBe(true);
    }
    for (const format of ['x', '.1', '1.1.1.1.1.1.1', '1,1', 'B', 7]) {
      expect(isNumberingFormat(format)).toBe(false);
    }
    const errors = validateTemplateFile({
      ...TEMPLATE,
      styles: {
        heading2: { numbering: { format: '1,1', enabled: 'yes' } },
        paragraph: { numbering: { levels: [{ format: '#' }] } },
        list: { format: 'x.' },
      },
    });
    expect(errors).toEqual([
      'template.styles.heading2.numbering.format must be a numbering format: up to six of 1, a, A, i or I, each with its separators',
      'template.styles.heading2.numbering.enabled must be true or false',
      expect.stringMatching(/^template\.styles\.paragraph\.numbering\.levels\[0\]\.format must be/),
      expect.stringMatching(/^template\.styles\.list\.format must be a numbering format/),
    ]);
  });

  it('DOCE-TEMPLATES-10.2 accepts a bullet keyword or a short text, never control characters', () => {
    for (const bullet of ['disc', 'circle', 'square', 'none', '–', '»', '"x"']) {
      expect(isTemplateBullet(bullet)).toBe(true);
    }
    for (const bullet of ['', ' ', 'nine char', 'a\u0000', '\u202e!', 3]) {
      expect(isTemplateBullet(bullet)).toBe(false);
    }
    expect(
      validateTemplateFile({ ...TEMPLATE, styles: { list: { bullet: 'a long bullet' } } }),
    ).toEqual([
      'template.styles.list.bullet must be disc, circle, square, none or up to 8 characters of text',
    ]);
  });

  it('DOCE-TEMPLATES-10.3 names custom styles with a letter, then up to 15 more', () => {
    expect(CUSTOM_STYLE_NAME.test('lead_note-2')).toBe(true);
    expect(CUSTOM_STYLE_NAME.test('2lead')).toBe(false);
    const errors = validateTemplateFile({
      ...TEMPLATE,
      styles: { custom: { lead: {}, 'two words': {} } },
      sections: [{ name: 'scope', styles: { custom: { averyveryverylongname: {} } } }],
    });
    expect(errors).toEqual([
      'template.styles.custom.two words must be named with a letter, then letters, digits, underscores or hyphens, 16 at most',
      'template.sections[0].styles.custom.averyveryverylongname must be named with a letter, then letters, digits, underscores or hyphens, 16 at most',
    ]);
  });

  it('DOCE-TEMPLATES-10.9 reports template images stored by address or without an asset', () => {
    const errors = validateTemplateFile(
      {
        ...TEMPLATE,
        header: {
          content: [image({ src: 'https://example.com/seal.png', width: 20, height: 20 })],
        },
        sections: [{ name: 'scope', placeholder: [image({ alt: 'Seal', width: 20, height: 20 })] }],
      },
      { schema: documentSchema },
    );
    expect(errors).toEqual([
      'template.header.content[0].content[0]: a template image is stored by its asset, not by an address (src)',
      'template.sections[0].placeholder[0].content[0]: a template image must name its asset (assetId)',
    ]);
    expect(
      validateTemplateFile({ ...TEMPLATE, header: { content: [image({ assetId: 'seal' })] } }),
    ).toEqual([]);
    // Every image has a size (DOCE-SCHEMA-3.14).
    expect(
      validateTemplateFile(
        { ...TEMPLATE, header: { content: [image({ assetId: 'seal' })] } },
        { schema: documentSchema },
      ),
    ).toEqual(['template.header.content: [0].content[0]: image has no width or height']);
    expect(validateTemplateFile({ ...TEMPLATE, sections: 'none' })).toEqual([
      'template.sections must be a list',
    ]);
  });
});
