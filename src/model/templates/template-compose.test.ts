import { describe, expect, it } from 'vitest';
import { isNumber } from '../../utils/value-guards.js';
import type { DocumentFile, StoredNode, TemplateFile } from '../index.js';
import { getTemplatePageMetrics } from './template-properties.js';
import { composeDocumentFile, findAppendixSection } from './template-sections.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const title = (text: string): StoredNode => ({
  type: 'heading',
  attrs: { title: true },
  content: [{ type: 'text', text }],
});
const table = (...widths: number[]): StoredNode => ({
  type: 'table',
  content: [
    {
      type: 'tableRow',
      content: widths.map((width) => ({
        type: 'tableCell',
        attrs: { colwidth: [width] },
        content: [paragraph('x')],
      })),
    },
  ],
});

const counter = () => {
  let next = 0;
  return () => (next += 1).toString(16).padStart(8, '0');
};

const TEMPLATE = (cover: StoredNode[]): TemplateFile => ({
  formatVersion: 1,
  id: 'report',
  page: { size: 'A4', margins: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' } },
  sections: [
    { name: 'cover', required: true, editable: false, content: cover },
    { name: 'main', required: true },
    { name: 'annexes', label: 'Appendix' },
  ],
});

const texts = (nodes: readonly StoredNode[] | undefined) =>
  (nodes ?? []).map((node) => node.type + ':' + (node.content?.[0]?.text ?? ''));

// A stored cell's first column width, when it holds one.
function firstColumnWidth(cell: StoredNode): number | undefined {
  const widths = cell.attrs?.colwidth;
  const first: unknown = Array.isArray(widths) ? widths[0] : undefined;
  return isNumber(first) ? first : undefined;
}

const fields = (...keys: string[]) => ({
  type: 'paragraph',
  content: keys.map((key) => ({ type: 'variable', attrs: { key } })),
});

describe('composing imported documents', () => {
  it('DOCE-IMPORT-3.2 preserves only fixed values referenced both before and after composition', () => {
    const template = TEMPLATE([fields('new')]);
    const file: DocumentFile = {
      formatVersion: 1,
      values: { person: 'Ann', old: 'old value', new: 'unused value', 'page.total': '3' },
      sections: [
        { header: { content: [fields('old')] }, content: [fields('person', 'page.total')] },
      ],
    };
    const options = { template, newId: counter() };
    expect(composeDocumentFile(file, options).values).toEqual({ person: 'Ann' });
    expect(composeDocumentFile(file, { ...options, values: 'preserve' }).values).toEqual({
      person: 'Ann',
    });
    expect(composeDocumentFile(file, { ...options, values: 'reset' }).values).toBeUndefined();
    const sameHeader = { ...template, header: { content: [fields('old')] } };
    expect(composeDocumentFile(file, { ...options, template: sameHeader }).values).toEqual({
      old: 'old value',
      person: 'Ann',
    });
    expect(file.values?.old).toBe('old value');
  });

  it('DOCE-IMPORT-3.2 composes a wide run of unmatched blocks in order', () => {
    const content: StoredNode[] = Array.from({ length: 140_000 }, () => ({ type: 'paragraph' }));
    content[0] = paragraph('First');
    content[content.length - 1] = paragraph('Last');
    const body = composeDocumentFile(content, { template: TEMPLATE([]), newId: counter() })
      .sections[1]?.content;
    expect(body).toHaveLength(content.length);
    expect(body?.[0]?.content?.[0]?.text).toBe('First');
    expect(body?.at(-1)?.content?.[0]?.text).toBe('Last');
  });

  it('DOCE-IMPORT-3.2 preserves source order for every block routed to the same section', () => {
    const file = composeDocumentFile(
      {
        formatVersion: 1,
        sections: [
          { content: [paragraph('First')] },
          { name: 'main', content: [paragraph('Second')] },
          { name: 'annexes', content: [paragraph('Appendix')] },
          { name: 'cover', content: [paragraph('Third')] },
          { name: 'main', content: [paragraph('Fourth')] },
        ],
      },
      { template: TEMPLATE([paragraph('Fixed cover')]), newId: counter() },
    );
    expect(file.sections.map((section) => [section.name, texts(section.content)])).toEqual([
      ['cover', ['paragraph:Fixed cover']],
      ['main', ['paragraph:First', 'paragraph:Second', 'paragraph:Third', 'paragraph:Fourth']],
      ['annexes', ['paragraph:Appendix']],
    ]);
  });

  it('DOCE-IMPORT-3.5 leaves out the title and its title page when another section shows the title', () => {
    const content = [
      { type: 'paragraph' },
      title('Report'),
      { type: 'pageBreak' },
      { type: 'paragraph' },
      paragraph('Body'),
    ];
    const shown = composeDocumentFile(content, {
      template: TEMPLATE([title('Cover')]),
      newId: counter(),
    });
    expect(texts(shown.sections[1]?.content)).toEqual(['paragraph:Body']);
    const byVariable = composeDocumentFile(content, {
      template: TEMPLATE([
        { type: 'paragraph', content: [{ type: 'text', text: '{{doc.name}}' }] },
      ]),
      titleVariables: ['doc.name'],
      newId: counter(),
    });
    expect(texts(byVariable.sections[1]?.content)).toEqual(['paragraph:Body']);
    const notShown = composeDocumentFile(content, {
      template: TEMPLATE([paragraph('Cover')]),
      newId: counter(),
    });
    expect(texts(notShown.sections[1]?.content)).toEqual([
      'paragraph:',
      'heading:Report',
      'pageBreak:',
      'paragraph:',
      'paragraph:Body',
    ]);
    const later = composeDocumentFile(
      [paragraph('Intro'), title('Late title'), paragraph('Body')],
      {
        template: TEMPLATE([title('Cover')]),
        newId: counter(),
      },
    );
    expect(texts(later.sections[1]?.content)).toEqual(['paragraph:Intro', 'paragraph:Body']);
  });

  it('DOCE-IMPORT-3.3 fills the content width with each table in proportion, less an inset', () => {
    const template = TEMPLATE([]);
    const { width, margins } = getTemplatePageMetrics(template, null);
    const usable = width - margins.left - margins.right;
    const file = composeDocumentFile([table(100, 300), table(1000, 1000, 1001)], {
      template,
      tables: 'fill',
      tableInset: 4,
      newId: counter(),
    });
    const widths = (file.sections[1]?.content ?? []).map((node) =>
      (node.content?.[0]?.content ?? []).map(firstColumnWidth),
    );
    for (const columns of widths) {
      expect(columns.reduce((total: number, each) => total + (each ?? 0), 0)).toBe(
        Math.floor(usable) - 4,
      );
      expect(columns.every(Number.isInteger)).toBe(true);
    }
    expect(Math.abs((widths[0]?.[1] ?? 0) - 3 * (widths[0]?.[0] ?? 0))).toBeLessThanOrEqual(3);
    const fitted = composeDocumentFile([table(100, 300)], { template, newId: counter() });
    expect(fitted.sections[1]?.content[0]?.content?.[0]?.content?.[1]?.attrs?.colwidth).toEqual([
      300,
    ]);
  });

  it('DOCE-IMPORT-3.3 preserves widths when a web template has no fit target', () => {
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'article',
      page: { margins: { left: '24px', right: '24px' } },
    };
    const file = composeDocumentFile([table(200, 400)], {
      template,
      tables: 'fill',
      newId: counter(),
    });
    expect(
      file.sections[0]?.content[0]?.content?.[0]?.content?.map((cell) => cell.attrs?.colwidth),
    ).toEqual([[200], [400]]);
  });

  it('DOCE-IMPORT-3.6 finds the appendix section by name or label, unless it is the target', () => {
    const template = TEMPLATE([]);
    expect(findAppendixSection(template)).toBe('annexes');
    expect(findAppendixSection(template, 'annexes')).toBeNull();
    expect(
      findAppendixSection({ sections: [{ name: 'appendix' }, { name: 'main' }] }, 'main'),
    ).toBe('appendix');
    expect(findAppendixSection({ sections: [{ name: 'main' }] })).toBeNull();
    const file = composeDocumentFile(
      {
        formatVersion: 1,
        sections: [
          { content: [paragraph('Body')] },
          { name: 'annexes', content: [paragraph('Appendix A')] },
        ],
      },
      { template, newId: counter() },
    );
    expect(file.sections.map((section) => [section.name, texts(section.content)])).toEqual([
      ['cover', []],
      ['main', ['paragraph:Body']],
      ['annexes', ['paragraph:Appendix A']],
    ]);
  });

  it('DOCE-IMPORT-3.1 makes the list tokens of the sections it keeps lists of contents', () => {
    const file = composeDocumentFile([paragraph('Body')], {
      template: TEMPLATE([paragraph('{{list_of_tables}}')]),
      newId: counter(),
    });
    expect(file.sections[0]?.content[0]).toMatchObject({
      type: 'contents',
      attrs: { kind: 'tables' },
    });
  });

  it('DOCE-IMPORT-3.5 removes a named destination’s imported title when the cover shows a spaced title token', () => {
    const content: DocumentFile = {
      formatVersion: 1,
      sections: [{ name: 'main', content: [title('Imported'), paragraph('Body')] }],
    };
    const template = TEMPLATE([paragraph('Report {{  doc.name  }}')]);
    for (const input of [content, content.sections[0]?.content ?? []]) {
      const made = composeDocumentFile(input, {
        template,
        titleVariables: ['doc.name'],
        newId: counter(),
      });
      expect(texts(made.sections[1]?.content)).toEqual(['paragraph:Body']);
    }
    const named = composeDocumentFile(content, {
      template: TEMPLATE([title('Cover')]),
      newId: counter(),
    });
    expect(texts(named.sections[1]?.content)).toEqual(['paragraph:Body']);
  });

  it('DOCE-IMPORT-3.5 keeps the imported title when the only title token is a literal code example', () => {
    const made = composeDocumentFile([title('Imported'), paragraph('Body')], {
      template: TEMPLATE([
        { type: 'codeBlock', content: [{ type: 'text', text: 'print("{{doc.name}}")' }] },
      ]),
      titleVariables: ['doc.name'],
      newId: counter(),
    });
    expect(texts(made.sections[1]?.content)).toEqual(['heading:Imported', 'paragraph:Body']);
  });
});
