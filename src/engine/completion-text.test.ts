import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { getCompletionRequest, normalizeCompletion } from './completion-text.js';

function stateAt(content: StoredNode[], value: string, offset: number): EditorState {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  let pos = -1;
  doc.descendants((node, at) => {
    if (pos < 0 && node.isText && node.text === value) pos = at + offset;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}

const paragraph = (text: string, attrs?: NonNullable<StoredNode['attrs']>): StoredNode => {
  const node: StoredNode = { type: 'paragraph' };
  if (attrs) node.attrs = attrs;
  node.content = [{ type: 'text', text }];
  return node;
};

const request = (before: string, after = '') => ({
  before,
  after,
  elementId: null,
  blockType: 'paragraph',
});

describe('completion text', () => {
  it('DOCE-AUTOMATION-3.1 asks for the text before the caret, the rest of its block, and the block', () => {
    const content = [paragraph('Scope.'), paragraph('Recovery takes time')];
    const state = stateAt(content, 'Recovery takes time', 'Recovery takes'.length);
    const id: unknown = state.selection.$head.parent.attrs.dataId;
    expect(getCompletionRequest(state)).toEqual({
      before: 'Scope.\nRecovery takes',
      after: ' time',
      elementId: isString(id) && id ? id : null,
      blockType: 'paragraph',
    });
    expect(getCompletionRequest(state, 8)).toMatchObject({ before: 'ry takes', after: ' time' });
  });

  it('DOCE-AUTOMATION-3.1 leaves out the text a suggestion deletes, which the reader reads as gone', () => {
    const deleted = { type: 'deletion', attrs: { id: 's1', author: 'bea' } };
    const struck: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Recovery ' },
        { type: 'text', text: 'never ', marks: [deleted] },
        { type: 'text', text: 'takes' },
        { type: 'text', text: ' old', marks: [deleted] },
        { type: 'text', text: ' time' },
      ],
    };
    const state = stateAt([paragraph('Scope.'), struck], 'takes', 5);
    expect(getCompletionRequest(state)).toMatchObject({
      before: 'Scope.\nRecovery takes',
      after: ' time',
    });
  });

  it('DOCE-AUTOMATION-3.1 asks nothing in code, in a footnote, or with nothing before the caret', () => {
    const code: StoredNode = { type: 'code_block', content: [{ type: 'text', text: 'let a' }] };
    expect(getCompletionRequest(stateAt([code], 'let a', 5))).toBeNull();
    const noted: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Body' },
        { type: 'footnote', attrs: { id: 'n1' }, content: [{ type: 'text', text: 'Note' }] },
      ],
    };
    const inNote = stateAt([noted], 'Note', 4);
    expect(inNote.selection.$head.parent.type.name).toBe('footnote_entry');
    expect(getCompletionRequest(inNote)).toBeNull();
    expect(getCompletionRequest(stateAt([paragraph('  ')], '  ', 2))).toBeNull();
  });

  it('DOCE-AUTOMATION-3.8 keeps the first line of an answer, without control characters', () => {
    expect(normalizeCompletion(' one second.\nAnd more.', request('Takes'))).toBe(' one second.');
    expect(normalizeCompletion(' one\tsecond\u0007.', request('Takes'))).toBe(' one second.');
    expect(normalizeCompletion('\n\nlater', request('Takes'))).toBe('');
    expect(normalizeCompletion('   ', request('Takes'))).toBe('');
  });

  it('DOCE-AUTOMATION-3.8 doubles no space and repeats no words the text after the caret has', () => {
    expect(normalizeCompletion('  one second.', request('Takes '))).toBe('one second.');
    expect(normalizeCompletion(' one second', request('Takes', ' second later'))).toBe(' one');
    expect(normalizeCompletion(' one second.', request('Takes', '.'))).toBe(' one second');
    // A part of a word is not the word after the caret.
    expect(normalizeCompletion(' is', request('It', 's good'))).toBe(' is');
  });
});
