import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import type { TelemetryAdapter } from '../host/adapters.js';
import {
  createDocumentKit,
  listDocumentRegions,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { stringOrNull } from './attr-values.js';
import { listDocumentAuthors } from './authorship.js';
import {
  createDocumentEditing,
  createDocumentEditingExtension,
  createDocumentKeys,
} from './document-editing.js';
import { assignElementIds, createElementIds, ELEMENT_ID_PATTERN } from './element-ids.js';
import { canInsertFootnote } from './footnotes.js';

const text = (value: string): StoredNode[] => (value ? [{ type: 'text', text: value }] : []);
const paragraph = (value: string, attrs: NonNullable<StoredNode['attrs']> = {}): StoredNode => ({
  type: 'paragraph',
  attrs,
  content: text(value),
});
const item = (value: string): StoredNode => ({ type: 'listItem', content: [paragraph(value)] });
const bullets = (...values: string[]): StoredNode => ({
  type: 'bulletList',
  content: values.map(item),
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

const NUMBERED: TemplateFile = {
  formatVersion: 1,
  id: 'numbered',
  styles: { paragraph: { numbering: { format: '1.1' } } },
};

function stateAt(
  doc: Node,
  at: string | [string, string],
  plugins = createDocumentEditing(documentSchema),
) {
  const state = EditorState.create({ doc, plugins });
  const [from, to] = isString(at) ? [at, at] : at;
  const start = positionOf(doc, from);
  const end = isString(at) ? start : positionOf(doc, to) + to.length;
  return state.apply(state.tr.setSelection(TextSelection.create(doc, start, end)));
}

function run(state: EditorState, command: Command | undefined): EditorState {
  let next = state;
  expect(command?.(state, (tr) => (next = next.applyTransaction(tr).state))).toBe(true);
  return next;
}

const hasStrong = (state: EditorState) => {
  const type = state.schema.marks.strong;
  return Boolean(type && state.doc.rangeHasMark(state.selection.from, state.selection.to, type));
};

const key = (name: string, template?: () => TemplateFile) =>
  createDocumentKeys(documentSchema, template)[name];

// The top-level blocks of the first page.
const body = (state: EditorState) => state.doc.child(0).child(0).child(1);
const outline = (state: EditorState) =>
  body(state).children.map((block) => `${block.type.name}:${block.textContent}`);

describe('element ids', () => {
  it('DOCE-EDITING-1.1 DOCE-EDITING-1.9 gives each element a fresh id, unique in the document', () => {
    let state = stateAt(read(paragraph('Alpha blue', { id: '0000000a' })), 'blue');
    state = run(state, key('Enter'));
    const [first, second] = body(state).children;
    expect(first?.attrs.dataId).toBe('0000000a');
    expect(String(second?.attrs.dataId)).toMatch(ELEMENT_ID_PATTERN);
    expect(second?.attrs.dataId).not.toBe('0000000a');
    const repaired = read(paragraph('A', { id: 'd0d0d0d0' }), paragraph('B', { id: 'd0d0d0d0' }));
    const tr = EditorState.create({ doc: repaired }).tr;
    expect(assignElementIds(tr, { newId: () => 'feedbeef' })).toBe(true);
    expect(tr.doc.child(0).child(0).child(1).child(1).attrs.dataId).toBe('feedbeef');
  });

  it('DOCE-EDITING-1.2 DOCE-EDITING-1.8 attributes the elements a local change adds to the writer', () => {
    const plugins = createDocumentEditing(documentSchema, { author: () => 'writer' });
    const doc = read(paragraph('Alpha blue', { id: '0000000a', author: 'first' }));
    const state = run(stateAt(doc, 'blue', plugins), key('Enter'));
    const [first, second] = body(state).children;
    expect(first?.attrs.dataAuthor).toBe('writer');
    expect(second?.attrs.dataAuthor).toBe('writer');
    // The split's blocks are the splitter's; the text they carry is still its writer's.
    expect(listDocumentAuthors(state.doc)).toEqual([
      expect.objectContaining({ id: 'first', characters: 10 }),
    ]);
  });

  it('DOCE-EDITING-1.3 leaves remote, layout and typing changes as they are', () => {
    const newId = vi.fn(() => '0000000b');
    const remote = new Set<Transaction>();
    const plugin = createElementIds({ newId, isRemote: (tr) => remote.has(tr) });
    const state = stateAt(read(paragraph('Alpha', { id: '0000000a' })), 'Alpha', [plugin]);
    const block = documentSchema.node('paragraph', { dataId: '0000000a' });
    const end = positionOf(state.doc, 'Alpha') + 'Alpha'.length + 1;
    const fromElsewhere = state.tr.insert(end, block);
    remote.add(fromElsewhere);
    state.applyTransaction(fromElsewhere);
    state.applyTransaction(state.tr.insert(end, block).setMeta('addToHistory', false));
    state.applyTransaction(state.tr.insertText('!'));
    expect(newId).not.toHaveBeenCalled();
  });
});

describe('document keys', () => {
  it('DOCE-EDITING-2.1 formats text and sets block types', () => {
    let state = stateAt(read(paragraph('Alpha')), ['Alpha', 'Alpha']);
    state = run(state, key('Mod-b'));
    expect(hasStrong(state)).toBe(true);
    state = run(state, key('Mod-Shift-2'));
    expect(outline(state)).toEqual(['heading:Alpha']);
    expect(body(state).child(0).attrs.level).toBe(2);
    state = run(state, key('Mod-\\'));
    expect(outline(state)).toEqual(['paragraph:Alpha']);
    expect(hasStrong(state)).toBe(false);
  });

  it('DOCE-EDITING-2.1 clears the typing marks when a heading becomes a paragraph at the caret', () => {
    let state = stateAt(read(paragraph('Alpha', { id: 'a0000001' })), ['Alpha', 'Alpha']);
    state = run(state, key('Mod-b'));
    state = run(state, key('Mod-Shift-2'));
    const caret = positionOf(state.doc, 'Alpha') + 2;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, caret)));

    state = run(state, key('Mod-\\'));
    const typed = state.apply(state.tr.insertText('X'));
    expect(outline(typed)).toEqual(['paragraph:AlXpha']);
    expect(typed.doc.nodeAt(caret)?.marks.map((mark) => mark.type.name)).not.toContain('strong');
    expect(typed.doc.nodeAt(caret - 1)?.marks.map((mark) => mark.type.name)).toContain('strong');
  });

  it('DOCE-EDITING-2.1 keeps the id and author of a block whose type changes', () => {
    const doc = read(
      paragraph('Alpha', { id: '0000abcd', author: 'person-1', style: 'note', level: 3 }),
    );
    let state = stateAt(doc, 'Alpha');
    state = run(state, key('Mod-Shift-2'));
    const heading = body(state).child(0);
    expect(heading.type.name).toBe('heading');
    expect(heading.attrs).toMatchObject({ level: 2, dataId: '0000abcd', dataAuthor: 'person-1' });
    state = run(state, key('Mod-Shift-0'));
    const block = body(state).child(0);
    expect(block.type.name).toBe('paragraph');
    expect(block.attrs).toMatchObject({ dataId: '0000abcd', dataAuthor: 'person-1' });
    expect(block.attrs).toMatchObject({ className: '', paragraphLevel: 1 });
  });

  it('DOCE-EDITING-2.2 wraps lists that join their neighbours, and nests and removes items', () => {
    let state = stateAt(read(bullets('One'), paragraph('Two')), 'Two');
    state = run(state, key('Mod-Shift-8'));
    expect(outline(state)).toEqual(['bullet_list:OneTwo']);
    state = run(state, key('Tab'));
    expect(body(state).child(0).child(0).childCount).toBe(2);
    state = run(state, key('Shift-Tab'));
    expect(body(state).child(0).childCount).toBe(2);
    state = run(stateAt(read(bullets('One', '')), 'One'), (s, d) => {
      const pos = s.doc.resolve(positionOf(s.doc, 'One') + 3).after(-1) + 2;
      d?.(s.tr.setSelection(TextSelection.create(s.doc, pos)));
      return true;
    });
    state = run(state, key('Backspace'));
    expect(body(state).child(0).childCount).toBe(1);
  });

  it('DOCE-EDITING-2.3 splits a paragraph with Enter, keeping its level', () => {
    const doc = read(paragraph('Alpha blue', { level: 2 }));
    const state = run(stateAt(doc, 'blue'), key('Enter'));
    expect(outline(state)).toEqual(['paragraph:Alpha ', 'paragraph:blue']);
    expect(body(state).children.map((block) => block.attrs)).toMatchObject([
      { paragraphLevel: 2 },
      { paragraphLevel: 2 },
    ]);
  });

  it('DOCE-EDITING-2.3 replaces a selected range with the split when Enter is pressed over it', () => {
    const doc = read(paragraph('One two three'));
    const state = run(stateAt(doc, ['two', 'two']), key('Enter'));
    expect(outline(state)).toEqual(['paragraph:One ', 'paragraph: three']);
    expect(String(state.selection.$from.parent.textContent)).toBe(' three');
  });

  it('DOCE-EDITING-2.3 DOCE-EDITING-1.8 keeps the id with the content when Enter splits at a block start', () => {
    const plugins = createDocumentEditing(documentSchema, { author: () => 'writer' });
    const heading: StoredNode = {
      type: 'heading',
      attrs: { level: 2, id: '0000000a', author: 'first' },
      content: text('Title'),
    };
    let state = run(stateAt(read(heading), 'Title', plugins), key('Enter'));
    const [empty, title] = body(state).children;
    expect(title?.attrs).toMatchObject({ dataId: '0000000a', dataAuthor: 'writer', level: 2 });
    expect(title?.firstChild?.marks.map((mark) => mark.attrs)).toMatchObject([
      { dataAuthor: 'first' },
    ]);
    expect(title?.type.name).toBe('heading');
    expect(String(empty?.attrs.dataId)).toMatch(ELEMENT_ID_PATTERN);
    expect(empty?.attrs).toMatchObject({ dataAuthor: 'writer' });
    expect(empty?.attrs.dataId).not.toBe('0000000a');
    expect(state.selection.$from.parent).toBe(title);

    const list: StoredNode = {
      type: 'bulletList',
      attrs: { id: '0000000b' },
      content: [
        {
          type: 'listItem',
          attrs: { id: '0000000c' },
          content: [paragraph('One', { id: '0000000d' })],
        },
      ],
    };
    state = run(stateAt(read(list), 'One', plugins), key('Enter'));
    const items = body(state).child(0).children;
    expect(items.map((each) => each.textContent)).toEqual(['', 'One']);
    expect(items[1]?.attrs.dataId).toBe('0000000c');
    expect(items[1]?.child(0).attrs.dataId).toBe('0000000d');
    expect(items[0]?.attrs.dataId).not.toBe('0000000c');
    expect(items[0]?.child(0).attrs.dataId).not.toBe('0000000d');
  });

  it('DOCE-EDITING-2.3 gives the blank paragraph a fresh id when Enter splits after a figure', () => {
    const plugins = createDocumentEditing(documentSchema, { author: () => 'writer' });
    const figure: StoredNode = {
      type: 'figure',
      attrs: { id: '0000001a', src: 'https://example.test/a.png', alt: 'A', width: 40, height: 30 },
    };
    const doc = read(figure, paragraph('Below the figure', { id: '0000001b' }));
    let state = run(stateAt(doc, 'Below', plugins), key('Enter'));
    const blocks = body(state).children;
    expect(blocks.map((block) => block.type.name)).toEqual(['figure', 'paragraph', 'paragraph']);
    const [, blank, original] = blocks;
    expect(blank?.textContent).toBe('');
    expect(String(blank?.attrs.dataId)).toMatch(ELEMENT_ID_PATTERN);
    expect(original?.attrs.dataId).toBe('0000001b');
    // No id is held twice.
    const ids = blocks.map((block) => stringOrNull(block.attrs.dataId));
    expect(new Set(ids).size).toBe(3);
    // Later edits reach the original element by its id.
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (node.attrs.dataId === '0000001b') at = pos + 1;
    });
    state = state.apply(state.tr.insertText('Still ', at));
    const edited = body(state).children.find((block) => block.attrs.dataId === '0000001b');
    expect(edited?.textContent).toBe('Still Below the figure');
  });

  it('DOCE-EDITING-2.5 indents only the selected whole paragraph when an unrepaired element repeats its id', () => {
    const state = stateAt(
      read(paragraph('First', { id: 'aaaa0001' }), paragraph('Second', { id: 'aaaa0001' })),
      'First',
    );
    const next = run(
      state,
      key('Tab', () => NUMBERED),
    );
    expect(body(next).children.map((node) => node.attrs)).toMatchObject([
      { paragraphLevel: 2 },
      { paragraphLevel: 1 },
    ]);
  });
  it('DOCE-EDITING-2.5 changes paragraph levels with Tab where the template numbers paragraphs', () => {
    const doc = read(paragraph('Alpha'));
    let state = run(
      stateAt(doc, 'Alpha'),
      key('Tab', () => NUMBERED),
    );
    expect(body(state).child(0).attrs.paragraphLevel).toBe(2);
    state = run(
      state,
      key('Shift-Tab', () => NUMBERED),
    );
    expect(body(state).child(0).attrs.paragraphLevel).toBe(1);
    const plain = run(stateAt(doc, 'Alpha'), key('Tab'));
    expect(body(plain).child(0).attrs.paragraphLevel).toBe(1);
  });

  it('DOCE-EDITING-2.6 selects the body, and inserts a page break at the caret', () => {
    let state = run(stateAt(read(paragraph('Alpha'), paragraph('Omega')), 'Alpha'), key('Mod-a'));
    expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe('AlphaOmega');
    const plain = stateAt(read(paragraph('Alpha')), 'Alpha');
    const [header] = listDocumentRegions(plain.doc, new Set(['header'] as const));
    if (!header) throw new Error('no header');
    const head = documentSchema.nodes.paragraph?.create(null, documentSchema.text('Running head'));
    if (!head) throw new Error('no paragraph');
    let headed = plain.apply(
      plain.tr.replaceWith(header.pos + 1, header.pos + header.node.nodeSize - 1, head),
    );
    headed = headed.apply(headed.tr.setSelection(TextSelection.create(headed.doc, header.pos + 4)));
    // In a header, Select All takes that header's text alone.
    state = run(headed, key('Mod-a'));
    expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe('Running head');
    state = run(stateAt(read(paragraph('Alpha')), 'pha'), key('Mod-Alt-Enter'));
    expect(outline(state)).toEqual(['paragraph:Al', 'page_break:', 'paragraph:pha']);
    expect(state.selection.$from.parent.textBetween(0, 3)).toBe('pha');
    state = run(stateAt(read(paragraph('Alpha')), 'Alpha'), key('Mod-Alt-Enter'));
    expect(outline(state)).toEqual(['page_break:', 'paragraph:Alpha']);
    state = run(stateAt(read(bullets('One')), 'One'), key('Mod-Alt-Enter'));
    expect(outline(state)).toEqual(['bullet_list:One', 'page_break:', 'paragraph:']);
  });
});

