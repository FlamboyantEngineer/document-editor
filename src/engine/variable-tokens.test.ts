import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createVariableTokens, suggestTransaction, typedAsWritten } from './index.js';
import { repairVariableTokens, VARIABLE_TOKENS_REPAIR } from './variable-tokens.js';

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// The end of the first textblock whose text is the one given.
function endOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent === text) found = pos + node.nodeSize - 1;
    return found < 0;
  });
  return found;
}

// Types the text at the end of the block whose text is `at`, as a writer would, a key at a time.
// A writer whose dispatch keeps what `keep` gives in place of each change, such as a suggester.
function typeInto(
  block: StoredNode,
  at: string,
  typed: string | readonly string[],
  keep: (tr: Transaction, state: EditorState) => Transaction = (tr) => tr,
): Node {
  const doc = read(block);
  const state = EditorState.create({ doc, plugins: [createVariableTokens()] });
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(TextSelection.create(doc, endOf(doc, at)))),
    dispatchTransaction: (tr) => view.updateState(view.state.apply(keep(tr, view.state))),
  });
  for (const char of typed) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (handle) =>
      handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
  const result = view.state.doc;
  view.destroy();
  return result;
}

// A textblock's children as text, with each variable as its key in brackets.
function partsOf(doc: Node): string[] {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'template_variable') parts.push(`[${String(node.attrs.variableKey)}]`);
    else if (node.isText) parts.push(node.text ?? '');
    return node.type.name !== 'template_variable';
  });
  return parts;
}

describe('variable tokens', () => {
  it('DOCE-TEMPLATES-8.3 turns a typed {{key}} into a variable once its braces close', () => {
    const doc = typeInto(
      { type: 'paragraph', content: [{ type: 'text', text: 'Page' }] },
      'Page',
      ' {{ page.current }} of {{page.total',
    );
    expect(partsOf(doc)).toEqual(['Page ', '[page.current]', ' of {{page.total']);
  });

  it('DOCE-TEMPLATES-8.3 keeps prose entered in the same input as a full token', () => {
    const doc = typeInto({ type: 'paragraph', content: [] }, '', ['Meeting with {{author}}']);
    expect(partsOf(doc)).toEqual(['Meeting with ', '[author]']);
  });

  it('DOCE-TEMPLATES-8.3 gives the token as typed for a writer whose variable cannot be kept', () => {
    // A suggester, whose suggestion cannot hold a variable, keeps the text they typed.
    const asTyped = (tr: Transaction, state: EditorState) => typedAsWritten(tr, state) ?? tr;
    const doc = typeInto(
      { type: 'paragraph', content: [{ type: 'text', text: 'By' }] },
      'By',
      ' {{author}}',
      asTyped,
    );
    expect(partsOf(doc)).toEqual(['By {{author}}']);
  });

  it('DOCE-TEMPLATES-8.3 keeps a token typed through the live suggestion dispatch as inserted text', () => {
    const keep = (tr: Transaction, state: EditorState) => {
      const suggest = (change: Transaction) =>
        suggestTransaction(change, state, { author: 'Grace' });
      const suggested = suggest(tr);
      if (suggested) return suggested;
      const typed = typedAsWritten(tr, state);
      return (typed && suggest(typed)) ?? state.tr;
    };
    const doc = typeInto(
      { type: 'paragraph', content: [{ type: 'text', text: 'By' }] },
      'By',
      ' {{document.name}}',
      keep,
    );
    expect(partsOf(doc)).toEqual(['By', ' {{document.name}}']);
    const insertion = documentSchema.marks.insertion;
    if (!insertion) throw new Error('The schema should support tracked insertions.');
    expect(doc.rangeHasMark(0, doc.content.size, insertion)).toBe(true);
  });

  it.each(['insertion', 'deletion'])(
    'DOCE-TEMPLATES-8.7 keeps the pending %s of a token literal on reopen',
    (type) => {
      const doc = read({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '{{document.name}}',
            marks: [{ type, attrs: { id: '12345678', author: 'Grace' } }],
          },
        ],
      });
      expect(repairVariableTokens(EditorState.create({ doc }))).toBeNull();
    },
  );

  it('DOCE-TEMPLATES-8.3 DOCE-TEMPLATES-8.7 retains marked token content and leaves inline code literal', () => {
    const paragraph = (value: string, mark: string): StoredNode => ({
      type: 'paragraph',
      content: [{ type: 'text', text: value, marks: [{ type: mark }] }],
    });
    const marks = (doc: Node) => {
      const found: string[] = [];
      doc.descendants((node) => {
        if (node.type.name === 'template_variable')
          found.push(...node.marks.map((mark) => mark.type.name));
      });
      return found;
    };
    expect(marks(typeInto(paragraph('A ', 'bold'), 'A ', '{{name}}'))).toEqual(['strong']);
    const repaired = repairVariableTokens(
      EditorState.create({
        doc: read(paragraph('{{name}}', 'bold'), paragraph('{{literal}}', 'code')),
      }),
    );
    expect(repaired && marks(repaired.doc)).toEqual(['strong']);
    expect(repaired && partsOf(repaired.doc)).toEqual(['[name]', '{{literal}}']);
    expect(partsOf(typeInto(paragraph('A ', 'code'), 'A ', '{{literal}}'))).toEqual([
      'A {{literal}}',
    ]);
  });

  it('DOCE-TEMPLATES-8.3 keeps other token forms and code as typed', () => {
    const plain = typeInto({ type: 'paragraph', content: [] }, '', '${name} [[name]]');
    expect(partsOf(plain)).toEqual(['${name} [[name]]']);
    const code = typeInto(
      {
        type: 'code_block',
        content: [
          { type: 'caption', content: [] },
          { type: 'text', text: 'x' },
        ],
      },
      'x',
      '{{name}}',
    );
    expect(partsOf(code)).toEqual(['x{{name}}']);
  });

  it('DOCE-TEMPLATES-8.7 turns the {{key}} text a document opens with into variables, outside code', () => {
    const text = (value: string): StoredNode => ({ type: 'text', text: value });
    const doc = read(
      { type: 'paragraph', content: [text('By {{author}} on {{ date }}')] },
      { type: 'code_block', content: [text('{{name}}')] },
    );
    const tr = repairVariableTokens(EditorState.create({ doc }));
    expect(tr?.getMeta('addToHistory')).toBe(false);
    expect(tr?.getMeta(VARIABLE_TOKENS_REPAIR)).toBe(true);
    expect(tr && partsOf(tr.doc)).toEqual(['By ', '[author]', ' on ', '[date]', '{{name}}']);
    expect(tr && repairVariableTokens(EditorState.create({ doc: tr.doc }))).toBeNull();
  });
});
