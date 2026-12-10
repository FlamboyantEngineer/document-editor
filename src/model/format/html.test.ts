import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import type { StoredContent } from './document-format.js';
import { writeDocumentFile } from './document-format-write.js';
import {
  cleanWordHtml,
  isWordHtml,
  readHtml,
  readHtmlContent,
  writeHtml,
  writeHtmlContent,
} from './html.js';

const WORD = [
  '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body>',
  '<p class="MsoNormal" style="mso-margin-top-alt:auto;color:red">Intro<o:p></o:p></p>',
  '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">·<span> </span></span><![endif]>One</p>',
  '<p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><![if !supportLists]><span style="mso-list:Ignore">o<span> </span></span><![endif]>Nested</p>',
  '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">·<span> </span></span><![endif]>Two</p>',
  '</body></html>',
].join('');

const lists = (...items: string[]) =>
  cleanWordHtml(`<body>${items.join('')}</body>`, document).replaceAll(/\s+/g, '');
const item = (list: string, marker: string, text: string) =>
  `<p class="MsoListParagraph" style="mso-list:${list}"><span style="mso-list:Ignore">${marker}</span>${text}</p>`;

const listItem = (list: string, marker: string, body: string) =>
  `<p dir="rtl" lang="ar" style="color:red;mso-list:${list}"><span style="mso-list:Ignore">${marker}</span>${body}</p>`;