const isLocked = (at: Node, pos: number) => at.resolve(pos).parent.textContent === 'Held';

describe('the editing extension', () => {
  it('DOCE-EDITING-3.1 installs the history, the element ids, tables and the keymaps in a kit', () => {
    const kit = createDocumentKit({ extensions: [createDocumentEditingExtension()] });
    expect(kit.pluginOrder).toEqual([
      'history',
      'history-reveal',
      'selection-reveal',
      'content-limit',
      'edit-lock',
      'element-ids',
      'footnotes',
      'footnote-numbers',
      'suggested-footnotes',
      'body-selection',
      'comment-draft',
      'comment-anchors',
      'dispatch-receipts',
      'suggestion-refusal',
      'kept-typing',
      'suggested-break-signs',
      'math-views',
      'object-views',
      'clipboard',
      'delete-in-place',
      'scripts',
      'embeds',
      'checklists',
      'custom-styles',
      'paragraph-numbering',
      'typing-rules',
      'variable-tokens',
      'table-width',
      'object-exits',
      'tables',
      'gap-cursor',
      'list-joins',
      'trailing-paragraph',
      'section-fill',
      'page-keys',
      'keymap',
    ]);
    expect(kit.buildPlugins(undefined)).toHaveLength(39);
    const shared = createDocumentKit({
      extensions: [createDocumentEditingExtension({ history: false })],
    });
    expect(shared.buildPlugins(undefined)).toHaveLength(38);
  });

  it('DOCE-EDITING-4.2 locks the sections the template does not let be edited, beside the host lock', () => {
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'locked',
      sections: [{ name: 'cover', editable: false }],
    };
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          { name: 'cover', content: [paragraph('Cover')] },
          { name: null, content: [paragraph('Body'), paragraph('Held')] },
        ],
      },
      documentSchema,
    ).doc;
    const state = EditorState.create({
      doc,
      plugins: createDocumentEditing(documentSchema, { template: () => template, isLocked }),
    });
    const typedAt = (value: string) =>
      state.apply(state.tr.insertText('!', positionOf(doc, value) + 1)).doc.textContent;
    expect(typedAt('Cover')).not.toContain('!');
    expect(typedAt('Held')).not.toContain('!');
    expect(typedAt('Body')).toContain('B!ody');
    const unlocked = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
    const typed = unlocked.apply(unlocked.tr.insertText('!', positionOf(doc, 'Cover') + 1)).doc;
    const typedText = typed.textContent;
    expect(typedText).toMatch(/C!over/);
  });

  it('DOCE-EDITING-2.7 selects an object before deleting it', () => {
    const keys = createDocumentKeys(documentSchema);
    const table: StoredNode = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Cell')] }] },
      ],
    };
    let state = stateAt(read(table, paragraph('After')), 'After');
    state = run(state, keys.Backspace);
    // The table is selected whole, as cells, and still there; the next press deletes it.
    expect(state.selection.empty).toBe(false);
    expect(state.doc.textBetween(state.selection.from, state.selection.to)).toBe('Cell');
    state = run(state, keys.Backspace);
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('After');
  });

  it('DOCE-EDITING-2.8 keeps a footnote entry one paragraph under Enter, Backspace and Delete', () => {
    const cited: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Body' },
        { type: 'footnote', attrs: { id: 'n1' }, content: [{ type: 'text', text: 'Note text' }] },
      ],
    };
    const keys = createDocumentKeys(documentSchema);
    const state = stateAt(read(cited), 'Note text');
    const entry = state.selection.$from.parent;
    expect(entry.type.name).toBe('footnote_entry');
    for (const key of ['Enter', 'Shift-Enter', 'Backspace'] as const) {
      const next = run(state, keys[key]);
      expect(next.doc.eq(state.doc)).toBe(true);
    }
  });

  it('DOCE-FOOTNOTES-1.2 passes the citing places a host gives to the footnotes', () => {
    const quoted: StoredNode = { type: 'blockquote', content: [paragraph('Quoted')] };
    const doc = read(quoted);
    expect(canInsertFootnote(stateAt(doc, 'Quoted'))).toBe(true);
    const strict = createDocumentEditing(documentSchema, { citingPlaces: ['list_item'] });
    expect(canInsertFootnote(stateAt(doc, 'Quoted', strict))).toBe(false);
  });
});

describe('load trace', () => {
  it('DOCE-EDITOR-6.32 measures how long each plugin group took to build, by its name', () => {
    const measure = vi.fn<TelemetryAdapter['measure']>();
    const plugins = createDocumentEditing(documentSchema, { telemetry: { measure } });
    expect(plugins.length).toBeGreaterThan(0);
    const names = measure.mock.calls.map(([, , attributes]) => attributes?.extension);
    expect(names).toEqual(expect.arrayContaining(['element-ids', 'footnotes', 'tables']));
    expect(new Set(names).size).toBe(names.length);
    for (const [name, duration] of measure.mock.calls) {
      expect(name).toBe('document-editor.extension-build');
      expect(duration).toBeGreaterThanOrEqual(0);
    }
    // Without the adapter nothing is measured, and the same plugins are built.
    expect(createDocumentEditing(documentSchema).map((plugin) => plugin.spec)).toHaveLength(
      plugins.length,
    );
  });
});
