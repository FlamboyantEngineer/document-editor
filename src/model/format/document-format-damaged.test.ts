// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { damagedJson } from '../../../test/damaged-json.js';
import { seededRandom } from '../../../test/seeded-random.js';
import { isJsonValue, type JsonValue } from '../../utils/value-guards.js';
import { createDocumentSchema } from '../schema/document-schema.js';
import { isDocumentFile } from './document-file-shape.js';
import type { DocumentFile, DocumentReadPolicy } from './document-format.js';
import { isDocumentFormatError, readDocumentFile } from './document-format-convert.js';
import { writeDocumentFile } from './document-format-write.js';
import { writeDocx } from './docx.js';
import { writeMarkdown } from './markdown.js';

const schema = createDocumentSchema();
const documents = join(import.meta.dirname, '../../../test/fixtures/documents');
const names = readdirSync(documents).filter((name) => name.endsWith('.json'));
function parsed(name: string): JsonValue {
  const value: unknown = JSON.parse(readFileSync(join(documents, name), 'utf8'));
  if (!isJsonValue(value)) throw new Error(`${name} holds no JSON`);
  return value;
}

// What a read of a value gives: the stored document it writes back, or the error it throws.
function readAndWrite(value: DocumentFile | JsonValue, unknown: DocumentReadPolicy) {
  try {
    const read = readDocumentFile(value, schema, { unknown });
    return { written: writeDocumentFile(read.doc), problems: read.problems };
  } catch (error) {
    return { error };
  }
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const fileWith = (junk: JsonValue) => ({
  formatVersion: 1,
  sections: [
    {
      name: 'body',
      content: [
        paragraph('before'),
        junk,
        { type: 'paragraph', content: [{ type: 'text', text: 'in ' }, junk] },
      ],
    },
  ],
});

describe('readDocumentFile on damaged files', () => {
  it.each([
    ['content that is text', { type: 'bulletList', content: 'oops' }],
    ['attributes that are text', { type: 'math', attrs: 'x' }],
    ['a child without a type', { type: 'bulletList', content: [{ content: [] }] }],
    ['null', null],
    ['a number', 0],
    ['a list', []],
    ['a record without a type', {}],
    ['a type that is no text', { type: 5 }],
  ])('DOCE-FORMAT-1.5 opens a file holding %s and writes it back', (_, junk) => {
    const { written, problems, error } = readAndWrite(fileWith(junk), 'keep');
    expect(error).toBeUndefined();
    expect(problems?.length).toBeGreaterThan(0);
    expect(isDocumentFile(written)).toBe(true);
    expect(JSON.stringify(written)).toContain('before');
  });

  it('DOCE-FORMAT-1.5 keeps a well-shaped node it does not know whole', () => {
    const widget = { type: 'widget', attrs: { a: 1 } };
    const { written } = readAndWrite(fileWith(widget), 'keep');
    expect(written?.sections[0]?.content[1]).toEqual(widget);
  });

  it.each([
    ['sections that are no list', { formatVersion: 1, sections: {} }, 'sections'],
    ['no record', [], 'document'],
    ['null', null, 'document'],
  ])('DOCE-FORMAT-1.4 refuses %s with a DocumentFormatError', (_, value, path) => {
    const { error } = readAndWrite(value, 'keep');
    expect(isDocumentFormatError(error) && error.path).toBe(path);
  });

  it.each(['throw', 'drop', 'keep'] as const)(
    'DOCE-FORMAT-1.4 DOCE-FORMAT-1.5 refuses unrecognized file versions under %s',
    (policy) => {
      const sections = [{ content: [paragraph('Some text')] }];
      const files: JsonValue[] = [{ sections }, { formatVersion: 2, sections }];
      for (const file of files) {
        const { error } = readAndWrite(file, policy);
        expect(isDocumentFormatError(error) && error.path).toBe('formatVersion');
      }
    },
  );

  it.each([
    ['values that are no record', { values: 'x' }, 'values'],
    ['a template that is no pin', { template: { id: 'standard', revision: 4 } }, 'template'],
    ['a direction that is no direction', { direction: 'up' }, 'direction'],
    [
      'a section that is no record',
      { sections: [null, { content: [paragraph('a')] }] },
      'sections[0]',
    ],
    [
      'a header that is no region',
      { sections: [{ header: { content: 'x' }, content: [] }] },
      'sections[0].header',
    ],
    ['an id that is no text', { sections: [{ id: 5, content: [] }] }, 'sections[0].id'],
  ])('DOCE-FORMAT-1.5 leaves out %s and lists it', (_, settings, path) => {
    const value = { formatVersion: 1, sections: [{ content: [] }], ...settings };
    const { problems } = readAndWrite(value, 'drop');
    expect(problems?.map((problem) => problem.path)).toContain(path);
    expect(readAndWrite(value, 'keep').problems?.map((problem) => problem.path)).toContain(path);
    expect(readAndWrite(value, 'throw').error).toSatisfy(isDocumentFormatError);
  });

  // 40 damaged copies of each regression document. Before the reader took any value, 359 of them
  // threw a TypeError, 316 read but could not be written, and 2 could not be written as Word.
  it('DOCE-FORMAT-1.4 DOCE-FORMAT-1.5 reads, writes and writes again whatever a damaged file holds', () => {
    const random = seededRandom(3);
    const faults: string[] = [];
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) {
      const file = parsed(name);
      for (let copy = 0; copy < 40; copy += 1) {
        const label = `${name} copy ${String(copy)}`;
        const { written, error } = readAndWrite(damagedJson(file, random), 'keep');
        if (error !== undefined) {
          if (!isDocumentFormatError(error)) faults.push(`${label}: ${String(error)}`);
          continue;
        }
        if (!isDocumentFile(written)) faults.push(`${label}: writes no stored document`);
        else if (JSON.stringify(readAndWrite(written, 'keep').written) !== JSON.stringify(written))
          faults.push(`${label}: writes differently again`);
        else
          for (const [format, write] of [
            ['Word', () => writeDocx(written)],
            ['Markdown', () => writeMarkdown(written)],
          ] as const)
            try {
              write();
            } catch (error_) {
              faults.push(`${label}: ${format} ${String(error_)}`);
            }
      }
    }
    expect(faults).toEqual([]);
  }, 300_000);
});
