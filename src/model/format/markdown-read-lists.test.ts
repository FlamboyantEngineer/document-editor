// @vitest-environment node
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../../test/seeded-random.js';
import { readRegressionDocument } from '../../../test/stored-fixtures.js';
import { createDocumentSchema } from '../schema/document-schema.js';
import type { StoredNode } from './document-format.js';
import { readDocumentFile } from './document-format-convert.js';
import { writeMarkdown } from './markdown.js';
import { readMarkdown } from './markdown-read.js';

const schema = createDocumentSchema();
const documents = join(import.meta.dirname, '../../../test/fixtures/documents');
const blocksOf = (markdown: string) => readMarkdown(markdown).file.sections[0]?.content ?? [];
const problemsOf = (markdown: string) =>
  readDocumentFile(readMarkdown(markdown).file, schema, { unknown: 'keep' }).problems;

// The kinds of the blocks of the first item of the first list.
const firstItemKinds = (markdown: string): string[] => {
  const list = blocksOf(markdown).find(({ type }) => type.endsWith('List'));
  const item: StoredNode | undefined = list?.content?.[0];
  return (item?.content ?? []).map(({ type }) => type);
};

// Inserts, deletes, repeats and breaks characters of a text, as a person or a tool may damage it.
const PIECES = ['*', '_', '`', '[', ']', '(', ')', '|', '\n', '$', '^', '{{', '}}', '<', '>', '#'];
const MORE_PIECES = ['-', '\\', '~', ':', '![', '\t', '    '];
const ALL_PIECES = [...PIECES, ...MORE_PIECES];

function mutated(text: string, random: () => number): string {
  const chars = text.split('');
  const pick = (count: number) => Math.floor(random() * count);
  const edits = 1 + pick(8);
  for (let edit = 0; edit < edits; edit += 1) {
    const at = pick(chars.length);
    const kind = pick(4);
    if (kind === 0) chars.splice(at, 1 + pick(20));
    else if (kind === 1) chars.splice(at, 0, ALL_PIECES[pick(ALL_PIECES.length)] ?? '');
    else if (kind === 2) chars.splice(at, 0, ...chars.slice(at, at + 30));
    else chars.splice(at, 0, '\n\n');
  }
  return chars.join('');
}

describe('readMarkdown list items', () => {
  it('DOCE-IMPORT-4.1 keeps supported list starts and reports the number it cannot store', () => {
    const { file, warnings } = readMarkdown('0. Zero\n\n999999) Last\n\n1000000. Next<extra>');
    expect(readDocumentFile(file, schema).problems).toEqual([]);
    const lists = file.sections[0]?.content ?? [];
    expect(lists.map((list) => list.attrs?.start)).toEqual([0, 999_999, undefined]);
    expect(lists.map((list) => list.content?.[0]?.content?.[0]?.content?.[0]?.text)).toEqual([
      'Zero',
      'Last',
      'Next',
    ]);
    expect(warnings).toMatchObject([
      { code: 'content-left-out', detail: 'list start 1000000', count: 1 },
      { code: 'content-left-out', detail: '<extra>', count: 1 },
    ]);
  });

  it.each([
    ['a nested list', '- - nested first', 'bulletList'],
    ['a nested numbered list', '1. 1. one', 'orderedList'],
    ['indented code', '-     code first', 'codeBlock'],
    ['a quote', '- > quote first', 'blockquote'],
    ['a heading', '- # heading first', 'heading'],
    ['a table', '- | a |\n  |---|\n  | b |', 'table'],
    ['display math', '- $$\n  x\n  $$', 'mathBlock'],
    ['a figure', '- ![img](data:image/gif;base64,R0lGODlhAQABAAAAACw=)', 'figure'],
  ])('DOCE-IMPORT-4.1 starts an item led by %s with an empty paragraph', (_, markdown, kind) => {
    expect(firstItemKinds(markdown)).toEqual(['paragraph', kind]);
    expect(problemsOf(markdown)).toEqual([]);
  });

  it('DOCE-IMPORT-4.1 keeps an item that starts with a paragraph as it is', () => {
    expect(firstItemKinds('- text\n\n  > quote')).toEqual(['paragraph', 'blockquote']);
  });

  // 40 damaged copies of each regression document's Markdown; before the reader led every item
  // with a paragraph, 6 of them gave a document `readDocumentFile` refused part of.
  it('DOCE-IMPORT-4.1 gives a document that reads with no problem from damaged Markdown', () => {
    const random = seededRandom(5);
    const names = readdirSync(documents).filter((name) => name.endsWith('.json'));
    expect(names.length).toBeGreaterThan(40);
    const refused: string[] = [];
    for (const name of names) {
      const markdown = writeMarkdown(readRegressionDocument(name.slice(0, -'.json'.length)));
      for (let copy = 0; copy < 40; copy += 1) {
        const damaged = mutated(markdown, random);
        if (problemsOf(damaged).length) refused.push(`${name} copy ${copy}`);
      }
    }
    expect(refused).toEqual([]);
  }, 120_000);
});
