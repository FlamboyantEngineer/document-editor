import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../../utils/value-guards.js';
import { assignStoredIds, checkStoredIds, copyDocumentFile, type DocumentFile } from '../index.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: 'body',
      content: [
        { type: 'paragraph', attrs: { id: '0000000a', author: 'ana' } },
        { type: 'paragraph', attrs: { id: '0000000a', author: 'ana', aiSession: 's1' } },
        {
          type: 'bulletList',
          attrs: { id: 'list', author: 'ben' },
          content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
        },
        {
          type: 'paragraph',
          attrs: { id: '0000000b' },
          content: [
            { type: 'text', text: 'Cited' },
            {
              type: 'footnote',
              attrs: { id: 'fn1', elementId: '0000000c' },
              content: [{ type: 'paragraph' }],
            },
          ],
        },
      ],
    },
  ],
};

const collect = (file: DocumentFile, into: Set<unknown>) =>
  JSON.stringify(file, (key, value: JsonValue) => {
    if (key === 'id' || key === 'elementId') into.add(value);
    return value;
  });

const counter = () => {
  let next = 0;
  return () => (next++).toString(16).padStart(8, '0');
};

describe('stored element ids', () => {
  it('DOCE-EDITING-1.6 names each missing, invalid or repeated id in a stored document', () => {
    expect(checkStoredIds(FILE)).toEqual([
      { path: 'sections[0].content[1]', problem: 'repeated', id: '0000000a' },
      { path: 'sections[0].content[2]', problem: 'invalid', id: 'list' },
      { path: 'sections[0].content[2].content[0]', problem: 'missing', id: undefined },
      { path: 'sections[0].content[2].content[0].content[0]', problem: 'missing', id: undefined },
    ]);
  });

  it('DOCE-EDITING-1.6 replaces non-text ids while keeping the original authors', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          content: [7, 7, null].map((id) => ({ type: 'paragraph', attrs: { id, author: 'ben' } })),
        },
      ],
    };
    expect(checkStoredIds(file).map(({ problem, id }) => [problem, id])).toEqual([
      ['invalid', 7],
      ['invalid', 7],
      ['missing', null],
    ]);
    expect(assignStoredIds(file, { newId: counter(), author: 'cy' }).sections[0]?.content).toEqual(
      ['00000000', '00000001', '00000002'].map((id) => ({
        type: 'paragraph',
        attrs: { id, author: 'ben' },
      })),
    );
  });

  it('DOCE-EDITING-1.6 gives those elements fresh ids, attributed as the editor does', () => {
    const ids = ['0000000c', '00000001', '00000002', '00000003', '00000004'];
    const file = assignStoredIds(FILE, { newId: () => ids.shift() ?? 'ffffffff', author: 'cy' });
    const [, copied, list, cited] = file.sections[0]?.content ?? [];
    expect(copied?.attrs).toEqual({ id: '00000001', author: 'cy' });
    expect(list?.attrs).toEqual({ id: '00000002', author: 'ben' });
    expect(list?.content?.[0]?.attrs).toEqual({ id: '00000003', author: 'cy' });
    expect(cited).toEqual(FILE.sections[0]?.content[3]);
    expect(checkStoredIds(file)).toEqual([]);
    expect(FILE.sections[0]?.content[1]?.attrs?.id).toBe('0000000a');
  });

  it('DOCE-EDITING-1.6 makes the same ids each time from the same id source', () => {
    const once = assignStoredIds(FILE, { newId: counter() });
    expect(assignStoredIds(FILE, { newId: counter() })).toEqual(once);
    expect(once.sections[0]?.content[1]?.attrs).toEqual({ id: '00000000' });
  });

  it('DOCE-EDITING-1.6 keeps forward internal references pointing into the copy, even when ids collide', () => {
    const target = '00000001';
    const marks = [
      { type: 'reference', attrs: { target } },
      { type: 'reference', attrs: { referenceType: 'internal-figure', target } },
      { type: 'reference', attrs: { referenceType: 'external-document', target } },
      { type: 'reference', attrs: { target: '00000004' } },
      { type: 'reference', attrs: {} },
    ];
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          footer: {
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'see',
                    marks: [
                      { type: 'comment', attrs: { thread: 'thread' } },
                      { type: 'reference', attrs: { target } },
                    ],
                  },
                ],
              },
            ],
          },
          content: [
            {
              type: 'paragraph',
              content: marks.map((mark) => ({ type: 'text', text: 'see', marks: [mark] })),
            },
            { type: 'heading', attrs: { id: target } },
            { type: 'heading', attrs: { id: target } },
          ],
        },
      ],
    };
    let next = 1;
    const copy = copyDocumentFile(file, { newId: () => (next++).toString(16).padStart(8, '0') });
    const [paragraph, heading, duplicate] = copy.sections[0]?.content ?? [];
    expect(duplicate?.attrs?.id).toBe('00000005');
    expect(heading?.attrs?.id).toBe('00000003');
    expect(paragraph?.content?.map((node) => node.marks?.[0]?.attrs?.target)).toEqual([
      '00000003',
      '00000003',
      target,
      '00000004',
      undefined,
    ]);
    expect(copy.sections[0]?.footer?.content?.[0]?.content?.[0]?.marks).toEqual([
      { type: 'reference', attrs: { target: '00000003' } },
    ]);
    expect(marks[0]?.attrs.target).toBe(target);
  });

  it('DOCE-EDITING-1.6 copies a document as a new one, with fresh ids and no comment highlights', () => {
    const commented: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: 'body',
          content: [
            {
              type: 'paragraph',
              attrs: { id: '0000000d', author: 'ana', aiSession: 's1' },
              content: [
                {
                  type: 'text',
                  text: 'Noted',
                  marks: [{ type: 'comment', attrs: { thread: 't1' } }, { type: 'strong' }],
                },
                {
                  type: 'text',
                  text: ' here',
                  marks: [{ type: 'comment', attrs: { thread: 't1' } }],
                },
              ],
            },
          ],
        },
        ...FILE.sections,
      ],
    };
    let next = 0x1_00;
    const copy = copyDocumentFile(commented, {
      newId: () => (next++).toString(16).padStart(8, '0'),
      author: 'cy',
    });
    const [noted] = copy.sections[0]?.content ?? [];
    expect(noted).toEqual({
      type: 'paragraph',
      attrs: { id: '00000100', author: 'cy' },
      content: [
        { type: 'text', text: 'Noted', marks: [{ type: 'strong' }] },
        { type: 'text', text: ' here' },
      ],
    });
    expect(checkStoredIds(copy)).toEqual([]);
    const original = new Set<unknown>();
    const copied = new Set<unknown>();
    collect(commented, original);
    collect(copy, copied);
    expect([...copied].filter((id) => original.has(id) && id !== 'fn1')).toEqual([]);
    expect(commented.sections[0]?.content[0]?.attrs?.id).toBe('0000000d');
  });
});
