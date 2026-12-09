import { newlineInCode } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { getStoredText } from '../document/stored-text.js';
import { writeMarkdown } from '../model/format/markdown.js';
import { readDocumentFile, type StoredNode, writeDocumentFile } from '../model/index.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const CODE: StoredNode = {
  type: 'codeBlock',
  attrs: { language: 'typescript' },
  content: [
    { type: 'caption', content: [{ type: 'text', text: 'Setup' }] },
    { type: 'text', text: 'let total = 1;\nreport(total);' },
  ],
};

const stateOf = () =>
  EditorState.create({
    doc: readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: [CODE] }] },
      documentSchema,
    ).doc,
  });

// Where a text starts in the code, and the code block itself.
function codeOf(doc: Node): { node: Node; pos: number } {
  let found: { node: Node; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') found = { node, pos };
    return found === null;
  });
  if (!found) throw new Error('The document should hold a code block.');
  return found;
}
const at = (doc: Node, value: string) => {
  const { node, pos } = codeOf(doc);
  return pos + 1 + node.textContent.indexOf(value);
};

let ids = 0;
function suggest(state: EditorState, change: (tr: Transaction) => void): EditorState {
  const tr = state.tr;
  change(tr);
  const made = suggestTransaction(tr, state, {
    author: 'ada',
    newId: () => `c${String((ids += 1))}`,
  });
  if (!made) throw new Error('The change should be suggested.');
  return state.apply(made);
}
const run = (state: EditorState, command: Command) => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
};

// The code's text with what each suggestion does to it: +{inserted} and -{deleted}.
function shown(doc: Node): string {
  let out = '';
  codeOf(doc).node.forEach((child) => {
    const mark = child.marks.find((each) => ['insertion', 'deletion'].includes(each.type.name));
    const value = child.text ?? '';
    out += mark ? `${mark.type.name === 'insertion' ? '+' : '-'}{${value}}` : value;
  });
  return out;
}

describe('DOCE-SUGGESTIONS-1.16 code suggested in its block', () => {
  it('marks text typed in code as the writer’s insertion, which rejecting takes away', () => {
    const state = stateOf();
    const typed = suggest(state, (tr) => tr.insertText('ZZ', at(tr.doc, '1;')));
    expect(shown(typed.doc)).toBe('let total = +{ZZ}1;\nreport(total);');
    expect(listSuggestions(typed.doc)).toMatchObject([{ author: 'ada', inserted: 'ZZ' }]);
    expect(run(typed, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
    expect(shown(run(typed, acceptAllSuggestions).doc)).toBe('let total = ZZ1;\nreport(total);');
  });

  it('keeps deleted code in place, struck, until accepted', () => {
    const state = stateOf();
    const from = at(state.doc, 'report');
    const deleted = suggest(state, (tr) => tr.delete(from, from + 'report'.length));
    expect(shown(deleted.doc)).toBe('let total = 1;\n-{report}(total);');
    expect(listSuggestions(deleted.doc)).toMatchObject([{ author: 'ada', deleted: 'report' }]);
    expect(run(deleted, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
    expect(shown(run(deleted, acceptAllSuggestions).doc)).toBe('let total = 1;\n(total);');
  });

  it('suggests a new line in code as inserted text', () => {
    const state = stateOf();
    const end = at(state.doc, '\n');
    const placed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, end)));
    let next = placed;
    newlineInCode(placed, (tr) => {
      const made = suggestTransaction(tr, placed, { author: 'ada', newId: () => 'line' });
      if (made) next = placed.apply(made);
    });
    expect(shown(next.doc)).toBe('let total = 1;+{\n}\nreport(total);');
  });

  it('DOCE-FORMAT-1.1 stores suggested code and writes it decided', () => {
    const state = stateOf();
    const typed = suggest(state, (tr) => tr.insertText('ZZ', at(tr.doc, '1;')));
    const from = at(typed.doc, 'report');
    const both = suggest(typed, (tr) => tr.delete(from, from + 'report'.length));
    const file = writeDocumentFile(both.doc);
    const read = readDocumentFile(file, documentSchema);
    expect(read.problems).toEqual([]);
    expect(read.doc.eq(both.doc)).toBe(true);
    expect(writeMarkdown(file)).toContain('let total = ZZ1;\n(total);');
    expect(writeMarkdown(file, { suggestions: 'rejected' })).toContain(
      'let total = 1;\nreport(total);',
    );
    expect(getStoredText(file, documentSchema)).toContain('let total = ZZ1;\n(total);');
  });
});
