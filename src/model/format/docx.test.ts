import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { readZipParts } from '../../../test/docx-parts.js';
import type { DocumentFile, StoredNode } from './document-format.js';
import { readDocumentFile } from './document-format-convert.js';
import { writeDocumentFile } from './document-format-write.js';
import { writeDocx } from './docx.js';
import { writeMarkdown } from './markdown.js';
import { writeZip } from './zip.js';

const text = (value: string, ...marks: string[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((type) => ({ type }));
  return node;
};

const change = (type: string, id: string) => ({ type, attrs: { id, author: 'Ann' } });

describe('writeZip', () => {
  it('DOCE-FORMAT-5.1 deflates each file, in order, with a central directory', () => {
    const archive = writeZip([
      { path: 'a.txt', data: 'Alpha '.repeat(50) },
      { path: 'dir/b.txt', data: new TextEncoder().encode('Beta') },
    ]);
    expect([...readZipParts(archive)]).toEqual([
      ['a.txt', 'Alpha '.repeat(50)],
      ['dir/b.txt', 'Beta'],
    ]);
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04_03_4b_50);
    // Compression method 8, deflate, and less than the 300 bytes of text it holds.
    expect(view.getUint16(8, true)).toBe(8);
    expect(view.getUint32(18, true)).toBeLessThan(300);
    expect(view.getUint32(archive.length - 22, true)).toBe(0x06_05_4b_50);
  });

  it('DOCE-FORMAT-5.1 writes the same archive for the same files', () => {
    const entries = [{ path: 'word/document.xml', data: '<w:document/>' }];
    expect(writeZip(entries)).toEqual(writeZip(entries));
  });
});

// A document with inline and display math, as the editor stores it.
function storedMath(): DocumentFile {
  const stored: DocumentFile = {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          { type: 'paragraph', content: [text('So '), { type: 'math', attrs: { source: 'a^2' } }] },
          { type: 'mathBlock', attrs: { source: 'b_1' } },
        ],
      },
    ],
  };
  return writeDocumentFile(readDocumentFile(stored, documentSchema).doc);
}

const row = (cellType: string, ...content: StoredNode[]): StoredNode => ({
  type: 'tableRow',
  content: [{ type: cellType, content }],
});

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [text(value)],
});
const linked = (href: string): StoredNode => ({
  type: 'text',
  text: 'here',
  marks: [{ type: 'link', attrs: { href } }],
});

