import { describe, expect, it } from 'vitest';
import { resolveLength } from '../../layout-engine/template-lengths.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  getTemplatePageMetrics,
  getTemplateProperties,
  resolveTemplateFile,
  type TemplateFile,
  type TemplateStyles,
} from '../index.js';
import { regionMaxHeight } from './template-properties.js';

const A4_WIDTH = (210 * 96) / 25.4;
const A4_HEIGHT = (297 * 96) / 25.4;
const MARGIN = (25.4 * 96) / 25.4;

const compact: TemplateFile = {
  ...BASE_TEMPLATE,
  id: 'compact',
  page: { size: 'US Letter', orientation: 'landscape', margins: { top: '0.5in', bottom: '1in' } },
  styles: {
    ...BASE_TEMPLATE.styles,
    heading1: { ...BASE_TEMPLATE.styles?.heading1, numbering: { format: 'A.', prefix: '' } },
    heading2: { ...BASE_TEMPLATE.styles?.heading2, numbering: { format: '' } },
  },
};

const wrapped = (wrapper: string, prefix: string, suffix = '') =>
  getTemplateProperties({
    ...BASE_TEMPLATE,
    styles: { equation: { wrapper, numbering: { format: '1', prefix, suffix } } },
  })['--doc-equation-counter-content'];

const at = (size: string) =>
  getTemplateProperties({
    ...BASE_TEMPLATE,
    styles: { ...BASE_TEMPLATE.styles, paragraph: { size } },
  })['--doc-paragraph-font-size'];

const ordered = (styles: TemplateStyles) =>
  getTemplateProperties({ formatVersion: 1, id: 'lists', styles })['--doc-ol-counter-content'];

const list = (bullet: string) =>
  getTemplateProperties({ formatVersion: 1, id: 'list', styles: { list: { bullet } } })[
    '--doc-ul-list-style-type'
  ];

