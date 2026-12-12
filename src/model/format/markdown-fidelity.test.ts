// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Fields } from '../../utils/value-guards.js';
import { storedCaption } from '../schema/caption-content.js';
import type { StoredNode } from './document-format.js';
import { type MarkdownOptions, writeMarkdown } from './markdown.js';
import { readMarkdown } from './markdown-read.js';

const text = (value: string, ...marks: string[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((type) => ({ type }));
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const written = (content: StoredNode[], options?: MarkdownOptions) =>
  writeMarkdown({ formatVersion: 1, sections: [{ name: null, content }] }, options);
const cell = (value: string, attrs?: Fields): StoredNode => {
  const node: StoredNode = { type: 'tableCell' };
  if (attrs) node.attrs = attrs;
  node.content = [paragraph(text(value))];
  return node;
};
const row = (...cells: StoredNode[]): StoredNode => ({ type: 'tableRow', content: cells });

const link = (href: string) => ({ type: 'link', attrs: { href } });

const asset = ({ id, revision }: { id: string; revision?: string }) =>
  id === 'missing' ? null : `https://assets.example.com/${id}/${revision ?? 'latest'}.png`;

const linked = (href: string, title?: string): StoredNode => ({
  type: 'text',
  text: 'site',
  marks: [{ type: 'link', attrs: title ? { href, title } : { href } }],
});

const field = (key: string) => ({ type: 'variable', attrs: { key } });

describe('writeMarkdown fidelity', () => {
  it('DOCE-FORMAT-4.5 DOCE-FORMAT-5.3 resolves cached variables only on request, after the host', () => {
    const file = {
      formatVersion: 1 as const,
      sections: [
        {
          content: [
            paragraph(
              text('Name: '),
              field('person'),
              text(' '),
              field('status'),
              text(' '),
              field('page.total'),
            ),
          ],
        },
      ],
      values: { person: 'Ann *Lee*', 'page.total': '3' },
    };
    expect(writeMarkdown(file)).toBe('Name: {{person}} {{status}} {{page.total}}\n');
    expect(writeMarkdown(file, { variableMode: 'tokens' })).toBe(writeMarkdown(file));
    expect(writeMarkdown(file, { variableMode: 'resolved' })).toBe(
      'Name: Ann \\*Lee\\* {{status}} {{page.total}}\n',
    );
    const values = { variable: (key: string) => (key === 'person' ? 'Ada' : null) };
    expect(writeMarkdown(file, { variableMode: 'resolved', values })).toBe(
      'Name: Ada {{status}} {{page.total}}\n',
    );
    const multiline = { ...file, values: { person: 'Ann\r\n# Heading | <tag>' } };
    expect(writeMarkdown(multiline, { variableMode: 'resolved' })).toBe(
      'Name: Ann<br># Heading \\| \\<tag\\> {{status}} {{page.total}}\n',
    );
  });

  it.each([
    [
      'opposite formats',
      [text('First', 'bold'), text('Both', 'italic', 'bold'), text('Last', 'italic')],
    ],
    [
      'opposite formats reversed',
      [text('First', 'italic'), text('Both', 'italic', 'bold'), text('Last', 'bold')],
    ],
    ['punctuation at the boundary', [text('Emphasis', 'bold'), text('! continues', 'italic')]],
    ['bold punctuation inside a word', [text('a'), text('!', 'bold'), text('b')]],
    ['italic punctuation after a word', [text('a'), text('—', 'italic')]],
    ['italic punctuation before a word', [text('—', 'italic'), text('b')]],
    ['an escaped asterisk before a word', [text('*', 'bold'), text('b')]],
    ['struck punctuation inside a word', [text('a'), text('!', 'strike'), text('b')]],
    ['bold strikethrough inside a word', [text('a'), text('old', 'bold', 'strike'), text('b')]],
    [
      'touching strike and bold strike runs',
      [text('Old', 'strike'), text('older', 'bold', 'strike')],
    ],
    ['emphasized inline code within a word', [text('a'), text('x', 'italic', 'code'), text('b')]],
    [
      'four touching runs',
      [
        text('One', 'bold'),
        text('Two', 'italic', 'bold'),
        text('Three', 'italic'),
        text('Four', 'bold'),
      ],
    ],
    [
      'a space between runs',
      [
        text('One', 'bold'),
        text(' '),
        text('Two', 'italic', 'bold'),
        text(' '),
        text('Three', 'italic'),
      ],
    ],
  ] as const)('DOCE-FORMAT-4.2 keeps Markdown emphasis for %s', (_, runs) => {
    const source = written([paragraph(...runs)]);
    const { file, warnings } = readMarkdown(source);
    expect(warnings).toEqual([]);
    expect(file.sections[0]?.content).toEqual([paragraph(...runs)]);
    expect(writeMarkdown(file)).toBe(source);
  });

  it('DOCE-FORMAT-4.2 uses Markdown delimiters when spaces separate the emphasis', () => {
    expect(written([paragraph(text('First', 'bold'), text(' '), text('Second', 'italic'))])).toBe(
      '**First** *Second*\n',
    );
  });

  it('DOCE-FORMAT-4.2 uses Markdown delimiters when punctuation has valid flanking', () => {
    expect(written([paragraph(text('a '), text('!', 'bold'), text(' b'))])).toBe('a **!** b\n');
    expect(written([paragraph(text('a'), text('word', 'italic'), text('b'))])).toBe('a*word*b\n');
  });

  it('DOCE-FORMAT-4.4 fences code with a longer run of backticks than it holds', () => {
    const code = (value: string): StoredNode => ({
      type: 'codeBlock',
      attrs: { language: 'md' },
      content: [{ type: 'caption', content: [text('Fences')] }, text(value)],
    });
    expect(written([code('```\nnested\n```')])).toBe(
      '````md\n```\nnested\n```\n````\n\n*Fences*\n',
    );
    expect(written([code('````')])).toContain('`````md\n````\n`````');
    expect(written([paragraph(text('a``b', 'code'))])).toBe('```a``b```\n');
    expect(written([paragraph(text('`tick', 'code'))])).toBe('`` `tick ``\n');
  });

  it('DOCE-FORMAT-4.4 writes a code block with more backtick runs than a call can take', () => {
    const tick = String.fromCharCode(96);
    const body = (tick + ' ').repeat(150_000) + tick.repeat(2);
    const [open, writtenBody, close] = written([
      { type: 'codeBlock', content: [text(body)] },
    ]).split('\n');
    expect([open, close]).toEqual([tick.repeat(3), tick.repeat(3)]);
    expect(writtenBody === body).toBe(true);
  });

  it('DOCE-FORMAT-4.4 writes a link address and title so that nothing in them ends the link', () => {
    expect(written([paragraph(linked('https://example.com/a b_(c)'))])).toBe(
      '[site](https://example.com/a%20b_\\(c\\))\n',
    );
    expect(written([paragraph(linked('https://example.com', 'Say "hi"'))])).toBe(
      '[site](https://example.com "Say \\"hi\\"")\n',
    );
    // A code span in a link keeps its link.
    const code: StoredNode = {
      type: 'text',
      text: 'run()',
      marks: [{ type: 'code' }, { type: 'link', attrs: { href: '#run' } }],
    };
    expect(written([paragraph(code)])).toBe('[`run()`](#run)\n');
  });

  it('DOCE-FORMAT-4.4 keeps an angle bracket at the start of a link or image destination', () => {
    const image: StoredNode = {
      type: 'image',
      attrs: { src: '<literal.png>', alt: 'Map', width: 4, height: 3 },
    };
    const source = written([paragraph(linked('<reference>'), text(' '), image)]);
    const { file, warnings } = readMarkdown(source, { imageSize: () => ({ width: 4, height: 3 }) });
    expect(warnings).toEqual([]);
    expect(file.sections[0]?.content).toEqual([
      paragraph(linked('%3Creference%3E'), text(' '), {
        ...image,
        attrs: { ...image.attrs, src: '%3Cliteral.png%3E' },
      }),
    ]);
  });

  it('DOCE-FORMAT-4.4 escapes an entity and a closing run of number signs in a heading', () => {
    expect(written([paragraph(text('Fish &amp; chips & peas'))])).toBe(
      'Fish \\&amp; chips & peas\n',
    );
    const heading: StoredNode = { type: 'heading', attrs: { level: 2 }, content: [text('In C #')] };
    expect(written([heading])).toBe('## In C \\#\n');
  });

  it('DOCE-FORMAT-4.4 writes a stored span past the limit as the most a cell spans', () => {
    // A writer takes a stored file as it is, without the reader's checks (`readDocumentFile`).
    const table: StoredNode = {
      type: 'table',
      content: [row(cell('Wide', { colspan: 1e9 })), row(cell('A'), cell('B', { rowspan: 1e308 }))],
    };
    const lines = written([table]).trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]?.split(' | ')).toHaveLength(1000);
    expect(lines[0]?.startsWith('| Wide |  |')).toBe(true);
    expect(lines[2]?.startsWith('| A | B |')).toBe(true);
  });

  it('DOCE-FORMAT-4.4 writes a merged cell in its first place and leaves the places it covers empty', () => {
    const table: StoredNode = {
      type: 'table',
      content: [
        row(cell('Span', { colspan: 2 }), cell('C')),
        row(cell('Tall', { rowspan: 2 }), cell('B2'), cell('C2')),
        row(cell('B3'), cell('C3')),
        row(cell('A4'), cell('B4'), cell('Last', { rowspan: 2 })),
        row(cell('A5'), cell('B5')),
      ],
    };
    expect(written([table])).toBe(
      [
        '| Span |  | C |',
        '| --- | --- | --- |',
        '| Tall | B2 | C2 |',
        '|  | B3 | C3 |',
        '| A4 | B4 | Last |',
        '| A5 | B5 |  |',
        '',
      ].join('\n'),
    );
  });

  it('DOCE-FORMAT-4.4 writes a tall table without passing one argument per row', () => {
    const count = 150_000;
    const empty = row({ type: 'tableCell', content: [{ type: 'paragraph' }] });
    const table: StoredNode = {
      type: 'table',
      content: Array.from({ length: count }, () => empty),
    };
    const result = written([table]);
    expect(result.startsWith('|  |\n| --- |\n')).toBe(true);
    expect(result.split('\n')).toHaveLength(count + 2);
  });

  it('DOCE-FORMAT-4.4 writes a cell of several paragraphs or a line break on its one line', () => {
    const table: StoredNode = {
      type: 'table',
      content: [
        row(cell('Head')),
        row({
          type: 'tableCell',
          content: [
            paragraph(text('One'), { type: 'lineBreak' }, text('two')),
            paragraph(text('Three')),
          ],
        }),
      ],
    };
    expect(written([table])).toBe('| Head |\n| --- |\n| One<br>two<br>Three |\n');
  });

  it('DOCE-FORMAT-4.4 writes images and figures stored by asset at the address the host gives', () => {
    const content: StoredNode[] = [
      {
        type: 'figure',
        attrs: { assetId: 'a1', assetRevision: 'r2', alt: 'Map', width: 40, height: 30 },
        content: [storedCaption('Site')],
      },
      paragraph(text('Icon '), { type: 'image', attrs: { assetId: 'a2', alt: 'Icon' } }),
      paragraph({ type: 'image', attrs: { src: 'local.png', alt: 'Local' } }),
      {
        type: 'figure',
        attrs: { assetId: 'missing', width: 40, height: 30 },
        content: [storedCaption('Lost')],
      },
    ];
    expect(written(content, { values: { asset } })).toBe(
      [
        '![Map](https://assets.example.com/a1/r2.png)',
        '',
        '*Site*',
        '',
        'Icon ![Icon](https://assets.example.com/a2/latest.png)',
        '',
        '![Local](local.png)',
        '',
        '*Lost*',
        '',
      ].join('\n'),
    );
    // Without a host's addresses, a figure stored by asset is written as its caption alone.
    expect(written(content.slice(0, 1))).toBe('*Site*\n');
  });

  it('DOCE-FORMAT-4.5 writes the values of variables the host gives, and the blocks a template block holds', () => {
    const values = { variable: (key: string) => ({ 'document.title': 'Garden *log*' })[key] };
    const content: StoredNode[] = [
      {
        type: 'templateBlock',
        attrs: { source: '<p>{{ document.title }}</p><p>By {{document.owner}} &amp; team</p>' },
        // What its markup rendered last, stored in it (DOCE-TEMPLATES-9.1).
        content: [paragraph(text('Garden *log*')), paragraph(text('By  & team'))],
      },
      paragraph(
        text('Title: '),
        { type: 'variable', attrs: { key: 'document.title' } },
        text(', owner: '),
        { type: 'variable', attrs: { key: 'document.owner' } },
      ),
      { type: 'templateBlock' },
    ];
    expect(written(content, { values })).toBe(
      [
        String.raw`Garden \*log\*`,
        '',
        'By  & team',
        '',
        String.raw`Title: Garden \*log\*, owner: {{document.owner}}`,
        '',
      ].join('\n'),
    );
  });

  it('DOCE-FORMAT-4.5 restores the original link address when a suggested link edit is rejected', () => {
    const changed = (before: readonly ReturnType<typeof link>[]) =>
      paragraph({
        type: 'text',
        text: 'text',
        marks: [link('#new'), { type: 'formatChange', attrs: { before } }],
      });
    expect(written([changed([link('#old')])], { suggestions: 'rejected' })).toBe('[text](#old)\n');
    expect(written([changed([])], { suggestions: 'rejected' })).toBe('text\n');
  });

  it('DOCE-FORMAT-4.5 writes a format change as it was before when the suggestions are rejected', () => {
    const changed: StoredNode = {
      type: 'text',
      text: 'loud',
      marks: [{ type: 'bold' }, { type: 'formatChange', attrs: { before: [{ type: 'italic' }] } }],
    };
    expect(written([paragraph(changed)])).toBe('**loud**\n');
    expect(written([paragraph(changed)], { suggestions: 'rejected' })).toBe('*loud*\n');
  });
});