describe('writeDocx', () => {
  it.each(['accepted', 'rejected'] as const)(
    'DOCE-FORMAT-5.13 DOCE-FORMAT-5.5 numbers the %s headings and their cached contents together',
    (suggestions) => {
      const file: DocumentFile = {
        formatVersion: 1,
        sections: [
          {
            content: [
              { type: 'contents', attrs: { kind: 'toc', id: 'a0000001' } },
              {
                type: 'heading',
                attrs: {
                  level: 1,
                  id: 'a0000002',
                  suggestionKind: 'insertion',
                  suggestionId: 'a0000004',
                  author: 'Ann',
                },
                content: [{ ...text('Draft'), marks: [change('insertion', 'a0000004')] }],
              },
              {
                type: 'heading',
                attrs: { level: 1, id: 'a0000005' },
                content: [
                  text('Project '),
                  { ...text('April'), marks: [change('deletion', 'a0000006')] },
                  { ...text('May'), marks: [change('insertion', 'a0000007')] },
                ],
              },
              { type: 'paragraph', content: [linked('#a0000002')] },
            ],
          },
        ],
      };
      const body = readZipParts(writeDocx(file, { suggestions })).get('word/document.xml') ?? '';
      const accepted = suggestions === 'accepted';
      expect(body).toContain(accepted ? '2. Project May' : '1. Project April');
      expect(body).not.toContain(accepted ? 'April' : 'May');
      expect(body.includes('1. Draft')).toBe(accepted);
      expect(body.includes('w:anchor="_a0000002"')).toBe(accepted);
      expect(body.includes('w:name="_a0000002"')).toBe(accepted);
      expect(body).toContain('w:anchor="_a0000005"');
      expect(body).toContain('w:name="_a0000005"');
    },
  );

  it('DOCE-FORMAT-4.2 DOCE-FORMAT-5.3 restores the original block type, level and ID when rejecting formatting', () => {
    const before = { type: 'heading', attrs: { level: 3 }, id: 'a0000002', author: 'Ann' };
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          content: [
            { type: 'contents' },
            {
              type: 'paragraph',
              attrs: { id: 'a0000001', suggestionFormat: before },
              content: [text('Draft', 'italic')],
            },
            {
              type: 'heading',
              attrs: {
                level: 2,
                id: 'a0000003',
                suggestionFormat: { ...before, type: 'paragraph', attrs: {}, id: 'a0000004' },
              },
              content: [text('Plain')],
            },
          ],
        },
      ],
    };
    const options = { suggestions: 'rejected' } as const;
    const xml = readZipParts(writeDocx(file, options)).get('word/document.xml') ?? '';
    expect(xml).toContain('w:val="Heading3"');
    expect(xml).not.toContain('w:val="Heading2"');
    expect(xml).toContain('w:name="_a0000001"');
    expect(writeMarkdown(file, options)).toBe('### *Draft*\n\nPlain\n');
    expect(writeMarkdown(file)).toBe('*Draft*\n\n## Plain\n');
  });

  it('DOCE-FORMAT-5.14 writes the math a stored document holds as Word equations', () => {
    const document = readZipParts(writeDocx(storedMath())).get('word/document.xml') ?? '';
    expect(document).toContain(
      '<m:oMath><m:sSup><m:e><m:r><m:t xml:space="preserve">a</m:t></m:r></m:e><m:sup><m:r><m:t xml:space="preserve">2</m:t></m:r></m:sup></m:sSup></m:oMath>',
    );
    expect(document).toContain('<m:sSub><m:e><m:r><m:t xml:space="preserve">b</m:t></m:r></m:e>');
  });

  it('DOCE-FORMAT-5.4 scopes Word table header and quote styles to the paragraphs they own', () => {
    const inner: StoredNode = {
      type: 'table',
      attrs: { captionEnabled: false },
      content: [row('tableHeader', paragraph('Inner head')), row('tableCell', paragraph('Data'))],
    };
    const outer = {
      type: 'table',
      attrs: { captionEnabled: false },
      content: [
        row('tableHeader', paragraph('Outer head'), inner),
        row('tableCell', paragraph('Outer data')),
      ],
    };
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [{ content: [{ type: 'blockquote', content: [paragraph('Quote'), outer] }] }],
    };
    const document = readZipParts(writeDocx(file)).get('word/document.xml') ?? '';
    const xml = new DOMParser().parseFromString(document, 'application/xml');
    const styles = [...xml.getElementsByTagName('w:p')].map((p) => [
      p.textContent,
      p.getElementsByTagName('w:pStyle').item(0)?.getAttribute('w:val'),
    ]);
    expect(styles).toEqual([
      ['Quote', 'Quote'],
      ['Outer head', 'TableHeader'],
      ['Inner head', 'TableHeader'],
      ['Data', undefined],
      ['Outer data', undefined],
    ]);
  });

  it('DOCE-FORMAT-5.2 DOCE-EMBEDS-1.4 writes an inline embed as its text, in its text style', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              content: [
                text('Total '),
                {
                  type: 'embed_inline',
                  marks: [{ type: 'bold' }],
                  attrs: { kind: 'cell', source: 'book!B2', text: '42' },
                },
              ],
            },
          ],
        },
      ],
    };
    const document = readZipParts(writeDocx(file)).get('word/document.xml') ?? '';
    expect(document).toMatch(/<w:b\/>.*<w:t[^>]*>42<\/w:t>/);
  });

  it('DOCE-FORMAT-5.2 writes headings, formats, lists, tables, links and footnotes', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            { type: 'heading', attrs: { level: 1 }, content: [text('Power')] },
            {
              type: 'paragraph',
              content: [
                text('Supply '),
                text('must', 'bold'),
                { type: 'text', text: 'old', marks: [{ type: 'deletion' }] },
                {
                  type: 'text',
                  text: 'spec',
                  marks: [{ type: 'link', attrs: { href: 'https://example.com/spec' } }],
                },
                { type: 'footnote', attrs: { id: 'n1' }, content: [text('At the connector.')] },
              ],
            },
            {
              type: 'bulletList',
              content: [
                { type: 'listItem', content: [{ type: 'paragraph', content: [text('One')] }] },
              ],
            },
            {
              type: 'table',
              content: [
                {
                  type: 'tableRow',
                  content: [
                    {
                      type: 'tableHeader',
                      content: [{ type: 'paragraph', content: [text('Item')] }],
                    },
                  ],
                },
              ],
            },
            { type: 'pageBreak' },
          ],
        },
      ],
    };
    const files = readZipParts(
      writeDocx(file, {
        template: { formatVersion: 1, id: 't', page: { orientation: 'landscape' } },
      }),
    );
    expect([...files.keys()]).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/numbering.xml',
      'word/settings.xml',
      'word/footnotes.xml',
      'word/_rels/document.xml.rels',
      'word/_rels/footnotes.xml.rels',
    ]);
    const document = files.get('word/document.xml') ?? '';
    expect(document).toMatch(
      /<w:pStyle w:val="Heading1"\/><w:numPr>.*?<\/w:pPr><w:r><w:t xml:space="preserve">Power<\/w:t>/,
    );
    expect(document).toContain('<w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">must</w:t>');
    expect(document).not.toContain('old');
    expect(document).toContain('<w:hyperlink r:id="rIdLink1">');
    expect(document).toContain('<w:footnoteReference w:id="1"/>');
    expect(document).toContain('<w:pStyle w:val="ListParagraph"/><w:numPr>');
    expect(document).toContain('<w:pStyle w:val="TableHeader"/>');
    expect(document).toContain('<w:br w:type="page"/>');
    expect(document).toContain('w:orient="landscape"');
    expect(files.get('word/footnotes.xml')).toContain('At the connector.');
    expect(files.get('word/_rels/document.xml.rels')).toContain(
      'Target="https://example.com/spec"',
    );
  });

  it('DOCE-FORMAT-5.2 DOCE-FORMAT-5.7 writes a caption in its formats with its footnotes and comments, in its kind’s style', () => {
    const caption: StoredNode = {
      type: 'caption',
      content: [
        text('Flow '),
        {
          type: 'text',
          text: 'by year',
          marks: [{ type: 'bold' }, { type: 'comment', attrs: { thread: 't1' } }],
        },
        { type: 'footnote', attrs: { id: 'n1' }, content: [text('Measured.')] },
        { type: 'text', text: ' draft', marks: [{ type: 'insertion', attrs: { dataId: 's1' } }] },
      ],
    };
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'figure',
              attrs: { src: 'https://example.com/a.png', alt: 'Chart', width: 40, height: 30 },
              content: [caption],
            },
            {
              type: 'table',
              content: [
                caption,
                {
                  type: 'tableRow',
                  content: [
                    {
                      type: 'tableCell',
                      content: [{ type: 'paragraph', content: [text('Cell')] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const threads = [
      { id: 't1', state: 'open' as const, entries: [{ author: 'p1', text: 'Which year?' }] },
    ];
    const parts = readZipParts(writeDocx(file, { comments: { threads } }));
    const document = parts.get('word/document.xml') ?? '';
    const paragraphs = document.match(/<w:p>.*?<\/w:p>/g) ?? [];
    const figure = paragraphs.find((each) => each.includes('w:val="Caption"')) ?? '';
    const table = paragraphs.find((each) => each.includes('w:val="TableCaption"')) ?? '';
    for (const written of [figure, table]) {
      expect(written).toContain('<w:b/>');
      expect(written).toContain('<w:footnoteReference');
      expect(written).toContain(' draft');
    }
    // A thread's range is written once, around the first text it marks.
    expect(figure).toContain('<w:commentRangeStart');
    expect(table).toContain('w:val="TableCaptionLabel"');
    expect(parts.get('word/footnotes.xml')?.match(/Measured\./g)).toHaveLength(2);
    const styles = parts.get('word/styles.xml') ?? '';
    for (const id of ['TableCaption', 'CodeCaption', 'TableCaptionLabel', 'CodeCaptionLabel'])
      expect(styles).toContain(`w:styleId="${id}"`);
    expect(styles).toMatch(/w:styleId="TableCaption">.*?<w:basedOn w:val="Caption"\/>/);
    const rejected = readZipParts(writeDocx(file, { suggestions: 'rejected' })).get(
      'word/document.xml',
    );
    expect(rejected).not.toContain(' draft');
  });

  it('DOCE-FORMAT-5.6 writes ordinary variable keys as named content controls', () => {
    const keys = ['constructor', 'toString', 'page.current'];
    const files = readZipParts(
      writeDocx({
        formatVersion: 1,
        sections: [
          {
            content: [
              {
                type: 'paragraph',
                content: keys.map((key) => ({ type: 'variable', attrs: { key } })),
              },
            ],
          },
        ],
      }),
    );
    const xml = files.get('word/document.xml');
    expect(xml).toContain('w:val="variable:constructor"');
    expect(xml).toContain('w:val="variable:toString"');
    expect(xml).toContain('w:instr=" PAGE "');
  });

  it('DOCE-FORMAT-5.2 gives a link in a footnote a relationship of the footnotes part', () => {
    const note: StoredNode = {
      type: 'footnote',
      attrs: { id: 'n1' },
      content: [text('See '), linked('https://example.com/note')],
    };
    const files = readZipParts(
      writeDocx({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [linked('https://example.com/body'), note] }],
          },
        ],
      }),
    );
    // Each part names its links by its own relationships.
    expect(files.get('word/footnotes.xml')).toContain('<w:hyperlink r:id="rIdLink1">');
    const ofNotes = files.get('word/_rels/footnotes.xml.rels') ?? '';
    expect(ofNotes).toContain('Id="rIdLink1"');
    expect(ofNotes).toContain('Target="https://example.com/note"');
    const ofDocument = files.get('word/_rels/document.xml.rels') ?? '';
    expect(ofDocument).toContain('Target="https://example.com/body"');
    expect(ofDocument).not.toContain('https://example.com/note');
  });

  it('DOCE-FORMAT-5.2 leaves out the characters XML cannot hold', () => {
    const files = readZipParts(
      writeDocx({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              { type: 'paragraph', content: [text('A\u000bB\u0001C\tD\uffffE')] },
              { type: 'codeBlock', content: [text('x\u000c\ny')] },
            ],
          },
        ],
      }),
    );
    const document = files.get('word/document.xml') ?? '';
    expect(document).toContain(
      '<w:t xml:space="preserve">ABC</w:t><w:tab/><w:t xml:space="preserve">DE</w:t>',
    );
    expect(document).not.toMatch(/[^\P{Cc}\t\n\r]|\uffff/u);
  });

  it('DOCE-FORMAT-5.2 writes a link whose address could run script as its text', () => {
    const linked: StoredNode = {
      type: 'text',
      text: 'site',
      marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
    };
    const files = readZipParts(
      writeDocx({
        formatVersion: 1,
        sections: [{ name: null, content: [{ type: 'paragraph', content: [linked] }] }],
      }),
    );
    expect(files.get('word/document.xml')).toContain('<w:t xml:space="preserve">site</w:t>');
    expect(files.get('word/document.xml')).not.toContain('<w:hyperlink');
    expect(files.get('word/_rels/document.xml.rels')).not.toContain('javascript');
  });

  it('DOCE-FORMAT-5.3 leaves out suggested blocks and writes variables with their values', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'figure',
              attrs: { alt: 'Pond', suggestionKind: 'insertion', width: 40, height: 30 },
            },
            {
              type: 'paragraph',
              attrs: { suggestionKind: 'deletion' },
              content: [text('Gone paragraph', 'deletion')],
            },
            {
              type: 'paragraph',
              content: [text('Title: '), { type: 'variable', attrs: { key: 'document.title' } }],
            },
          ],
        },
      ],
    };
    const values = { variable: (key: string) => (key === 'document.title' ? 'Field notes' : null) };
    const accepted = readZipParts(writeDocx(file, { values })).get('word/document.xml') ?? '';
    expect(accepted).toContain('[Picture: Pond]');
    expect(accepted).not.toContain('Gone paragraph');
    expect(accepted).toContain('>Field notes</w:t>');
    const rejected =
      readZipParts(writeDocx(file, { suggestions: 'rejected' })).get('word/document.xml') ?? '';
    expect(rejected).not.toContain('[Picture: Pond]');
    expect(rejected).toContain('Gone paragraph');
    // With no value from the host and none stored, the variable shows nothing, as in the editor.
    expect(rejected).not.toContain('{{document.title}}');
    expect(rejected).toContain(
      '<w:tag w:val="variable:document.title"/><w:showingPlcHdr/></w:sdtPr><w:sdtContent><w:r><w:t xml:space="preserve"></w:t>',
    );
  });

  it('DOCE-FORMAT-5.5 leaves an unnumbered heading without a number, restarting paragraphs', () => {
    const files = readZipParts(
      writeDocx(
        {
          formatVersion: 1,
          sections: [
            {
              name: null,
              content: [
                { type: 'paragraph', content: [text('Before')] },
                { type: 'heading', attrs: { numbered: false }, content: [text('Preface')] },
                { type: 'paragraph', content: [text('After')] },
                { type: 'heading', content: [text('Start')] },
              ],
            },
          ],
        },
        {
          template: {
            formatVersion: 1,
            id: 't',
            styles: { paragraph: { numbering: { enabled: true, format: '1.' } } },
          },
        },
      ),
    );
    const document = files.get('word/document.xml') ?? '';
    expect(document).toContain(
      '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Preface',
    );
    expect(document).toMatch(/<w:pStyle w:val="Heading1"\/><w:numPr>.*?Start/);
    // The paragraphs after it still count again, on a number of their own.
    const numberOf = (word: string) =>
      new RegExp(
        `<w:numId w:val="(\\d+)"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${word}`,
      ).exec(document)?.[1];
    expect(numberOf('Before')).toBeDefined();
    expect(numberOf('After')).not.toBe(numberOf('Before'));
  });
});
