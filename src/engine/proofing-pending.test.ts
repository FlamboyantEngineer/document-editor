import { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { createWordListProofer } from '../host/index.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createProofing, isProofingPending, proofingKey, type SourcedIssue } from './proofing.js';
import { proofingTextKey } from './proofing-text.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function stateOf(...content: StoredNode[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  const proofer = createWordListProofer({ corrections: { teh: ['the'] } });
  return EditorState.create({ doc, plugins: [createProofing({ proofer })] });
}

// Where the first paragraph's text starts.
function firstText(state: EditorState) {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock) at = pos + 1;
    return at < 0;
  });
  return at;
}

// The proofer's answer for the given texts, as the plugin's view dispatches it.
function answered(state: EditorState, texts: readonly string[]) {
  const results = new Map<string, readonly SourcedIssue[]>(
    texts.map((value) => [proofingTextKey({ text: value, language: null }), []]),
  );
  return state.apply(state.tr.setMeta(proofingKey, { results, status: 'ready' }));
}

const lines = Array.from({ length: 200 }, (_, index) => `Line ${String(index)}`);

describe('proofing pending', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('DOCE-PROOFING-1.2 turns pending false when the last batch answers', () => {
    const state = stateOf(...lines.map(paragraph));
    expect(isProofingPending(state)).toBe(true);
    const half = answered(state, lines.slice(0, 100));
    expect(isProofingPending(half)).toBe(true);
    const all = answered(half, lines.slice(100));
    expect(isProofingPending(all)).toBe(false);
    // A typed letter makes its block wait for a check; undoing it does not.
    const at = firstText(all);
    const typed = all.apply(all.tr.insertText('s', at));
    expect(isProofingPending(typed)).toBe(true);
    expect(isProofingPending(typed.apply(typed.tr.delete(at, at + 1)))).toBe(false);
  });

  it('DOCE-PROOFING-1.2 reads pending without walking the document, keying only typed blocks', () => {
    const state = answered(stateOf(...lines.map(paragraph)), lines);
    expect(isProofingPending(state)).toBe(false);
    const at = firstText(state);
    // Whole-document walks, and the blocks keyed: each key looks its block up among the results.
    const walks = vi.spyOn(Node.prototype, 'descendants');
    const keys = vi.spyOn(expectPresent(proofingKey.getState(state)).results, 'has');
    let typed = state;
    for (let index = 0; index < 5; index += 1) {
      typed = typed.apply(typed.tr.insertText('x', at));
      expect(isProofingPending(typed)).toBe(true);
    }
    expect(
      walks.mock.contexts.filter((node) => node instanceof Node && node.type.name === 'doc'),
    ).toEqual([]);
    expect(keys).toHaveBeenCalledTimes(5);
  });

  it('DOCE-PROOFING-1.2 compares a typed document with the one before rather than looking up each block', () => {
    const state = answered(stateOf(...lines.map(paragraph)), lines);
    expect(isProofingPending(state)).toBe(false);
    const at = firstText(state);
    const typed = state.apply(state.tr.insertText('x', at + 3));
    const lookups = vi.spyOn(WeakMap.prototype, 'get');
    expect(isProofingPending(typed)).toBe(true);
    // The 199 blocks the key left alone are not looked up one by one.
    expect(lookups.mock.calls.length).toBeLessThan(20);
    lookups.mockRestore();
    // Undone, the same answer as before, from the same counts.
    expect(isProofingPending(typed.apply(typed.tr.delete(at + 3, at + 4)))).toBe(false);
  });
});