describe('template properties', () => {
  it('DOCE-TEMPLATES-10.12 writes how each reference type shown as plain text presents', () => {
    const plain: TemplateFile = {
      ...BASE_TEMPLATE,
      references: {
        links: { 'internal-heading': false, 'external-document': true, 'bad key': false },
      },
    };
    const properties = getTemplateProperties(plain);
    expect(properties).toMatchObject({
      '--doc-reference-internal-heading-decoration': 'none',
      '--doc-reference-internal-heading-color': 'inherit',
      '--doc-reference-internal-heading-background': 'var(--doc-reference-plain-background)',
    });
    expect(
      Object.keys(properties).filter((name) => name.startsWith('--doc-reference-')),
    ).toHaveLength(3);
    expect(
      Object.keys(getTemplateProperties(BASE_TEMPLATE)).some((name) =>
        name.startsWith('--doc-reference-'),
      ),
    ).toBe(false);
  });

  it('DOCE-TEMPLATES-5.1 measures a scope page in pixels, turned for landscape', () => {
    const base = getTemplatePageMetrics(BASE_TEMPLATE);
    expect(base.width).toBeCloseTo(A4_WIDTH);
    expect(base.height).toBeCloseTo(A4_HEIGHT);
    expect(base.margins.left).toBeCloseTo(MARGIN);
    const letter = getTemplatePageMetrics(compact);
    expect(letter).toMatchObject({ width: 1056, height: 816 });
    expect(letter.margins).toMatchObject({ top: 48, bottom: 96 });
    const section = getTemplatePageMetrics(BASE_TEMPLATE, {
      name: 'wide',
      page: { orientation: 'landscape' },
    });
    expect(section.width).toBeCloseTo(A4_HEIGHT);
  });

  it('DOCE-TEMPLATES-5.2 writes the page, text styles, lists and tables as custom properties', () => {
    const properties = getTemplateProperties(BASE_TEMPLATE, { fontStacks: { Arial: 'Lab Sans' } });
    expect(properties['--doc-page-height']).toBe(`${String(A4_HEIGHT)}px`);
    expect(properties['--doc-paragraph-font-family']).toBe('Lab Sans');
    expect(properties['--doc-paragraph-font-size']).toBe('12px');
    expect(properties['--doc-paragraph-line-height']).toBe('1.5');
    expect(properties['--doc-heading-1-font-weight']).toBe('700');
    expect(properties['--doc-heading-1-margin-top']).toBe('16pt');
    expect(properties['--doc-code-font-family']).toBe('"Courier New"');
    expect(properties['--doc-ul-list-style-type']).toBe('disc');
    expect(properties['--doc-ol-counter-content']).toBe('counter(ordered-list, decimal) "." " "');
    expect(properties['--doc-table-header-background']).toBe('#e2e8f0');
    expect(properties['--doc-footnote-numbering-suffix']).toBe('"."');
    expect(properties['--doc-figure-caption-order']).toBe('1');
  });

  it('DOCE-TEMPLATES-2.5 writes the most a header or footer takes: a third of the page between its margins', () => {
    const base = getTemplatePageMetrics(BASE_TEMPLATE);
    const body = base.height - base.margins.top - base.margins.bottom;
    expect(getTemplateProperties(BASE_TEMPLATE)['--doc-page-region-max-height']).toBe(
      `${String(body / 3)}px`,
    );
    const letter = getTemplatePageMetrics(compact);
    expect(getTemplateProperties(compact)['--doc-page-region-max-height']).toBe(
      `${String((letter.height - letter.margins.top - letter.margins.bottom) / 3)}px`,
    );
    expect(regionMaxHeight(0)).toBe(Number.POSITIVE_INFINITY);
    // A page of no known size, as the web layout's, has no limit.
    const web = getTemplateProperties({ formatVersion: 1, id: 'web', page: { margins: {} } });
    expect(web).not.toHaveProperty('--doc-page-region-max-height');
  });

  it('DOCE-TEMPLATES-5.2 writes explicit web margins without fixed page dimensions', () => {
    const web = getTemplateProperties({
      formatVersion: 1,
      id: 'article',
      page: { margins: { left: '24px', bottom: '0px' } },
    });
    expect(web).toMatchObject({
      '--doc-page-margin-left': '24px',
      '--doc-page-margin-bottom': '0px',
    });
    expect(web).not.toHaveProperty('--doc-page-width');
    expect(web).not.toHaveProperty('--doc-page-height');
    expect(web).not.toHaveProperty('--doc-page-margin-right');
  });

  it('DOCE-TEMPLATES-5.2 writes a relative paragraph size in pixels, against the default size', () => {
    expect(at('150%')).toBe('18px');
    expect(at('1.25em')).toBe('15px');
    expect(at('1rem')).toBe('16px');
    expect(at('11pt')).toBe('11pt');
  });

  it('DOCE-PAGINATION-10.9 writes rem lengths in pixels at the root size the engine reads', () => {
    // A host page's own root size never reaches what the engine laid out at 16px.
    const properties = getTemplateProperties({
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        paragraph: { size: '0.75rem', spaceBefore: '2rem', spaceAfter: '0.5rem' },
        heading1: { size: '1.5rem' },
      },
    });
    expect(properties['--doc-paragraph-font-size']).toBe('12px');
    expect(properties['--doc-paragraph-margin-top']).toBe('32px');
    expect(properties['--doc-paragraph-margin-bottom']).toBe('8px');
    expect(properties['--doc-heading-1-font-size']).toBe('24px');
    expect(Object.values(properties).filter((value) => value.endsWith('rem'))).toEqual([]);
    expect(resolveLength('2rem', 12)).toBe(32);
  });

  it('DOCE-TEMPLATES-5.2 DOCE-TEMPLATES-5.8 leaves out a value that is not of its setting kind', () => {
    // A stored template as a host parses it, never validated: each value carries text of its own.
    const stored: TemplateFile = {
      formatVersion: 1,
      id: 'unchecked',
      styles: {
        paragraph: {
          color: 'red;}</style><script>alert(1)</script>',
          size: '1px; position: fixed',
          weight: 400,
          lineHeight: -1,
          spaceBefore: '1px}',
          spaceAfter: '6pt',
          indentation: 'calc(1px); top: 0',
        },
        heading1: {
          lineHeight: 1.2,
        },
        heading2: {},
        codeBlock: {
          background: 'url(https://example.com/a)',
        },
        list: {
          indentation: '1em; color: red',
          spaceBefore: '2px',
        },
        table: {
          border: {
            width: 'thick; top: 0',
            color: '#cbd5e1',
          },
          cellPadding: '2px;',
          header: {
            background: 'red;',
            weight: 7000,
          },
          rows: {
            odd: '#fff',
            even: 'white; top: 0',
          },
        },
        contents: {
          leader: {
            spacing: '1px;',
          },
          levels: [
            {
              indentation: '1em;',
            },
          ],
        },
      },
      changeBars: {
        insertions: {
          color: 'red; position: fixed',
        },
      },
    };
    const properties = getTemplateProperties(stored);
    for (const [name, value] of Object.entries(properties)) {
      expect(`${name}: ${value}`).not.toMatch(/[;{}<>]|fixed|url/);
    }
    for (const name of [
      '--doc-paragraph-color',
      '--doc-paragraph-font-size',
      '--doc-paragraph-line-height',
      '--doc-paragraph-text-align',
      '--doc-paragraph-margin-top',
      '--doc-paragraph-indentation',
      '--doc-heading-1-font-weight',
      '--doc-heading-2-font-family',
      '--doc-code-background',
      '--doc-list-indentation',
      '--doc-table-border-width',
      '--doc-table-cell-padding',
      '--doc-table-header-background',
      '--doc-table-header-font-weight',
      '--doc-table-row-even-background',
      '--doc-change-bar-insertions-color',
    ]) {
      expect(properties).not.toHaveProperty(name);
    }
    expect(properties).toMatchObject({
      '--doc-paragraph-font-weight': '400',
      '--doc-paragraph-margin-bottom': '6pt',
      '--doc-heading-1-line-height': '1.2',
      '--doc-list-margin-top': '2px',
      '--doc-table-border-color': '#cbd5e1',
      '--doc-table-row-odd-background': '#fff',
    });
  });

  it('DOCE-TEMPLATES-5.3 keeps whole Unicode characters around equation numbers', () => {
    expect(wrapped('🙶🙷', 'Eq. ')).toBe('"🙶Eq. " counter(equation, decimal) "🙷" " "');
    expect(wrapped('🙶🙷', '🙶Eq. ', '🙷')).toBe(wrapped('🙶🙷', 'Eq. '));
    expect(wrapped('🔹', 'Eq. ')).toBe('"🔹Eq. " counter(equation, decimal) " "');
  });

  it('DOCE-TEMPLATES-5.3 writes numbering as counter content and restarts objects by heading', () => {
    const base = getTemplateProperties(BASE_TEMPLATE);
    expect(base['--doc-heading-2-counter-content']).toBe(
      'counter(h1, decimal) "." counter(h2, decimal) "." " "',
    );
    expect(base['--doc-heading-4-numbering-enabled']).toBe('0');
    expect(base['--doc-table-counter-content']).toContain('"Table "');
    expect(base['--doc-h1-counter-set-extra']).toBe('figure 0 table 0 codeblock 0 equation 0');
    expect(base['--doc-h2-counter-set-extra']).toBeUndefined();
    expect(base['--doc-equation-counter-content']).toMatch(/^"\(Eq\. " .* "\)" " "$/);
    const letters = getTemplateProperties(compact);
    expect(letters['--doc-heading-1-counter-content']).toBe('counter(h1, upper-alpha) "." " "');
    expect(letters['--doc-heading-2-numbering-enabled']).toBe('0');
  });

  it('DOCE-TEMPLATES-5.4 reads a section scope over the template', () => {
    const section = {
      name: 'appendix',
      styles: { paragraph: { size: '10px' } },
      footnotes: { suffix: ')' },
    };
    const properties = getTemplateProperties(BASE_TEMPLATE, { section });
    expect(properties['--doc-paragraph-font-size']).toBe('10px');
    expect(properties['--doc-paragraph-line-height']).toBe('1.5');
    expect(properties['--doc-footnote-numbering-suffix']).toBe('")"');
  });

  it('DOCE-TEMPLATES-5.7 sets only what a root template sets', () => {
    const article = resolveTemplateFile(
      {
        formatVersion: 1,
        id: 'article',
        page: { size: 'A4', margins: { top: '24px', right: '24px', bottom: '24px', left: '24px' } },
        styles: { heading1: { size: '22px', numbering: { format: '' } } },
      },
      { loadTemplate: () => BASE_TEMPLATE, baseTemplateId: null },
    );
    const properties = getTemplateProperties(article);
    expect(properties['--doc-page-margin-left']).toBe('24px');
    expect(properties['--doc-heading-1-font-size']).toBe('22px');
    expect(properties['--doc-heading-1-numbering-enabled']).toBe('0');
    expect(properties['--doc-heading-2-numbering-enabled']).toBe('0');
    expect(properties['--doc-paragraph-font-family']).toBeUndefined();
  });

  it('DOCE-TEMPLATES-5.8 DOCE-TEMPLATES-5.9 writes the change bars, a disabled kind transparent, on their side', () => {
    const properties = getTemplateProperties(BASE_TEMPLATE);
    expect(properties).toMatchObject({
      '--doc-change-bar-insertions-color': '#00dd00',
      '--doc-change-bar-deletions-color': '#dd0000',
      '--doc-change-bar-modifications-color': '#0000dd',
      '--doc-change-bar-formatting-color': '#dd00dd',
      '--doc-change-bar-width': '5px',
      '--doc-change-bar-left': 'calc(-1 * (10px + 5px))',
      '--doc-change-bar-right': 'auto',
    });
    const right = getTemplateProperties({
      formatVersion: 1,
      id: 'right',
      changeBars: { side: 'right', insertions: { enabled: false, color: '#00dd00' } },
    });
    expect(right['--doc-change-bar-insertions-color']).toBe('transparent');
    expect(right['--doc-change-bar-left']).toBe('auto');
    expect(right['--doc-change-bar-right']).toBe('calc(-1 * (8px + 4px))');
    // A template that sets no change bars draws the base template's.
    const plain = resolveTemplateFile(
      { formatVersion: 1, id: 'plain' },
      {
        loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
        baseTemplateId: BASE_TEMPLATE_ID,
      },
    );
    expect(getTemplateProperties(plain)).toMatchObject({
      '--doc-change-bar-insertions-color': '#00dd00',
      '--doc-change-bar-width': '5px',
    });
    expect(
      getTemplateProperties(BASE_TEMPLATE, { section: { name: 'appendix' } }),
    ).not.toHaveProperty('--doc-change-bar-width');
    // DOCE-TEMPLATES-5.9: a section with change bars of its own sets them over the document's.
    const annex = getTemplateProperties(BASE_TEMPLATE, {
      section: { name: 'annex', changeBars: { side: 'right' } },
    });
    expect(annex).toMatchObject({
      '--doc-change-bar-left': 'auto',
      '--doc-change-bar-right': 'calc(-1 * (10px + 5px))',
      '--doc-change-bar-insertions-color': '#00dd00',
    });
  });

  it('DOCE-TEMPLATES-5.9 merges a section change bars over the document kind by kind', () => {
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'bars',
      changeBars: {
        insertions: { enabled: false, color: '#00dd00' },
        deletions: { color: '#dd0000' },
      },
    };
    // A section that sets only a colour keeps whether the document shows the kind.
    const recoloured = getTemplateProperties(template, {
      section: { name: 'annex', changeBars: { insertions: { color: '#008800' }, deletions: null } },
    });
    expect(recoloured['--doc-change-bar-insertions-color']).toBe('transparent');
    // A kind the section leaves unset, or sets to nothing, is the document's.
    expect(recoloured['--doc-change-bar-deletions-color']).toBe('#dd0000');
    const shown = getTemplateProperties(template, {
      section: { name: 'annex', changeBars: { insertions: { enabled: true } } },
    });
    expect(shown['--doc-change-bar-insertions-color']).toBe('#00dd00');
  });

  it('DOCE-NUMBERING-2.6 reads switched-off numbering as an empty format, keeping the format', () => {
    const off = { enabled: false } as const;
    const properties = getTemplateProperties({
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        heading1: { numbering: { ...BASE_TEMPLATE.styles?.heading1?.numbering, ...off } },
        paragraph: { numbering: { ...BASE_TEMPLATE.styles?.paragraph?.numbering, ...off } },
        table: { numbering: { ...BASE_TEMPLATE.styles?.table?.numbering, ...off } },
      },
    });
    expect(properties['--doc-heading-1-numbering-enabled']).toBe('0');
    expect(properties['--doc-paragraph-numbering-enabled']).toBe('0');
    const blank = getTemplateProperties({
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, table: { numbering: { prefix: 'Table ', format: '' } } },
    });
    expect(properties['--doc-table-counter-content']).toBe(blank['--doc-table-counter-content']);
    expect(properties['--doc-heading-2-numbering-enabled']).toBe('1');
  });

  it('DOCE-TEMPLATES-10.2 writes a bullet keyword as a list style and other text as a string', () => {
    expect(list('square')).toBe('square');
    expect(list('–')).toBe('"– "');
    expect(list('"</style>')).toBe(String.raw`"\"\3C /style\3E  "`);
  });

  it('DOCE-TEMPLATES-10.5 writes list number affixes', () => {
    const properties = getTemplateProperties({
      formatVersion: 1,
      id: 'lists',
      styles: { list: { format: 'a)', prefix: '(', suffix: ':' } },
    });
    expect(properties).toMatchObject({
      '--doc-ol-list-style-type': 'lower-alpha',
      '--doc-ol-counter-content': '"(" counter(ordered-list, lower-alpha) ")" ":" " "',
    });
    const prefixOnly = getTemplateProperties({
      formatVersion: 1,
      id: 'prefix',
      styles: { list: { prefix: '#' } },
    });
    expect(prefixOnly['--doc-ol-counter-content']).toBe(
      '"#" counter(ordered-list, decimal) "." " "',
    );
  });

  it('DOCE-TEMPLATES-10.10 numbers a list without a format of its own like heading 1', () => {
    expect(ordered({ list: { bullet: 'disc' }, heading1: { numbering: { format: 'A.' } } })).toBe(
      'counter(ordered-list, upper-alpha) "." " "',
    );
    expect(ordered({ list: { format: 'i)' }, heading1: { numbering: { format: 'A.' } } })).toBe(
      'counter(ordered-list, de-lower-roman) ")" " "',
    );
    expect(ordered({ list: { bullet: 'disc' } })).toBeUndefined();
  });
});
