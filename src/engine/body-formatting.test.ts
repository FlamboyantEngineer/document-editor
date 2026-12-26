import { toggleMark } from 'prosemirror-commands';
import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { BASE_TEMPLATE, listDocumentRegions } from '../model/index.js';
import { setTextblockType } from './block-type.js';
import { isInChecklist, toggleChecklist } from './checklists.js';
import { insertCodeBlock } from './code-commands.js';
import { setCustomStyle } from './custom-styles.js';
import {
  changeParagraphLevel,
  clearFormatting,
  selectBody,
  wrapInListAndJoin,
} from './editing-commands.js';
import { insertCharacter, insertMath, linkAt, setLink } from './object-commands.js';
import { suggestTransaction } from './suggestions.js';

function run(state: EditorState, command: Command) {
  let next = state;
  expect(
    command(state, (tr) => {
      next = state.apply(tr);
    }),
  ).toBe(true);
  return next;
}

function selected(doc = documentWithRegions('First', 'Last')) {
  const [first] = listDocumentRegions(doc, new Set(['content']));
  if (!first) throw new Error('No body');
  return run(
    EditorState.create({ doc, selection: TextSelection.create(doc, first.pos + 2) }),
    selectBody,
  );
}

const bodies = (state: EditorState) =>
  listDocumentRegions(state.doc, new Set(['content'])).map((region) => region.node.child(0));
const chrome = (state: EditorState) =>
  listDocumentRegions(state.doc, new Set(['header', 'footer', 'footnotes'])).map(
    (region) => region.node,
  );

