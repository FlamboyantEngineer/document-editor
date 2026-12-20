import { EditorState, TextSelection } from 'prosemirror-state';
import { ReplaceAroundStep } from 'prosemirror-transform';
import { describe, expect, it, vi } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { createDocumentSchema, type IdentityAttribute } from '../model/index.js';
import { setTextblockType } from './block-type.js';
import { listSuggestions } from './suggestion-decisions.js';
import { writerChange } from './writer-change.js';

const REVIEW: IdentityAttribute = { name: 'review', dom: 'data-review', onCopy: 'clear' };

describe('setTextblockType', () => {
  it('DOCE-EDITING-2.1 keeps a heading identity attributes, the host ones too, across a level change', () => {
    const schema = createDocumentSchema({ schema: { identityAttributes: [REVIEW] } });
    const doc = parseMarkup(
      '<h2 data-id="aaaa0001" data-au="ada" data-review="done" class="custom">Title</h2>',
      schema,
    );
    const heading = schema.nodes.heading;
    if (!heading) throw new Error('No heading type');
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 2) });
    let next = state;
    setTextblockType(heading, { level: 3 })(state, (tr) => {
      next = state.apply(tr);
    });
    expect(next.doc.firstChild?.attrs).toMatchObject({
      level: 3,
      dataId: 'aaaa0001',
      dataAuthor: 'ada',
      review: 'done',
    });
  });

  it('DOCE-EDITING-2.1 restyles every paragraph and heading in the selection, and leaves a code block be', () => {
    const doc = parseMarkup(
      '<p data-id="aaaa0001">One</p><pre data-id="aaaa0002"><code>x = 1</code></pre><h3 data-id="aaaa0003">Two</h3>',
    );
    const heading = doc.type.schema.nodes.heading;
    if (!heading) throw new Error('No heading type');
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 2, doc.content.size - 2),
    });
    let next = state;
    expect(
      setTextblockType(heading, { level: 2 })(state, (tr) => {
        next = state.apply(tr);
      }),
    ).toBe(true);
    const blocks: [string, unknown, unknown][] = [];
    next.doc.forEach((node) => {
      // A code block is held after its caption, which is no paragraph or heading to restyle.
      const block = node.type.name === 'code_figure' ? (node.lastChild ?? node) : node;
      blocks.push([block.type.name, block.attrs.level, block.attrs.dataId]);
    });
    expect(blocks).toEqual([
      ['heading', 2, 'aaaa0001'],
      ['code_block', undefined, 'aaaa0002'],
      ['heading', 2, 'aaaa0003'],
    ]);
    // A selection of only a code block has nothing to restyle.
    const code = EditorState.create({ doc, selection: TextSelection.create(doc, 10) });
    expect(setTextblockType(heading, { level: 2 })(code)).toBe(false);
  });

  it('DOCE-EDITING-2.1 answers whether it applies without changing the document, and refuses a block of that style already', () => {
    const doc = parseMarkup('<p data-id="aaaa0001">One</p><h2 data-id="aaaa0002">Two</h2>');
    const heading = doc.type.schema.nodes.heading;
    if (!heading) throw new Error('No heading type');
    const paragraph = EditorState.create({ doc, selection: TextSelection.create(doc, 2) });
    expect(setTextblockType(heading, { level: 2 })(paragraph)).toBe(true);
    const second = doc.firstChild?.nodeSize ?? 0;
    const styled = EditorState.create({ doc, selection: TextSelection.create(doc, second + 2) });
    const dispatch = vi.fn();
    expect(setTextblockType(heading, { level: 2 })(styled, dispatch)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
    expect(setTextblockType(heading, { level: 3 })(styled)).toBe(true);
  });

  it('DOCE-EDITING-2.1 leaves a block its container takes no heading in', () => {
    const doc = parseMarkup('<ul><li><p data-id="aaaa0001">Item</p></li></ul>');
    const heading = doc.type.schema.nodes.heading;
    if (!heading) throw new Error('No heading type');
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 4) });
    expect(state.selection.$from.parent.type.name).toBe('paragraph');
    expect(setTextblockType(heading, { level: 2 })(state)).toBe(false);
  });

  it('DOCE-SUGGESTIONS-3.8 suggests a heading over many blocks mapping each block’s step once', () => {
    const lines = Array.from(
      { length: 50 },
      (_, index) => `<p data-id="b${String(index).padStart(7, '0')}">Line ${String(index)}</p>`,
    );
    const doc = parseMarkup(lines.join(''));
    const heading = doc.type.schema.nodes.heading;
    if (!heading) throw new Error('No heading type');
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, doc.content.size - 1),
    });
    const mapped = vi.spyOn(ReplaceAroundStep.prototype, 'map');
    let next = state;
    setTextblockType(heading, { level: 2 })(state, (tr) => {
      mapped.mockClear();
      next = state.apply(
        writerChange(tr, state, { suggesting: true, author: 'ada', decides: true }),
      );
    });
    expect(mapped).toHaveBeenCalledTimes(50);
    mapped.mockRestore();
    const kinds: string[] = [];
    next.doc.forEach((node) => kinds.push(`${node.type.name} ${String(node.attrs.dataId)}`));
    expect(kinds).toEqual(lines.map((_, index) => `heading b${String(index).padStart(7, '0')}`));
    expect(listSuggestions(next.doc)).toHaveLength(50);
  });
});
