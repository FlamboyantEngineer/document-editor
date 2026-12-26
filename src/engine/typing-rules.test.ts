import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema, findNode } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import {
  createDocumentEditing,
  createTypedAsWritten,
  type DocumentEditingOptions,
  suggestTransaction,
} from './index.js';

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const paragraph = (text = ''): StoredNode => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// The end of the last textblock whose text is the one given.
function endOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) found = pos + node.nodeSize - 1;
    return true;
  });
  return found;
}

// A view of the blocks with the caret at the end of the last block whose text is `at`.
function viewOf(blocks: StoredNode[], at = '', options: DocumentEditingOptions = {}): EditorView {
  const doc = read(...blocks);
  const state = EditorState.create({
    doc,
    plugins: createDocumentEditing(documentSchema, options),
  });
  const view = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(TextSelection.create(doc, endOf(doc, at)))),
  });
  views.push(view);
  return view;
}

// Types the text a key at a time, as a writer would, through the plugins' text input handlers.
function type(view: EditorView, typed: string): void {
  for (const char of typed) {
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (handle) =>
      handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

function press(view: EditorView, key: string): boolean {
  const event = new KeyboardEvent('keydown', { key });
  return Boolean(view.someProp('handleKeyDown', (handle) => handle(view, event)));
}

// The body's blocks, each as its type and text, lists and quotes with their children.
function shape(doc: Node): unknown[] {
  const blocks: unknown[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) {
      const attrs = node.type.name === 'heading' ? `${String(node.attrs.level)}` : '';
      blocks.push(`${node.type.name}${attrs}:${node.textContent}`);
      return false;
    }
    if (!node.isBlock || node.type.name.startsWith('page') || node.type.name === 'doc') return true;
    blocks.push(node.type.name);
    return true;
  });
  return blocks;
}

// A document's text, its blocks run together.
const textOf = (doc: Node) => doc.textContent;

// Each text run of the first textblock with the names of its marks.
function runs(doc: Node): string[] {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.isText) {
      const marks = node.marks
        .map((mark) => mark.type.name)
        .filter((name) => name !== 'contributor');
      parts.push(marks.length ? `${marks.join('+')}(${node.text ?? ''})` : (node.text ?? ''));
    }
    return true;
  });
  return parts;
}