describe('HTML interchange', () => {
  it('DOCE-FORMAT-6.1 writes a document as HTML and reads it back, inertly', () => {
    const doc = readHtml(
      '<h1>Scope</h1><p>Text <strong>bold</strong><img src="x" onerror="window.hit=1"></p>',
      documentSchema,
      document,
    );
    const html = writeHtml(doc, document);
    expect(html).toContain('<h1');
    expect(html).toContain('<strong>bold</strong>');
    expect('hit' in window).toBe(false);
    // The markup is parsed into a document of its own, with no window to run it in.
    const parse = vi.spyOn(window.DOMParser.prototype, 'parseFromString');
    readHtml('<p>Again</p>', documentSchema, document);
    const result = parse.mock.results[0];
    const parsed = result?.type === 'return' ? result.value : undefined;
    parse.mockRestore();
    expect(parsed).toBeDefined();
    expect(parsed).not.toBe(document);
    expect(parsed?.defaultView).toBeNull();
    expect(
      writeDocumentFile(readHtml(html, documentSchema, document)).sections[0]?.content[0]?.type,
    ).toBe('heading');
  });

  it('DOCE-FORMAT-6.2 cleans word processor HTML, its list paragraphs becoming lists', () => {
    expect(isWordHtml(WORD)).toBe(true);
    expect(isWordHtml("<p class = 'MsoNormal'>Text</p>")).toBe(true);
    expect(isWordHtml('<p>Plain</p>')).toBe(false);
    const clean = cleanWordHtml(WORD, document);
    expect(clean).not.toMatch(/Mso|mso-|o:p|<style/);
    expect(clean).toContain('style="color:red"');
    expect(clean.replaceAll(/\s+/g, '')).toContain(
      '<ul><li><p>One</p><ul><li><p>Nested</p></li></ul></li><li><p>Two</p></li></ul>',
    );
  });

  it('DOCE-FORMAT-6.2 keeps ordinary review markup beside text about Office markup', () => {
    const html =
      '<p>Compare mso-list: Ignore with <del data-id="00000001" data-au="ada">the previous wording</del>.</p>';
    expect(isWordHtml(html)).toBe(false);
    expect(isWordHtml('<p title="Example: class=MsoNormal">Text</p>')).toBe(false);
    const content = readHtmlContent(html, documentSchema, document);
    expect(content[0]?.content?.[1]).toEqual({
      type: 'text',
      text: 'the previous wording',
      marks: [{ type: 'deletion', attrs: { id: '00000001', author: 'ada' } }],
    });
    const written = writeHtmlContent(content, documentSchema, document);
    expect(readHtmlContent(written, documentSchema, document)).toEqual(content);
  });

  it('DOCE-FORMAT-6.2 starts a list of its own for another list or another kind of list', () => {
    // A bulleted list, then a numbered one, then another numbered one that starts again.
    expect(
      lists(
        item('l0 level1 lfo1', '·', 'A'),
        item('l0 level1 lfo1', '·', 'B'),
        item('l1 level1 lfo2', '1.', 'One'),
        item('l1 level1 lfo2', '2.', 'Two'),
        item('l1 level1 lfo3', '1.', 'First'),
      ),
    ).toContain(
      '<ul><li><p>A</p></li><li><p>B</p></li></ul>' +
        '<ol><li><p>One</p></li><li><p>Two</p></li></ol>' +
        '<ol><li><p>First</p></li></ol>',
    );
    // Under one item too, and the list above goes on after them.
    expect(
      lists(
        item('l0 level1 lfo1', '·', 'A'),
        item('l0 level2 lfo1', 'o', 'Nested'),
        item('l2 level2 lfo4', '1.', 'Numbered'),
        item('l0 level1 lfo1', '·', 'B'),
      ),
    ).toContain(
      '<ul><li><p>A</p><ul><li><p>Nested</p></li></ul><ol><li><p>Numbered</p></li></ol></li>' +
        '<li><p>B</p></li></ul>',
    );
  });

  it('DOCE-FORMAT-6.2 preserves paragraph attributes, links and the visible start of Word list fragments', () => {
    const word = [
      listItem('l1 level1 lfo1', '6.', '<a href="#first"><em>First</em></a>'),
      listItem('l1 level2 lfo1', '3)', 'Nested'),
      listItem('l1 level1 lfo1', '7.', 'Next'),
      listItem('l1 level1 lfo2', '1.', 'Restart'),
    ].join('');
    const actual = document.createElement('div');
    actual.innerHTML = cleanWordHtml(word, document);
    expect([...actual.querySelectorAll('ol')].map((list) => list.start)).toEqual([6, 3, 1]);
    expect(actual.querySelector('p')).toHaveAttribute('lang', 'ar');
    expect(actual.querySelector('p')).toHaveAttribute('dir', 'rtl');
    expect(actual.querySelector('p')?.style.color).toBe('red');
    expect(actual.querySelector('p a em')?.textContent).toBe('First');
    const [list, next] = readHtmlContent(word, documentSchema, document);
    expect(list?.attrs?.start).toBe(6);
    expect(list?.content?.[0]?.content?.[1]?.attrs?.start).toBe(3);
    expect(next?.content).toHaveLength(1);
  });

  it('DOCE-FORMAT-6.3 reads HTML as stored content for a region or a section', () => {
    const content = readHtmlContent(
      'Page <span data-template-variable="page.current"></span> of {{page.total}}<h2>Scope</h2><script>alert(1)</script>',
      documentSchema,
      document,
    );
    expect(content).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Page ' },
          { type: 'variable', attrs: { key: 'page.current' } },
          { type: 'text', text: ' of {{page.total}}' },
        ],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Scope' }] },
    ]);
    expect(readHtmlContent('', documentSchema, document)).toEqual([]);
  });

  it('DOCE-FORMAT-6.3 writes stored content as HTML that reads back the same', () => {
    const content = readHtmlContent(
      '<p>Page <span data-template-variable="page.current"></span> <em>draft</em></p><h2>Scope</h2>',
      documentSchema,
      document,
    );
    const html = writeHtmlContent(content, documentSchema, document);
    expect(html).toContain('<em>draft</em>');
    expect(html).toContain('data-template-variable="page.current"');
    expect(readHtmlContent(html, documentSchema, document)).toEqual(content);
    expect(writeHtmlContent([], documentSchema, document)).toBe('');
  });

  it('DOCE-FORMAT-6.3 keeps a section footnote’s text and marks with its citation', () => {
    const content: StoredContent = [
      {
        type: 'blockquote',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'See note' },
              {
                type: 'footnote',
                attrs: { id: '00000001' },
                content: [
                  { type: 'text', text: 'First' },
                  { type: 'lineBreak' },
                  {
                    type: 'text',
                    text: 'Details',
                    marks: [{ type: 'link', attrs: { href: '#00000002' } }, { type: 'bold' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: 'heading',
        attrs: { id: '00000002', level: 2 },
        content: [{ type: 'text', text: 'Details' }],
      },
    ];
    const html = writeHtmlContent(content, documentSchema, document);
    expect(html).toContain('data-pm-page-footnotes="true"');
    expect(readHtmlContent(html, documentSchema, document)).toEqual(content);
  });

  it('DOCE-FORMAT-6.3 reads a citation with no entry and ignores uncited footnote entries', () => {
    const html = [
      '<p><sup data-footnote-id="00000001"></sup></p>',
      '<div class="pm-page-footnotes" data-pm-page-footnotes="true">',
      '<p class="pm-footnote-entry" data-footnote-id="00000002">Uncited text</p></div>',
    ].join('');
    expect(readHtmlContent(html, documentSchema, document)).toEqual([
      {
        type: 'paragraph',
        content: [{ type: 'footnote', attrs: { id: '00000001' } }],
      },
    ]);
  });

  it("DOCE-FORMAT-6.3 keeps only what the schema knows of a writer's markup", () => {
    const content = readHtmlContent(
      '<p onclick="window.hit=1" style="color:red">Kept<iframe src="x"></iframe></p><script>window.hit=1</script><object data="x"></object>',
      documentSchema,
      document,
    );
    expect(content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'Kept' }] }]);
    expect(writeHtmlContent(content, documentSchema, document)).not.toMatch(
      /onclick|script|iframe|object/,
    );
  });
});
