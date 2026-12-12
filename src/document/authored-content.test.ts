// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { readRegressionDocument } from '../../test/stored-fixtures.js';
import type { DocumentFile, StoredNode } from '../model/index.js';
import { getAuthoredContent } from './authored-content.js';
import { updateStoredThreads } from './stored-threads.js';

const text = (value: string, marks?: StoredNode['marks']): StoredNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };

const paragraph = (id: string, content: StoredNode[], attrs = {}): StoredNode => ({
  type: 'paragraph',
  attrs: { id, ...attrs },
  content,
});

const heading = (id: string, level: number, title: string): StoredNode => ({
  type: 'heading',
  attrs: { id, level },
  content: [text(title)],
});

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: 'body', content }],
});

const script = (output: string, state: string): DocumentFile =>
  fileOf(paragraph('a0000001', [text('Body.')], { state }), {
    type: 'script',
    attrs: { id: 'a0000002', source: 'signatures()', renderedAt: output },
    content: [paragraph('a0000003', [text(output)])],
  });

const withRegions = (content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ content: [], header: { content }, footer: { content, height: '12pt' } }],
});

const variable = (key: string) => ({ type: 'variable', attrs: { key } });

const review = (source: DocumentFile, headings?: string[]) =>
  getAuthoredContent(source, { version: 2, headings }).content;

describe('getAuthoredContent', () => {
  it('DOCE-FORMAT-9.12 versions comparisons of referenced values within each reviewed span', () => {
    const file = fileOf(
      heading('a0000001', 1, 'Terms'),
      paragraph('a0000002', [
        text('Pay '),
        variable('amount'),
        variable('amount'),
        variable('page.current'),
      ]),
      heading('a0000003', 1, 'Order'),
      { type: 'templateBlock', attrs: { source: '<p>{{name}}</p>' } },
    );
    const original = { ...file, values: { amount: '$100', name: 'Ann' } };
    const changed = { ...file, values: { amount: '$900', name: 'Ann' } };
    expect(getAuthoredContent(original)).toEqual(getAuthoredContent(changed, { version: 1 }));
    expect(review(original)).not.toBe(review(changed));
    expect(review(original, ['a0000001'])).not.toBe(review(changed, ['a0000001']));
    expect(review(original, ['a0000003'])).toBe(review(changed, ['a0000003']));
    expect(review(original, ['a0000003'])).toContain('"name":"Ann"');
    expect(review(original)).toContain('"version":2');
    expect(review(original)).toBe(
      review({ ...file, values: { ...original.values, unused: 'X', 'page.current': '2' } }),
    );
    expect(review(file)).not.toBe(review({ ...file, values: { amount: '' } }));
    expect(review(withRegions([paragraph('a0000004', [variable('name')])]))).toContain(
      '"name":null',
    );
  });

  it('DOCE-FORMAT-9.12 excludes omitted output and respects explicit template keys in version 2', () => {
    const file = fileOf(
      {
        type: 'script',
        attrs: { source: 'signatures()' },
        content: [paragraph('a0000001', [variable('signer')])],
      },
      { type: 'templateBlock', attrs: { keys: 'client, page.total', source: '<p>{{other}}</p>' } },
    );
    const values = { signer: 'Ann', client: 'Example', other: 'Outside', 'page.total': '4' };
    const options = { version: 2, leaveOutput: () => true } as const;
    expect(getAuthoredContent({ ...file, values }, options).content).toContain(
      '"values":{"client":"Example"}',
    );
  });

  it('DOCE-FORMAT-9.12 is the same when only discussion and authorship change', () => {
    expect('document' in globalThis).toBe(false);
    const plain = fileOf(paragraph('a0000001', [text('A commented phrase.')]));
    const discussed = fileOf(
      paragraph(
        'a0000001',
        [
          text('A '),
          text('commented', [{ type: 'comment', attrs: { thread: 't-1', state: 'resolved' } }]),
          text(' phrase.', [{ type: 'contributor', attrs: { author: 'person-01' } }]),
        ],
        { author: 'person-01', aiSession: 'session-01' },
      ),
    );
    expect(getAuthoredContent(discussed)).toEqual(getAuthoredContent(plain));
    expect(getAuthoredContent(plain).content).not.toBe(
      getAuthoredContent(fileOf(paragraph('a0000001', [text('Another phrase.')]))).content,
    );
  });

  it('DOCE-FORMAT-9.12 keeps suggestions as content but not the thread discussing them', () => {
    const suggest = (thread: string) =>
      fileOf(paragraph('a0000001', [text('Added', [{ type: 'insertion', attrs: { thread } }])]));
    expect(getAuthoredContent(suggest('t-1'))).toEqual(getAuthoredContent(suggest('t-2')));
    expect(getAuthoredContent(suggest('t-1'))).not.toEqual(
      getAuthoredContent(fileOf(paragraph('a0000001', [text('Added')]))),
    );
  });

  it('DOCE-FORMAT-9.12 is unchanged by resolving a thread in a regression document', () => {
    const file = readRegressionDocument('comments-and-suggestions');
    const { file: resolved } = updateStoredThreads(file, {
      schema,
      changes: { 'thread-01': 'resolved' },
    });
    expect(getAuthoredContent(resolved).content).toBe(getAuthoredContent(file).content);
  });

  it('DOCE-FORMAT-9.12 reads the spans of the given headings and names those not found', () => {
    const file = fileOf(
      heading('a0000001', 1, 'One'),
      paragraph('a0000002', [text('In one.')]),
      heading('a0000003', 2, 'One point one'),
      paragraph('a0000004', [text('Still in one.')]),
      heading('a0000005', 1, 'Two'),
      paragraph('a0000006', [text('In two.')]),
    );
    const one = getAuthoredContent(file, { headings: ['a0000001', 'ffffffff'] });
    expect(one.missing).toEqual(['ffffffff']);
    expect(one.content).toContain('Still in one.');
    expect(one.content).not.toContain('In two.');
    const both = getAuthoredContent(file, { headings: ['a0000003', 'a0000001', 'ffffffff'] });
    expect(both).toEqual(one);
    const changedTwo = fileOf(
      ...(file.sections[0]?.content.slice(0, 5) ?? []),
      paragraph('a0000006', [text('Changed.')]),
    );
    expect(getAuthoredContent(changedTwo, { headings: ['a0000001'] }).content).toBe(one.content);
  });

  it('DOCE-FORMAT-9.12 ignores discussion changes in section headers and footers', () => {
    const original = withRegions([paragraph('a0000001', [text('North gate')])]);
    const reviewed = withRegions([
      paragraph(
        'a0000001',
        [text('North ', [{ type: 'comment', attrs: { thread: 't' } }]), text('gate')],
        { author: 'Ada' },
      ),
    ]);
    expect(getAuthoredContent(reviewed)).toEqual(getAuthoredContent(original));
    expect(
      getAuthoredContent(withRegions([paragraph('a0000001', [text('South gate')])])),
    ).not.toEqual(getAuthoredContent(original));
  });

  it('DOCE-FORMAT-9.12 leaves out the attributes and script output it is told to', () => {
    const options = {
      attrs: ['state'],
      leaveOutput: (source: string) => source === 'signatures()',
    };
    expect(getAuthoredContent(script('Signed by one.', 'draft'), options)).toEqual(
      getAuthoredContent(script('Signed by two.', 'approved'), options),
    );
    expect(getAuthoredContent(script('Signed by one.', 'draft')).content).not.toBe(
      getAuthoredContent(script('Signed by two.', 'draft')).content,
    );
  });
});