describe('typing shortcuts', () => {
  it('DOCE-EDITING-6.1 treats a marker after a long line of spaces as ordinary text', () => {
    const before = 'The end' + ' '.repeat(510);
    const view = viewOf([paragraph(before)], before);
    type(view, '- ');
    expect(shape(view.state.doc)).toEqual([`paragraph:${before}- `]);
  });

  it('DOCE-EDITING-6.3 keeps a fence typed in inline code literal on Enter', () => {
    const view = viewOf([paragraph()]);
    view.dispatch(view.state.tr.addStoredMark(documentSchema.mark('code')));
    type(view, '```');
    press(view, 'Enter');
    expect(shape(view.state.doc)).toEqual(['paragraph:```', 'paragraph:']);
  });

  it.each(['# ', '- ', '> ', '[x] ', '1. ', '``` ', '___'])(
    'DOCE-EDITING-6.1 DOCE-EDITING-6.3 keeps %s literal while typing inline code',
    (shortcut) => {
      const view = viewOf([paragraph()]);
      view.dispatch(view.state.tr.addStoredMark(documentSchema.mark('code')));
      type(view, shortcut);
      expect(shape(view.state.doc)).toEqual([`paragraph:${shortcut}`]);
      expect(runs(view.state.doc)).toEqual([`code(${shortcut})`]);
    },
  );

  it.each(['___', '``` ', '```'])(
    'DOCE-EDITING-6.4 keeps typing at the restored %s after taking back a block shortcut',
    (shortcut) => {
      const view = viewOf([paragraph(), paragraph('Following')]);
      type(view, shortcut);
      if (shortcut === '```') press(view, 'Enter');
      expect(press(view, 'Backspace')).toBe(true);
      type(view, 'next');
      expect(shape(view.state.doc)).toEqual([`paragraph:${shortcut}next`, 'paragraph:Following']);
    },
  );
  it('DOCE-EDITING-6.1 turns a paragraph into a heading of the level typed', () => {
    const view = viewOf([paragraph()]);
    type(view, '### Scope');
    expect(shape(view.state.doc)).toEqual(['heading3:Scope']);
  });

  it('DOCE-EDITING-6.1 keeps the element id and writer when a shortcut turns a paragraph into a heading', () => {
    const view = viewOf([{ ...paragraph(), attrs: { id: 'aaaa0001', author: 'ada' } }]);
    type(view, '# ');
    expect(findNode(view.state.doc, 'heading')?.attrs).toMatchObject({
      dataId: 'aaaa0001',
      dataAuthor: 'ada',
    });
  });

  it('DOCE-EDITING-6.1 wraps a paragraph in a list, a numbered list or a quote', () => {
    const bullets = viewOf([paragraph()]);
    type(bullets, '- First');
    expect(shape(bullets.state.doc)).toEqual(['bullet_list', 'list_item', 'paragraph:First']);

    const numbers = viewOf([paragraph()]);
    type(numbers, '3. Third');
    expect(shape(numbers.state.doc)).toEqual(['ordered_list', 'list_item', 'paragraph:Third']);
    expect(findNode(numbers.state.doc, 'ordered_list')?.attrs.order).toBe(3);

    const quote = viewOf([paragraph()]);
    type(quote, '> Said');
    expect(shape(quote.state.doc)).toEqual(['blockquote', 'paragraph:Said']);
  });

  it('DOCE-EDITING-6.1 DOCE-OBJECTS-2.3 makes a code block and a horizontal rule', () => {
    const code = viewOf([paragraph()]);
    type(code, '``` x');
    expect(shape(code.state.doc)).toEqual(['code_figure', 'code_caption:', 'code_block:x']);
    // The caret is in the code, after its empty caption.
    expect(code.state.selection.$from.parent.type.name).toBe('code_block');

    const rule = viewOf([paragraph('Above'), paragraph()]);
    type(rule, '---');
    expect(shape(rule.state.doc)).toEqual(['paragraph:Above', 'horizontal_rule', 'paragraph:']);
    type(rule, 'Below');
    expect(shape(rule.state.doc)).toEqual([
      'paragraph:Above',
      'horizontal_rule',
      'paragraph:Below',
    ]);
  });

  it('DOCE-EDITING-6.1 leaves a fence literal when conversion would erase a footnote', () => {
    const cited: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Body' },
        { type: 'footnote', attrs: { id: 'n1' }, content: [{ type: 'text', text: 'Note' }] },
      ],
    };
    const view = viewOf([cited], 'Body');
    const at = view.state.selection.$from.start();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    type(view, '``` ');
    expect(findNode(view.state.doc, 'paragraph')?.textContent).toBe('``` Body');
    expect(findNode(view.state.doc, 'footnote_reference')).toBeDefined();
    expect(findNode(view.state.doc, 'footnote_entry')?.textContent).toBe('Note');
  });

  it('DOCE-EDITING-6.1 keeps existing line breaks as newlines when typing a code fence', () => {
    const body: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'first' },
        { type: 'lineBreak' },
        { type: 'text', text: 'second' },
      ],
    };
    const view = viewOf([body], 'firstsecond');
    const at = view.state.selection.$from.start();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
    type(view, '``` ');
    expect(findNode(view.state.doc, 'code_block')?.textContent).toBe('first\nsecond');
  });

  it('DOCE-EDITING-6.1 DOCE-OBJECTS-2.3 makes a code block of a code fence ended by Enter, which Backspace takes back', () => {
    const view = viewOf([paragraph()]);
    type(view, '```');
    expect(press(view, 'Enter')).toBe(true);
    expect(shape(view.state.doc)).toEqual(['code_figure', 'code_caption:', 'code_block:']);
    expect(view.state.selection.$from.parent.type.name).toBe('code_block');
    expect(press(view, 'Backspace')).toBe(true);
    expect(shape(view.state.doc)).toEqual(['paragraph:```']);

    // Text after the fence is a paragraph's, which Enter splits.
    const named = viewOf([paragraph('```js')], '```js');
    press(named, 'Enter');
    expect(shape(named.state.doc)).toEqual(['paragraph:```js', 'paragraph:']);

    const off = viewOf([paragraph()], '', { typingRules: { blocks: false } });
    type(off, '```');
    press(off, 'Enter');
    expect(shape(off.state.doc)).toEqual(['paragraph:```', 'paragraph:']);
  });

  it('DOCE-EDITING-6.1 leaves a heading or code typed with a block mark as typed', () => {
    const heading = viewOf([{ type: 'heading', attrs: { level: 1 }, content: [] }]);
    type(heading, '- x');
    expect(shape(heading.state.doc)).toEqual(['heading1:- x']);

    const code = viewOf([{ type: 'code_block', content: [] }]);
    type(code, '# a **b** -- "c"');
    expect(shape(code.state.doc)).toEqual([
      'code_figure',
      'code_caption:',
      'code_block:# a **b** -- "c"',
    ]);
  });

  it('DOCE-EDITING-6.2 wraps delimited text in its mark once the closing delimiter is typed', () => {
    const view = viewOf([paragraph()]);
    type(view, 'a **b** *c* _d_ ~~e~~ `f`');
    expect(runs(view.state.doc)).toEqual([
      'a ',
      'strong(b)',
      ' ',
      'em(c)',
      ' ',
      'em(d)',
      ' ',
      'strike(e)',
      ' ',
      'code(f)',
    ]);
  });

  it('DOCE-EDITING-6.2 leaves the text typed after a closed mark without it', () => {
    const view = viewOf([paragraph()], '', { author: () => 'writer' });
    type(view, '**b** after');
    expect(runs(view.state.doc)).toEqual(['strong(b)', ' after']);
  });

  it('DOCE-EDITING-6.2 leaves snake_case words and spaced delimiters as typed', () => {
    const view = viewOf([paragraph()]);
    type(view, 'snake_case_name 2 * 3 * 4');
    expect(runs(view.state.doc)).toEqual(['snake_case_name 2 * 3 * 4']);
  });

  it('DOCE-EDITING-6.3 types quotes, dashes, the ellipsis, arrows and symbols', () => {
    const view = viewOf([paragraph()]);
    type(view, `"Hi" it's -- wait... -> <- <-> => (c) (tm) +- != <= >=`);
    expect(textOf(view.state.doc)).toBe('“Hi” it’s — wait… → ← ↔ ⇒ © ™ ± ≠ ≤ ≥');
  });

  it('DOCE-EDITING-6.2 preserves marks and inline objects inside a delimited run', () => {
    const block: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: '**A ' },
        {
          type: 'text',
          text: 'linked',
          marks: [{ type: 'link', attrs: { href: 'https://example.test/' } }],
        },
        { type: 'embed_inline', attrs: { kind: 'cell', source: 'one', text: '1' } },
        { type: 'text', text: ' B*' },
      ],
    };
    const view = viewOf([block], read(block).textContent);
    type(view, '*');
    expect(findNode(view.state.doc, 'embed_inline')?.marks.map((mark) => mark.type.name)).toContain(
      'strong',
    );
    const linked = findNode(view.state.doc, 'paragraph')?.child(1);
    expect(linked?.marks.map((mark) => mark.type.name)).toEqual(
      expect.arrayContaining(['strong', 'link']),
    );
    expect(textOf(view.state.doc)).not.toContain('*');
  });

  it('DOCE-EDITING-6.4 undoes a shortcut applied at composition end', async () => {
    const view = viewOf([paragraph('--')], '--');
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await vi.waitFor(() => expect(textOf(view.state.doc)).toBe('—'));
    expect(press(view, 'Backspace')).toBe(true);
    expect(textOf(view.state.doc)).toBe('--');
  });

  it('DOCE-EDITING-6.4 takes the last shortcut back on Backspace', () => {
    const view = viewOf([paragraph()]);
    type(view, '## ');
    expect(shape(view.state.doc)).toEqual(['heading2:']);
    expect(press(view, 'Backspace')).toBe(true);
    expect(shape(view.state.doc)).toEqual(['paragraph:## ']);

    const dash = viewOf([paragraph()]);
    type(dash, 'a--');
    press(dash, 'Backspace');
    expect(textOf(dash.state.doc)).toBe('a--');
  });

  it('DOCE-EDITING-6.5 runs only the groups the host leaves on', () => {
    const none = viewOf([paragraph()], '', { typingRules: false });
    type(none, '# a -- **b**');
    expect(shape(none.state.doc)).toEqual(['paragraph:# a -- **b**']);

    const typography = viewOf([paragraph()], '', { typingRules: { blocks: false, marks: false } });
    type(typography, '# a -- **b**');
    expect(shape(typography.state.doc)).toEqual(['paragraph:# a — **b**']);
  });

  it('DOCE-EDITING-6.6 gives the text as typed for a shortcut that cannot be kept', () => {
    const view = viewOf([paragraph('-')], '-');
    const before = view.state;
    const { from, to } = before.selection;
    let made = null as ReturnType<typeof createTypedAsWritten>;
    const dispatch = view.dispatch.bind(view);
    view.dispatch = (tr) => {
      made ??= createTypedAsWritten(tr, before);
      dispatch(tr);
    };
    view.someProp('handleTextInput', (handle) =>
      handle(view, from, to, ' ', () => before.tr.insertText(' ', from, to)),
    );
    expect(shape(view.state.doc)).toEqual(['bullet_list', 'list_item', 'paragraph:']);
    expect(made).not.toBeNull();
    const typed = before.apply(made ?? before.tr);
    expect(shape(typed.doc)).toEqual(['paragraph:- ']);
    expect(createTypedAsWritten(before.tr.insertText('x', from), before)).toBeNull();
    // The writer's own text, typed as written, is what a suggestion records.
    const suggested = suggestTransaction(made ?? before.tr, before, { author: 'writer' });
    expect(suggested && textOf(before.apply(suggested).doc)).toBe('- ');
  });
});