describe('DOCE-EDITING-2.6 formatting selected page bodies', () => {
  it('DOCE-EDITING-2.1 formats every body’s text and headings and clears only their formatting', () => {
    const start = selected();
    const strong = documentSchema.marks.strong;
    const heading = documentSchema.nodes.heading;
    if (!strong || !heading) throw new Error('Missing format');
    const bold = run(start, toggleMark(strong));
    expect(bodies(bold).map((node) => node.child(0).marks.map((mark) => mark.type.name))).toEqual([
      ['strong'],
      ['strong'],
    ]);
    const headings = run(bold, setTextblockType(heading, { level: 2 }));
    expect(bodies(headings).map((node) => node.type.name)).toEqual(['heading', 'heading']);
    const plain = run(headings, clearFormatting);
    expect(plain.doc.eq(start.doc)).toBe(true);
    for (const state of [bold, headings, plain]) expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-EDITING-2.1 DOCE-OBJECTS-1.6 updates links, paragraph levels and custom styles in both bodies', () => {
    const start = selected();
    const href = 'https://example.org/';
    const linked = run(start, setLink(href));
    expect(linkAt(linked)).toBe(href);
    expect(bodies(linked).map((node) => node.child(0).marks[0]?.attrs)).toMatchObject([
      { href },
      { href },
    ]);
    expect(run(linked, setLink('')).doc.eq(start.doc)).toBe(true);
    const custom = run(start, setCustomStyle('highlight'));
    expect(bodies(custom).map((node) => node.attrs)).toMatchObject([
      { className: 'highlight' },
      { className: 'highlight' },
    ]);
    const level = run(
      custom,
      changeParagraphLevel(1, () => ({
        ...BASE_TEMPLATE,
        styles: { paragraph: { numbering: { format: '1.1' } } },
      })),
    );
    expect(bodies(level).map((node) => node.attrs)).toMatchObject([
      { paragraphLevel: 2 },
      { paragraphLevel: 2 },
    ]);
    expect(chrome(level)).toEqual(chrome(start));
  });

  it('suggests formatting in each selected body, leaving the regions around it alone', () => {
    const start = selected();
    const strong = documentSchema.marks.strong;
    if (!strong) throw new Error('Missing bold');
    let state = start;
    let nextId = 0;
    toggleMark(strong)(start, (tr) => {
      const suggested = suggestTransaction(tr, start, {
        author: 'Writer',
        newId: () => String(++nextId),
      });
      if (!suggested) throw new Error('Formatting suggestion refused');
      state = start.apply(suggested);
    });
    for (const block of bodies(state)) {
      expect(block.child(0).marks.map((mark) => mark.type.name)).toEqual(
        expect.arrayContaining(['strong', 'format_change']),
      );
    }
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-OBJECTS-1.5 types a picked symbol in place of the selected bodies', () => {
    const start = selected();
    const state = run(start, insertCharacter('Ω'));
    expect(bodies(state).map((node) => node.textContent)).toEqual(['Ω', '']);
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-OBJECTS-1.5 keeps a selected paragraph’s formatting on a picked symbol', () => {
    const strong = documentSchema.marks.strong;
    if (!strong) throw new Error('Missing bold');
    const start = run(selected(documentWithRegions('First')), toggleMark(strong));
    const state = run(start, insertCharacter('Ω'));
    expect(
      bodies(state)[0]
        ?.child(0)
        .marks.map((mark) => mark.type.name),
    ).toEqual(['strong']);
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-OBJECTS-1.3 selects the new inline math after replacing all body text with it', () => {
    const start = selected();
    const state = run(start, insertMath('x^2'));
    expect(bodies(state).map((node) => node.textContent)).toEqual(['x^2', '']);
    expect(state.selection).toBeInstanceOf(NodeSelection);
    expect(expectInstance(state.selection, NodeSelection).node.type.name).toBe('math_inline');
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-OBJECTS-1.1 turns selected body text into one code block without taking page chrome', () => {
    const start = selected();
    const state = run(start, insertCodeBlock());
    expect(bodies(state).map((node) => [node.type.name, node.textContent])).toEqual([
      ['code_figure', 'First\nLast'],
      ['paragraph', ''],
    ]);
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('DOCE-EDITING-7.1 wraps each selected body in its own list, including checklists', () => {
    const start = selected();
    const bullets = documentSchema.nodes.bullet_list;
    if (!bullets) throw new Error('Missing list');
    for (const check of [true, false]) {
      const after = run(start, check ? toggleChecklist(bullets) : wrapInListAndJoin(bullets));
      expect(bodies(after).map((node) => node.type.name)).toEqual(['bullet_list', 'bullet_list']);
      expect(bodies(after).map((node) => node.child(0).attrs)).toMatchObject(
        check ? [{ checked: false }, { checked: false }] : [{ checked: null }, { checked: null }],
      );
      expect(chrome(after)).toEqual(chrome(start));
      if (check) {
        expect(isInChecklist(after)).toBe(true);
        const plain = run(after, toggleChecklist(bullets));
        expect(bodies(plain).map((node) => node.child(0).attrs)).toMatchObject([
          { checked: null },
          { checked: null },
        ]);
        expect(chrome(plain)).toEqual(chrome(start));
      }
    }
  });

  it('DOCE-EDITING-7.1 keeps checked items and wraps plain blocks when the selected bodies have mixed lists', () => {
    const start = selected();
    const bullets = documentSchema.nodes.bullet_list;
    const [first] = start.selection.ranges;
    if (!first || !bullets) throw new Error('Missing body or list');
    const item = documentSchema.node('list_item', { checked: true }, first.$from.parent.child(0));
    const mixed = start.apply(
      start.tr.replaceWith(first.$from.pos, first.$to.pos, bullets.create(null, item)),
    );
    const next = run(mixed, toggleChecklist(bullets));
    expect(bodies(next).map((node) => node.child(0).attrs)).toMatchObject([
      { checked: true },
      { checked: false },
    ]);
    expect(chrome(next)).toEqual(chrome(start));
  });

  it('leaves every body alone when a selected block cannot make a list item', () => {
    const start = selected();
    const bullets = documentSchema.nodes.bullet_list;
    const [first] = start.selection.ranges;
    if (!first || !bullets) throw new Error('Missing body or list');
    const atom = start.apply(
      start.tr.replaceWith(first.$from.pos, first.$to.pos, documentSchema.node('horizontal_rule')),
    );
    const command = wrapInListAndJoin(bullets);
    expect(command(atom)).toBe(false);
    expect(
      command(atom, () => {
        throw new Error('Dispatched a partial list conversion');
      }),
    ).toBe(false);
  });
});
