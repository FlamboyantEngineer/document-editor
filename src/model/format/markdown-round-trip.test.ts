// @vitest-environment node
import { describe, expect, it } from 'vitest';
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
// The host knows the size of every image the tests write.
const readBack = (content: StoredNode[], options?: MarkdownOptions) =>
  readMarkdown(written(content, options), { imageSize: () => ({ width: 320, height: 240 }) }).file
    .sections[0]?.content ?? [];
const code = (value: string): StoredNode => ({ type: 'codeBlock', content: [text(value)] });
const math = (source: string): StoredNode => ({ type: 'math', attrs: { source } });

const header = (...content: StoredNode[]) => ({
  type: 'tableHeader',
  content: [paragraph(...content)],
});

const list = (start: number) => ({
  type: 'orderedList',
  attrs: { start },
  content: [{ type: 'listItem', content: [paragraph(text('Item'))] }],
});

describe('writing then reading Markdown', () => {
  it('DOCE-FORMAT-4.4 keeps body text between two rules at the beginning of the document', () => {
    const rule = { type: 'rule' };
    const content = [rule, paragraph(text('Read this')), rule, paragraph(text('After'))];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 keeps headings made entirely of number signs', () => {
    const content = [{ type: 'heading', attrs: { level: 2 }, content: [text('###')] }];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 keeps adjacent ordered lists and their individual restarts', () => {
    const content = [list(2), list(10), list(3)];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.2 keeps an exclamation mark next to a link from turning it into an image', () => {
    const link = { type: 'link', attrs: { href: '#more' } };
    const content = [paragraph(text('Careful!'), { type: 'text', text: 'Details', marks: [link] })];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 keeps pipes and entity-shaped text in a table link and its title', () => {
    const link = { type: 'link', attrs: { href: '#a|b&amp;', title: 'A|B &amp;' } };
    const table = {
      type: 'table',
      content: [
        { type: 'caption' },
        {
          type: 'tableRow',
          content: [header({ type: 'text', text: 'Details', marks: [link] }), header(text('Tail'))],
        },
      ],
    };
    expect(readBack([table])).toEqual([table]);
  });

  it('DOCE-IMPORT-4.1 reads escaped punctuation and formatted text as an image description', () => {
    const alt = 'Steps [A] &amp; *B*';
    const content = [
      paragraph(text('Icon '), {
        type: 'image',
        attrs: { src: 'icon.png', alt, width: 320, height: 240 },
      }),
    ];
    expect(readBack(content)).toEqual(content);
    const read = readMarkdown('![A **bold** &amp; `code`](icon.png)', {
      imageSize: () => ({ width: 2, height: 3 }),
    });
    expect(read.file.sections[0]?.content[0]?.attrs?.alt).toBe('A bold & code');
  });

  it('DOCE-FORMAT-4.2 reads back text holding dollar signs and double braces as text', () => {
    const content = [
      paragraph(text('Tickets cost $5-$10 each, $x$ is text.')),
      paragraph(text('Write {{not.a.variable}} or {{{three}}}.')),
      paragraph(text('A '), { type: 'variable', attrs: { key: 'page.current' } }, text(' here.')),
    ];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.1 DOCE-IMPORT-4.3 reads back a rich caption under a figure and over a table', () => {
    const caption: StoredNode = {
      type: 'caption',
      content: [
        text('Flow '),
        text('by year', 'bold'),
        { type: 'footnote', content: [text('Measured.')] },
      ],
    };
    const body = [
      { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text('Cell'))] }] },
    ];
    const content: StoredNode[] = [
      {
        type: 'figure',
        attrs: { src: 'https://example.com/a.png', alt: 'Chart', width: 40, height: 30 },
        content: [caption],
      },
      { type: 'table', content: [caption, ...body] },
    ];
    const back = readBack(content);
    expect(back.map((node) => node.content?.[0])).toEqual([caption, caption]);
    expect(written(back)).toBe(written(content));
  });

  it('DOCE-FORMAT-4.4 preserves the exact spaces in inline code, including all-space spans', () => {
    for (const value of [' ', '  ', '   ', ' a ', ' a', 'a ']) {
      const content = [paragraph(text('before '), text(value, 'code'), text(' after'))];
      expect(readBack(content)).toEqual(content);
    }
  });

  it('DOCE-FORMAT-4.4 reads back a quote of several blocks as one quote', () => {
    const content = [
      {
        type: 'blockquote',
        content: [paragraph(text('first')), paragraph(text('second')), code('a\n\nb')],
      },
    ];
    expect(written(content)).toBe('> first\n>\n> second\n>\n> ```\n> a\n>\n> b\n> ```\n');
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-IMPORT-4.4 reads back a list item whose code holds blank lines', () => {
    const content = [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [paragraph(text('one')), code('a\n\n\nb')] },
          { type: 'listItem', content: [paragraph(text('two'))] },
        ],
      },
    ];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-IMPORT-4.4 reads back footnote and link definition syntax inside nested fences', () => {
    const definitionCode = code('[link]: https://example.test\n[^note]: example text');
    const content: StoredNode[] = [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [paragraph(text('example')), definitionCode] },
          {
            type: 'listItem',
            content: [{ type: 'paragraph' }, { type: 'blockquote', content: [definitionCode] }],
          },
        ],
      },
      paragraph(text('See [link] and [^note].')),
    ];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 reads a multiline footnote back with every line inside the note', () => {
    const content = [
      paragraph(text('Notes'), {
        type: 'footnote',
        content: [
          text('First line'),
          { type: 'lineBreak' },
          text('Second line', 'bold'),
          { type: 'lineBreak' },
          { type: 'lineBreak' },
          text('Last line'),
        ],
      }),
      paragraph(text('Body')),
    ];
    expect(readBack(content)).toEqual(content);
    expect(written(content)).toContain('[^1]: First line\\\n    **Second line**');
  });

  it('DOCE-FORMAT-4.4 DOCE-IMPORT-4.2 keeps terminal and standalone line breaks in paragraphs and notes', () => {
    const lineBreak = { type: 'lineBreak' };
    const content = [
      paragraph(text('Ends with breaks'), lineBreak, lineBreak),
      {
        type: 'blockquote',
        content: [paragraph(lineBreak)],
      },
      paragraph(
        text('Two notes'),
        { type: 'footnote', content: [text('Ends with a break'), lineBreak] },
        text(' and '),
        { type: 'footnote', content: [lineBreak] },
      ),
    ];
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-IMPORT-4.3 keeps a caption with a line break and formatted text attached to its code', () => {
    const code: StoredNode = {
      type: 'codeBlock',
      content: [
        {
          type: 'caption',
          content: [text('First', 'bold'), { type: 'lineBreak' }, text('Second')],
        },
        text('source'),
      ],
    };
    expect(readBack([code])).toEqual([code]);
  });

  it('DOCE-FORMAT-4.2 preserves formatting across text split by a comment anchor', () => {
    const anchor = { type: 'comment', attrs: { thread: 'thread-01' } };
    const content = [
      paragraph(
        text('Bold ', 'bold'),
        { type: 'text', text: 'across a', marks: [{ type: 'bold' }, anchor] },
        text(' comment.', 'bold'),
      ),
    ];
    expect(written(content)).toBe('**Bold across a comment.**\n');
    expect(readBack(content)).toEqual([paragraph(text('Bold across a comment.', 'bold'))]);
  });

  it('DOCE-FORMAT-4.5 keeps literal angle brackets, entities and braces in variable values', () => {
    const literal = '<tag> &amp; &lt;';
    const options = {
      values: { variable: (key: string) => (key === 'literal' ? literal : '{{token}}') },
    };
    const content: StoredNode[] = [
      paragraph(text('<source> '), { type: 'variable', attrs: { key: 'literal' } }, text(' &')),
      paragraph({ type: 'variable', attrs: { key: 'token' } }),
    ];
    expect(readBack(content, options)).toEqual([
      paragraph(text('<source> <tag> &amp; &lt; &')),
      paragraph(text('{{token}}')),
    ]);
  });

  it('DOCE-FORMAT-4.5 reads a template block back as the blocks it holds, literal text and all', () => {
    const content: StoredNode[] = [
      {
        type: 'templateBlock',
        attrs: { source: '<p>{{ name }}</p><p>{{split}} &amp; more</p>' },
        content: [paragraph(text('<b>Plan</b> & {{token}}')), paragraph(text('Second'))],
      },
    ];
    expect(readBack(content)).toEqual([
      paragraph(text('<b>Plan</b> & {{token}}')),
      paragraph(text('Second')),
    ]);
  });

  it('DOCE-FORMAT-4.4 reads back a heading with a line break as one heading', () => {
    const content = [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [text('a'), { type: 'lineBreak' }, text('b')],
      },
    ];
    expect(written(content)).toBe('## a<br>b\n');
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 reads back a paragraph starting with spaces as a paragraph, not code', () => {
    expect(readBack([paragraph(text('    indented text'))])).toEqual([
      paragraph(text('indented text')),
    ]);
  });

  it('DOCE-FORMAT-4.4 reads back inline math holding a dollar sign', () => {
    expect(written([paragraph(math('a$b'))])).toBe('$a\\$b$\n');
    expect(readBack([paragraph(math('a$b'))])).toEqual([paragraph(math(String.raw`a\$b`))]);
    const escaped = [paragraph(text('x '), math(String.raw`\$5 + y`), text(' z'))];
    expect(readBack(escaped)).toEqual(escaped);
  });

  it('DOCE-FORMAT-4.4 keeps inline math followed immediately by text starting with a digit', () => {
    const content = [paragraph(text('Term '), math('x^2'), text('2 days later'))];
    expect(readBack(content)).toEqual(content);
    expect(written(content)).toBe('Term $x^2$&#50; days later\n');
  });

  it.each([' x ', '\tx', 'x\\', ' '])(
    'DOCE-FORMAT-4.4 keeps inline math source %j both alone and beside prose',
    (source) => {
      const content = [
        paragraph(math(source)),
        paragraph(text('Before '), math(source), text(' after')),
      ];
      expect(readBack(content)).toEqual(content);
      expect(written(content)).toContain('<span data-inline-type="latex" data-inline-content=');
    },
  );

  it('DOCE-FORMAT-4.4 keeps dollar delimiters for math ending with an escaped backslash', () => {
    const content = [paragraph(math(String.raw`x\\`))];
    expect(written(content)).toBe('$x\\\\$\n');
    expect(readBack(content)).toEqual(content);
  });

  it('DOCE-FORMAT-4.4 keeps exact inline math source in a table inside a quote', () => {
    const source = ' 😀 &amp; &#124; <x> "y" \'z\' |β|\t\r\n' + 'x\\';
    const content: StoredNode[] = [
      {
        type: 'blockquote',
        content: [
          {
            type: 'table',
            content: [
              { type: 'caption' },
              {
                type: 'tableRow',
                content: [{ type: 'tableHeader', content: [paragraph(text('Formula'))] }],
              },
              {
                type: 'tableRow',
                content: [{ type: 'tableCell', content: [paragraph(math(source))] }],
              },
            ],
          },
        ],
      },
    ];
    expect(readBack(content)).toEqual(content);
    const html = written(content);
    expect(html).toContain('&#124;β&#124;');
    expect(html).not.toContain('<x>');
  });

  it.each([
    ['tool`dialect', '~~~~~~tool`dialect'],
    ['~tool`dialect', '~~~~~~ ~tool`dialect'],
  ])('DOCE-FORMAT-4.4 fences code in the %s language with tildes', (language, opening) => {
    const source = 'One\n~~~~~\nTwo\n```\nThree';
    const code: StoredNode = {
      type: 'codeBlock',
      attrs: { language },
      content: [text(source)],
    };
    expect(readBack([code])).toEqual([code]);
    expect(written([code])).toBe(`${opening}\n${source}\n~~~~~~\n`);
  });
});
