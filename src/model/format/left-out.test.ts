import { describe, expect, it } from 'vitest';
import type { Fields } from '../../utils/value-guards.js';
import type { StoredNode } from './document-format.js';
import { isLeftOut, keepAcceptedContent, writtenFormats } from './left-out.js';
import { getAssetAddress, getVariableText } from './writer-values.js';

const inserted: StoredNode = {
  type: 'figure',
  attrs: { suggestionKind: 'insertion', width: 40, height: 30 },
};
const deleted: StoredNode = { type: 'paragraph', attrs: { suggestionKind: 'deletion' } };
const insertedText: StoredNode = { type: 'text', text: 'new', marks: [{ type: 'insertion' }] };
const deletedText: StoredNode = { type: 'text', text: 'old', marks: [{ type: 'deletion' }] };
const plain: StoredNode = { type: 'paragraph' };

const breakOf = (change: string) => ({ change, id: 'b1', author: 'ada' });
const text = (value: string): StoredNode => ({ type: 'text', text: value });

describe('isLeftOut', () => {
  it('DOCE-FORMAT-5.3 leaves out suggested deletions when accepted and insertions when rejected', () => {
    expect(
      [inserted, deleted, insertedText, deletedText, plain].map((node) =>
        isLeftOut(node, 'accepted'),
      ),
    ).toEqual([false, true, false, true, false]);
    expect(
      [inserted, deleted, insertedText, deletedText, plain].map((node) =>
        isLeftOut(node, 'rejected'),
      ),
    ).toEqual([true, false, true, false, false]);
  });

  it('DOCE-FORMAT-5.3 keeps the content a writer writes', () => {
    expect(keepAcceptedContent([inserted, plain, deleted], 'accepted')).toEqual([inserted, plain]);
    expect(keepAcceptedContent([inserted, plain, deleted], 'rejected')).toEqual([plain, deleted]);
    expect(keepAcceptedContent(undefined, 'accepted')).toEqual([]);
  });

  it('DOCE-FORMAT-5.3 DOCE-SUGGESTIONS-1.4 writes a block whose suggested break goes joined into the one before', () => {
    const head: StoredNode = { type: 'heading', attrs: { level: 2 }, content: [text('Head ')] };
    const added: StoredNode = {
      type: 'paragraph',
      attrs: { suggestionBreak: breakOf('insert') },
      content: [text('tail')],
    };
    const taken: StoredNode = { ...added, attrs: { suggestionBreak: breakOf('delete') } };
    const joined = { ...head, content: [text('Head '), text('tail')] };
    expect(keepAcceptedContent([head, added], 'accepted')).toEqual([head, added]);
    expect(keepAcceptedContent([head, added], 'rejected')).toEqual([joined]);
    expect(keepAcceptedContent([head, taken], 'accepted')).toEqual([joined]);
    expect(keepAcceptedContent([head, taken], 'rejected')).toEqual([head, taken]);
    // A block with no text block before it keeps its place.
    expect(keepAcceptedContent([inserted, taken], 'accepted')).toEqual([inserted, taken]);
  });
});

const asset = (named: { id: string; revision?: string | undefined }) =>
  `https://assets.example/${named.id}/${named.revision ?? 'latest'}`;

describe('writer values', () => {
  it('DOCE-FORMAT-5.3 resolves variables, keeping the key when the host has no value', () => {
    const node: StoredNode = { type: 'variable', attrs: { key: 'document.title' } };
    expect(
      getVariableText(node, {
        variable: (key) => (key === 'document.title' ? 'Field notes' : null),
      }),
    ).toBe('Field notes');
    expect(getVariableText(node)).toBe('{{document.title}}');
  });

  it('DOCE-FORMAT-5.3 resolves an asset address, falling back to the stored source', () => {
    const figure: StoredNode = {
      type: 'figure',
      attrs: { assetId: 'a1', assetRevision: 'r2', src: 'stored.png', width: 40, height: 30 },
    };
    expect(getAssetAddress(figure, { asset })).toBe('https://assets.example/a1/r2');
    expect(getAssetAddress(figure)).toBe('stored.png');
    expect(getAssetAddress({ type: 'figure' }, { asset })).toBe('');
  });
});
const change = (id: string, before: StoredNode['marks'], extra: Fields) => ({
  type: 'formatChange',
  attrs: { id, author: id, before, ...extra },
});

describe('writtenFormats', () => {
  it('DOCE-SUGGESTIONS-4.6 writes each type as its oldest format change recorded it when rejected', () => {
    // Grace bolded the text, Ada unbolded it over her and made it italic.
    const text: StoredNode = {
      type: 'text',
      text: 'word',
      marks: [
        { type: 'italic' },
        change('grace', [], { changed: ['bold'] }),
        change('ada', [{ type: 'bold' }], { changed: ['bold', 'italic'], over: ['grace'] }),
      ],
    };
    expect(writtenFormats(text, 'rejected').map((mark) => mark.type)).toEqual([]);
    expect(writtenFormats(text, 'accepted').map((mark) => mark.type)).toEqual([
      'italic',
      'formatChange',
      'formatChange',
    ]);
    const graces: StoredNode = {
      ...text,
      marks: [{ type: 'bold' }, change('grace', [], { changed: ['bold'] })],
    };
    expect(writtenFormats(graces, 'rejected')).toEqual([]);
    const legacy: StoredNode = {
      ...text,
      marks: [{ type: 'bold' }, change('grace', [{ type: 'underline' }], {})],
    };
    expect(writtenFormats(legacy, 'rejected')).toEqual([{ type: 'underline' }]);
  });
});
