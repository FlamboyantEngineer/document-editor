import { deleteSelection, joinBackward, joinForward, lift, splitBlock } from 'prosemirror-commands';
import { history, undo } from 'prosemirror-history';
import type { Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode, writeDocumentFile } from '../model/index.js';
import { isFields, isString } from '../utils/value-guards.js';
import { stringOrNull } from './attr-values.js';
import { createDocumentKeys } from './document-editing.js';
import {
  acceptAllSuggestions,
  acceptSuggestion,
  decideSuggestions,
  findSuggestionAuthor,
  getSuggestionDecision,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
} from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';
import { markSystemChange } from './transaction-kind.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;
// A stored document read with what the format refuses kept, as a suggestion naming no writer or
// with no id of its own (DOCE-FORMAT-1.4, 1.5).
const readKept = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema, {
    unknown: 'keep',
  }).doc;

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

function textNode(doc: Node, value: string): Node | null {
  let found: Node | null = null;
  doc.descendants((node) => {
    if (node.isText && node.text === value) found = node;
    return found === null;
  });
  return found;
}

function select(state: EditorState, from: number, to = from) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

let ids = 0;

// Runs a command in suggest mode: its transaction rewritten as a suggestion by `writer`.
function suggest(state: EditorState, command: Command, author = 'writer'): EditorState | null {
  let next: EditorState | null = state;
  command(state, (tr) => {
    const rewritten = suggestTransaction(tr, state, {
      author,
      newId: () => (ids += 1).toString(16).padStart(8, '0'),
    });
    next = rewritten ? state.apply(rewritten) : null;
  });
  return next;
}

const typing =
  (text: string): Command =>
  (state, dispatch) => {
    dispatch?.(state.tr.insertText(text));
    return true;
  };

const backspace: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty) return deleteSelection(state, dispatch);
  dispatch?.(state.tr.delete($from.pos - 1, $from.pos));
  return true;
};

// Each block's text with suggested insertions as [+text] and deletions as [-text], a block
// suggested whole led by its kind, and one after a suggested paragraph break by ¶+ or ¶-.
function markup(doc: Node): string[] {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock) return true;
    let text = '';
    node.forEach((child) => {
      const marks = new Set(child.marks.map((mark) => mark.type.name));
      const value = child.text ?? '';
      if (marks.has('deletion')) text += `[-${value}]`;
      else if (marks.has('insertion')) text += `[+${value}]`;
      else text += value;
    });
    const kind = stringOrNull(node.attrs.suggestionSplitKind);
    const pending: unknown = node.attrs.suggestionBreak;
    const change = isFields(pending) ? pending.change : null;
    const lead = change ? (change === 'insert' ? '¶+' : '¶-') : kind;
    blocks.push(lead ? `${lead}:${text}` : text);
    return false;
  });
  return blocks;
}

function decide(state: EditorState | null, command: Command): EditorState | null {
  if (!state) return null;
  let next: EditorState | null = null;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
}

describe('suggest mode', () => {
  it('DOCE-SUGGESTIONS-1.1 keeps typed text as a suggested insertion by the writer', () => {
    const doc = read(paragraph('Alpha blue'));
    const state = select(EditorState.create({ doc }), positionOf(doc, ' blue'));
    let next = suggest(state, typing('X'));
    next = next && suggest(next, typing('Y'));
    expect(next && markup(next.doc)).toEqual(['Alpha[+XY] blue']);
    expect(next && listSuggestions(next.doc)).toEqual([
      expect.objectContaining({ author: 'writer', inserted: 'XY', deleted: '' }),
    ]);
    expect(next?.selection.from).toBe(positionOf(doc, ' blue') + 2);
  });

  it('DOCE-SUGGESTIONS-1.2 keeps deleted text in place as a suggested deletion', () => {
    const doc = read(paragraph('Alpha blue'));
    const at = positionOf(doc, ' blue');
    const back = suggest(select(EditorState.create({ doc }), at), backspace);
    const twice = back && suggest(back, backspace);
    expect(twice && markup(twice.doc)).toEqual(['Alp[-ha] blue']);
    expect(twice?.selection.from).toBe(at - 2);
    expect(twice && listSuggestions(twice.doc)).toHaveLength(1);
    const replaced = suggest(select(EditorState.create({ doc }), at + 1, at + 5), typing('gamma'));
    expect(replaced && markup(replaced.doc)).toEqual(['Alpha [-blue][+gamma]']);
    expect(replaced && listSuggestions(replaced.doc)).toEqual([
      expect.objectContaining({ inserted: 'gamma', deleted: 'blue' }),
    ]);
  });

  it('DOCE-SUGGESTIONS-1.3 removes a writer’s own suggested text outright', () => {
    const doc = read(paragraph('Alpha'));
    const typed = suggest(
      select(EditorState.create({ doc }), positionOf(doc, 'Alpha') + 5),
      typing('XY'),
    );
    const back = typed && suggest(typed, backspace);
    expect(back && markup(back.doc)).toEqual(['Alpha[+X]']);
    const other = typed && suggest(typed, backspace, 'reviewer');
    expect(other && markup(other.doc)).toEqual(['Alpha[+X][-Y]']);
  });

  it('DOCE-SUGGESTIONS-1.4 suggests a split as a paragraph break the second block records, the text kept once', () => {
    const doc = read(paragraph('Alpha blue'));
    const middle = suggest(
      select(EditorState.create({ doc }), positionOf(doc, ' blue')),
      splitBlock,
    );
    expect(middle && markup(middle.doc)).toEqual(['Alpha', '¶+: blue']);
    expect(middle?.selection.$from.parent.textContent).toBe(' blue');
    expect(middle && listSuggestions(middle.doc)).toEqual([
      expect.objectContaining({ author: 'writer', deleted: '', inserted: '', breaks: ['insert'] }),
    ]);
    const accepted = decide(middle, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['Alpha', ' blue']);
    expect(decide(middle, rejectAllSuggestions)?.doc.eq(doc)).toBe(true);
    const level = read({ ...paragraph('Alpha blue'), attrs: { level: 2 } });
    const enter = suggest(
      select(EditorState.create({ doc: level }), positionOf(level, ' blue')),
      expectPresent(createDocumentKeys(documentSchema).Enter),
    );
    expect(enter && markup(enter.doc)).toEqual(['Alpha', '¶+: blue']);
    expect(enter?.selection.$from.parent.attrs.paragraphLevel).toBe(2);
    const end = suggest(
      select(EditorState.create({ doc }), positionOf(doc, 'blue') + 4),
      splitBlock,
    );
    expect(end && markup(end.doc)).toEqual(['Alpha blue', '¶+:']);
    const start = suggest(
      select(EditorState.create({ doc }), positionOf(doc, 'Alpha')),
      splitBlock,
    );
    expect(start && markup(start.doc)).toEqual(['', '¶+:Alpha blue']);
    expect(decide(start, rejectAllSuggestions)?.doc.eq(doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.5 leaves other changes as they are and refuses what it cannot record', () => {
    const doc = read(paragraph('Alpha'));
    const state = EditorState.create({ doc });
    const tr = state.tr.insertText('X', 1).setMeta('addToHistory', false);
    expect(suggestTransaction(tr, state)).toBe(tr);
    const selection = state.tr.setSelection(TextSelection.create(doc, 3));
    expect(suggestTransaction(selection, state)).toBe(selection);
    const list = read({
      type: 'bulletList',
      content: [{ type: 'listItem', content: [paragraph('One')] }],
    });
    const inList = EditorState.create({ doc: list });
    const pos = positionOf(list, 'One') + 1;
    const split = inList.tr.split(pos, 2);
    expect(suggestTransaction(split, inList)).toBeNull();
  });

  it('DOCE-SUGGESTIONS-1.5 refuses a change of structure it cannot record', () => {
    const { bullet_list: bullets, list_item: item } = documentSchema.nodes;
    if (!bullets || !item) throw new Error('No lists');
    const plain = EditorState.create({ doc: read(paragraph('One'), paragraph('Two')) });
    expect(
      suggest(select(plain, positionOf(plain.doc, 'One') + 1), wrapInList(bullets)),
    ).toBeNull();
    const listed = EditorState.create({
      doc: read({
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [paragraph('One')] },
          { type: 'listItem', content: [paragraph('Two')] },
        ],
      }),
    });
    const inSecond = select(listed, positionOf(listed.doc, 'Two') + 1);
    expect(suggest(inSecond, sinkListItem(item))).toBeNull();
    expect(suggest(inSecond, liftListItem(item))).toBeNull();
    const quoted = EditorState.create({
      doc: read({ type: 'blockquote', content: [paragraph('Said')] }),
    });
    expect(suggest(select(quoted, positionOf(quoted.doc, 'Said') + 1), lift)).toBeNull();
  });

  it('DOCE-SUGGESTIONS-1.5 refuses to insert a block that cannot be suggested', () => {
    const state = EditorState.create({ doc: read(paragraph('One')) });
    const inText = select(state, positionOf(state.doc, 'One') + 1);
    const list = state.schema.nodes.bullet_list?.createAndFill();
    if (!list) throw new Error('No lists.');
    // A list put after the paragraph.
    const insert: Command = (current, dispatch) => {
      dispatch?.(current.tr.insert(positionOf(current.doc, 'One') + 4, list));
      return true;
    };
    expect(suggest(inText, insert)).toBeNull();
  });

  it('DOCE-SUGGESTIONS-1.5 leaves a system change as it is', () => {
    const state = EditorState.create({ doc: read(paragraph('Alpha')) });
    const tr = markSystemChange(state.tr.insertText('X', 1));
    expect(suggestTransaction(tr, state, { author: 'writer' })).toBe(tr);
  });

  it('DOCE-SUGGESTIONS-1.5 undoes a suggestion rather than suggesting its undoing', () => {
    const doc = read(paragraph('Alpha'));
    const end = positionOf(doc, 'Alpha') + 5;
    const start = select(EditorState.create({ doc, plugins: [history()] }), end);
    const typed = suggest(start, typing('!'));
    expect(typed && markup(typed.doc)).toEqual(['Alpha[+!]']);
    const undone = typed && suggest(typed, undo);
    expect(undone && markup(undone.doc)).toEqual(['Alpha']);
  });
});

const three = () =>
  EditorState.create({
    doc: read(paragraph('first para'), paragraph('second para'), paragraph('third para')),
  });

describe('joining blocks while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.9 suggests joining a block to the one before as the break before it taken away', () => {
    const doc = parseMarkup(
      '<p data-id="aaaa0001">first para</p><p data-id="aaaa0002">second para</p>',
    );
    const at = positionOf(doc, 'second');
    const back = suggest(select(EditorState.create({ doc }), at), joinBackward);
    expect(back && markup(back.doc)).toEqual(['first para', '¶-:second para']);
    expect(back?.selection.$from.parent.textContent).toBe('first para');
    expect(back?.selection.$from.parentOffset).toBe('first para'.length);
    expect(back && listSuggestions(back.doc)).toEqual([
      expect.objectContaining({ deleted: '', inserted: '', breaks: ['delete'] }),
    ]);
    const forward = suggest(select(EditorState.create({ doc }), at - 2), joinForward);
    expect(forward && markup(forward.doc)).toEqual(['first para', '¶-:second para']);
    const accepted = decide(back, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['first parasecond para']);
    expect(accepted?.doc.firstChild?.attrs.dataId).toBe('aaaa0001');
    const rejected = decide(back, rejectAllSuggestions);
    expect(rejected && markup(rejected.doc)).toEqual(['first para', 'second para']);
    expect(rejected?.doc.lastChild?.attrs.dataId).toBe('aaaa0002');
    // A second Backspace at the same break changes nothing.
    expect(back && suggest(select(back, at), joinBackward)?.doc.eq(back.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.9 keeps what the writer types where they took a break away in its suggestion', () => {
    const doc = parseMarkup(
      '<p data-id="aaaa0001">first para</p><p data-id="aaaa0002">second para</p>',
    );
    const back = suggest(
      select(EditorState.create({ doc }), positionOf(doc, 'second')),
      joinBackward,
    );
    const spaced = back && suggest(back, typing(' '));
    const start = spaced && suggest(select(back, positionOf(back.doc, 'second')), typing('-'));
    for (const state of [spaced, start])
      expect(state && listSuggestions(state.doc)).toEqual([
        expect.objectContaining({ deleted: '', breaks: ['delete'] }),
      ]);
    expect(spaced && listSuggestions(spaced.doc)[0]?.inserted).toBe(' ');
    const accepted = decide(spaced, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['first para second para']);
    const rejected = decide(spaced, rejectAllSuggestions);
    expect(rejected && markup(rejected.doc)).toEqual(['first para', 'second para']);
  });

  it('DOCE-SUGGESTIONS-1.9 joins the blocks a deletion runs across once it is accepted', () => {
    const state = three();
    const from = positionOf(state.doc, 'para');
    const deleted = suggest(
      select(state, from, positionOf(state.doc, 'third') + 6),
      deleteSelection,
    );
    expect(deleted && markup(deleted.doc)).toEqual([
      'first [-para]',
      '¶-:[-second para]',
      '¶-:[-third ]para',
    ]);
    expect(deleted && listSuggestions(deleted.doc)).toEqual([
      expect.objectContaining({
        deleted: 'para\nsecond para\nthird ',
        inserted: '',
        breaks: ['delete', 'delete'],
      }),
    ]);
    const accepted = decide(deleted, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['first para']);
    const kept = decide(deleted, rejectAllSuggestions);
    expect(kept && markup(kept.doc)).toEqual(['first para', 'second para', 'third para']);
    const typed = suggest(select(state, from, positionOf(state.doc, 'third') + 6), typing('X'));
    expect(decide(typed, acceptAllSuggestions)?.doc.textContent).toBe('first Xpara');
    expect(decide(typed, rejectAllSuggestions)?.doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.9 joins the writer’s own suggested blocks outright', () => {
    const doc = read(paragraph('Alpha blue'));
    const split = suggest(
      select(EditorState.create({ doc }), positionOf(doc, ' blue')),
      splitBlock,
    );
    const again = split && suggest(split, joinBackward);
    expect(again && markup(again.doc)).toEqual(['Alpha blue']);
    expect(again && listSuggestions(again.doc)).toEqual([]);
    const two = EditorState.create({ doc: read(paragraph('Alpha'), paragraph('Gamma')) });
    const enter = suggest(select(two, positionOf(two.doc, 'Alpha') + 5), splitBlock);
    expect(enter && markup(enter.doc)).toEqual(['Alpha', '¶+:', 'Gamma']);
    const undone = enter && suggest(enter, joinBackward);
    expect(undone && markup(undone.doc)).toEqual(['Alpha', 'Gamma']);
  });

  it('DOCE-SUGGESTIONS-1.5 refuses a join it cannot record', () => {
    const list = EditorState.create({
      doc: read(
        { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('One')] }] },
        paragraph('After'),
      ),
    });
    const after = positionOf(list.doc, 'After');
    expect(suggest(select(list, after), joinBackward)).toBeNull();
    // Another writer's pending break would be decided by joining over it.
    const state = three();
    const once = suggest(select(state, positionOf(state.doc, 'second')), joinBackward);
    expect(
      once && suggest(select(once, positionOf(once.doc, 'second')), joinBackward, 'reviewer'),
    ).toBeNull();
  });

  it('DOCE-SUGGESTIONS-1.9 joins beside another writer’s pending text, and an empty block into the next', () => {
    const other = EditorState.create({
      doc: read(
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Alpha ' },
            {
              type: 'text',
              text: 'blue',
              marks: [{ type: 'insertion', attrs: { id: 'r1', author: 'reviewer' } }],
            },
          ],
        },
        paragraph('Gamma'),
      ),
    });
    const joined = suggest(select(other, positionOf(other.doc, 'Gamma')), joinBackward);
    expect(joined && markup(joined.doc)).toEqual(['Alpha [+blue]', '¶-:Gamma']);
    expect(decide(joined, acceptAllSuggestions)?.doc.textContent).toBe('Alpha blueGamma');
    // Backspace after an empty first line: the block after it records the break taken away.
    const empty = EditorState.create({ doc: read({ type: 'paragraph' }, paragraph('second')) });
    const back = suggest(select(empty, positionOf(empty.doc, 'second')), joinBackward);
    expect(back && markup(back.doc)).toEqual(['', '¶-:second']);
    const accepted = decide(back, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['second']);
  });

  it('DOCE-SUGGESTIONS-1.9 joins an empty block into one with text, which names the writer', () => {
    const before = EditorState.create({ doc: read(paragraph('first'), { type: 'paragraph' }) });
    const forward = suggest(select(before, positionOf(before.doc, 'first') + 5), joinForward);
    if (!forward) throw new Error('The join should be suggested.');
    expect(decide(forward, acceptAllSuggestions)?.doc.textContent).toBe('first');
    expect(decide(forward, rejectAllSuggestions)?.doc.eq(before.doc)).toBe(true);
  });
});

const figureOnly = (caption: StoredNode['content']) =>
  read(paragraph('Before'), {
    type: 'figure',
    attrs: { src: 'sample.png', width: 40, height: 30 },
    content: [caption ? { type: 'caption', content: caption } : { type: 'caption' }],
  });

const posOf = (doc: Node, name: string) => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === name) found = pos;
    return found < 0;
  });
  return found;
};

const types = (doc: Node) => {
  const names: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'figure' || node.type.name === 'table_figure') {
      const kind = stringOrNull(node.attrs.suggestionSplitKind);
      names.push(kind ? `${node.type.name}:${kind}` : node.type.name);
    }
    return true;
  });
  return names;
};

const captioned = (type: 'figure' | 'table', text: string): StoredNode => {
  const node: StoredNode = { type };
  if (type === 'figure') node.attrs = { src: 'sample.png', width: 40, height: 30 };
  node.content = [
    { type: 'caption', content: text ? [{ type: 'text', text }] : [] },
    ...(type === 'table'
      ? [{ type: 'table_row', content: [{ type: 'table_cell', content: [paragraph('Cell')] }] }]
      : []),
  ];
  return node;
};
const selectNode = (state: EditorState, name: string) =>
  state.apply(state.tr.setSelection(NodeSelection.create(state.doc, posOf(state.doc, name))));

const mark = (type: string, author: string) => ({
  type,
  attrs: { id: 's0000077', author },
});

describe('whole objects while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.4 suggests deleting a whole figure as one block, its caption with it', () => {
    const doc = read(paragraph('Before'), captioned('figure', 'Chart'), paragraph('After'));
    const state = selectNode(EditorState.create({ doc }), 'figure');
    const deleted = suggest(state, deleteSelection);
    expect(deleted && types(deleted.doc)).toEqual(['figure:deletion']);
    expect(deleted && markup(deleted.doc)).toEqual(['Before', '[-Chart]', 'After']);
    expect(deleted && listSuggestions(deleted.doc)).toEqual([
      expect.objectContaining({ author: 'writer', deleted: 'Chart' }),
    ]);
    const accepted = decide(deleted, acceptAllSuggestions);
    expect(accepted && types(accepted.doc)).toEqual([]);
    expect(accepted && markup(accepted.doc)).toEqual(['Before', 'After']);
    const rejected = decide(deleted, rejectAllSuggestions);
    expect(rejected && types(rejected.doc)).toEqual(['figure']);
    expect(rejected && markup(rejected.doc)).toEqual(['Before', 'Chart', 'After']);
  });

  it('DOCE-SUGGESTIONS-1.1 suggests text typed in a caption, decided and stored as any text', () => {
    const doc = read(captioned('table', 'Totals'));
    const typed = suggest(
      select(EditorState.create({ doc }), positionOf(doc, 'Totals') + 6),
      typing(' by year'),
    );
    expect(typed && markup(typed.doc)).toEqual(['Totals[+ by year]', 'Cell']);
    const stored = typed && readDocumentFile(writeDocumentFile(typed.doc), documentSchema).doc;
    expect(stored && markup(stored)).toEqual(['Totals[+ by year]', 'Cell']);
    const accepted = decide(typed, acceptAllSuggestions);
    expect(accepted && markup(accepted.doc)).toEqual(['Totals by year', 'Cell']);
    const rejected = decide(typed, rejectAllSuggestions);
    expect(rejected && markup(rejected.doc)).toEqual(['Totals', 'Cell']);
  });

  it('DOCE-SUGGESTIONS-1.3 removes a writer’s own suggested figure outright', () => {
    const doc = read(paragraph('Before'), captioned('figure', 'Chart'));
    const figure = doc.nodeAt(posOf(doc, 'figure'));
    const start = select(EditorState.create({ doc: read(paragraph('Before')) }), 1);
    const inserted = suggest(start, (state, dispatch) => {
      if (figure) dispatch?.(state.tr.insert(state.doc.resolve(1).after(), figure));
      return true;
    });
    expect(inserted && types(inserted.doc)).toEqual(['figure:insertion']);
    const removed = inserted && suggest(selectNode(inserted, 'figure'), deleteSelection);
    expect(removed && types(removed.doc)).toEqual([]);
    expect(removed && listSuggestions(removed.doc)).toEqual([]);
  });

  it('DOCE-SUGGESTIONS-1.4 suggests deleting a whole table as a block, with its text', () => {
    const doc = read(paragraph('Before'), captioned('table', 'Totals'), paragraph('After'));
    const state = selectNode(EditorState.create({ doc }), 'table_figure');
    const deleted = suggest(state, deleteSelection);
    expect(deleted && types(deleted.doc)).toEqual(['table_figure:deletion']);
    expect(deleted && markup(deleted.doc)).toEqual(['Before', '[-Totals]', '[-Cell]', 'After']);
  });

  it('DOCE-SUGGESTIONS-1.4 suggests deleting a figure of the writer’s own text with other text, which names the writer', () => {
    const doc = read(paragraph('Before'), {
      type: 'figure',
      attrs: { src: 'sample.png', width: 40, height: 30 },
      content: [
        {
          type: 'caption',
          content: [
            {
              type: 'text',
              text: 'Mine',
              marks: [{ type: 'insertion', attrs: { id: 's0000077', author: 'writer' } }],
            },
          ],
        },
      ],
    });
    const state = EditorState.create({ doc });
    const figure = posOf(doc, 'figure');
    const size = doc.nodeAt(figure)?.nodeSize ?? 0;
    const deleted = suggest(select(state, 1, 1), (current, dispatch) => {
      dispatch?.(current.tr.delete(figure - 'Before'.length - 2, figure + size));
      return true;
    });
    expect(deleted && types(deleted.doc)).toEqual(['figure:deletion']);
    expect(deleted && markup(deleted.doc)).toEqual(['[-Before]', '']);
  });

  it('DOCE-SUGGESTIONS-1.5 refuses to delete a whole figure none of whose text would take the writer’s mark', () => {
    for (const [name, caption] of [
      ['no text', undefined],
      [
        'all the writer’s own suggested text',
        [{ type: 'text', text: 'Mine', marks: [mark('insertion', 'writer')] }],
      ],
      [
        'all suggested for deletion by another',
        [{ type: 'text', text: 'Theirs', marks: [mark('deletion', 'other')] }],
      ],
    ] satisfies (readonly [string, StoredNode['content']])[]) {
      const doc = figureOnly(caption);
      expect(
        suggest(selectNode(EditorState.create({ doc }), 'figure'), deleteSelection),
        name,
      ).toBeNull();
    }
  });
});

const elements = (state: EditorState | null) => {
  const found: string[] = [];
  state?.doc.descendants((node) => {
    if (!node.isTextblock) return true;
    const { dataId, dataAuthor } = node.attrs;
    found.push(`${node.textContent}:${String(dataId)}:${String(dataAuthor)}`);
    return false;
  });
  return found;
};

const suggested = () => {
  const doc = read(paragraph('Alpha blue'), paragraph('Gamma'));
  const at = positionOf(doc, 'blue');
  let state = suggest(select(EditorState.create({ doc }), at, at + 4), typing('delta'));
  const gamma = state ? positionOf(state.doc, 'Gamma') + 5 : 0;
  state = state && suggest(select(state, gamma), typing('!'), 'reviewer');
  return state;
};

describe('deciding suggestions', () => {
  it('DOCE-SUGGESTIONS-2.1 accepts and rejects one suggestion', () => {
    const state = suggested();
    const [first] = state ? listSuggestions(state.doc) : [];
    const accepted = decide(state, acceptSuggestion(first?.id ?? ''));
    expect(accepted && markup(accepted.doc)).toEqual(['Alpha delta', 'Gamma[+!]']);
    const rejected = decide(state, rejectSuggestion(first?.id ?? ''));
    expect(rejected && markup(rejected.doc)).toEqual(['Alpha blue', 'Gamma[+!]']);
  });

  it('DOCE-SUGGESTIONS-2.1 lists a document’s suggestions once, giving the same list again', () => {
    const state = suggested();
    if (!state) throw new Error('The suggestions should be made.');
    const listed = listSuggestions(state.doc);
    expect(listSuggestions(state.doc)).toBe(listed);
    expect(Object.isFrozen(listed)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.2 accepts and rejects every suggestion, blocks included', () => {
    const state = suggested();
    expect(decide(state, acceptAllSuggestions)?.doc.textContent).toBe('Alpha deltaGamma!');
    expect(decide(state, rejectAllSuggestions)?.doc.textContent).toBe('Alpha blueGamma');
    const doc = read(paragraph('Alpha blue'));
    const split = suggest(
      select(EditorState.create({ doc }), positionOf(doc, ' blue')),
      splitBlock,
    );
    const kept = decide(split, acceptAllSuggestions);
    expect(kept && markup(kept.doc)).toEqual(['Alpha', ' blue']);
    const undone = decide(split, rejectAllSuggestions);
    expect(undone && markup(undone.doc)).toEqual(['Alpha blue']);
  });

  it('DOCE-SUGGESTIONS-2.2 keeps the element’s id and writer on the first half of an accepted split', () => {
    const doc = parseMarkup('<h1 data-id="aaaa0001" data-au="ada">Heading text</h1>');
    const split = suggest(
      select(EditorState.create({ doc }), positionOf(doc, ' text')),
      splitBlock,
      'bea',
    );
    expect(elements(decide(split, acceptAllSuggestions))).toEqual([
      'Heading:aaaa0001:ada',
      ' text:null:bea',
    ]);
    expect(elements(decide(split, rejectAllSuggestions))).toEqual(['Heading text:aaaa0001:ada']);
  });

  it('DOCE-SUGGESTIONS-2.3 stores suggestions with their id and author', () => {
    ids = 0;
    const state = suggested();
    const file = state ? writeDocumentFile(state.doc) : null;
    const [first] = file?.sections[0]?.content ?? [];
    expect(first?.content?.find((child) => child.text === 'delta')?.marks).toEqual([
      { type: 'insertion', attrs: { id: '00000001', author: 'writer' } },
    ]);
    const again = file ? readDocumentFile(file, documentSchema).doc : null;
    expect(again && state?.doc.eq(again)).toBe(true);
  });
});

const deciding = (state: EditorState, decision: 'accept' | 'reject', id?: string) => {
  const tr = state.tr;
  const report = decideSuggestions(tr, decision, { ids: id ? new Set([id]) : null });
  return { blocks: markup(tr.doc), report, doc: tr.doc };
};
const runs = (...content: (StoredNode | string)[]): StoredNode => ({
  type: 'paragraph',
  content: content.map((each) => (isString(each) ? { type: 'text', text: each } : each)),
});

const start = (...content: StoredNode[]) => EditorState.create({ doc: read(...content) });

describe('text two writers suggested alike', () => {
  type Kind = 'insertion' | 'deletion';
  // A run that two writers suggested inserting or deleting alike, as a shared room merges it.
  const twice = (kind: Kind, value: string): StoredNode => ({
    type: 'text',
    text: value,
    marks: [
      { type: kind, attrs: { id: 'aaaa0001', author: 'ann' } },
      { type: kind, attrs: { id: 'bbbb0002', author: 'bob' } },
    ],
  });
  const inText = (kind: Kind) => start(runs('alpha ', twice(kind, 'beta '), 'gamma delta'));
  const acrossBlocks = (kind: Kind) =>
    start(runs('alpha ', twice(kind, 'beta')), runs(twice(kind, 'gamma'), ' delta'));

  it('DOCE-SUGGESTIONS-2.9 removes text two writers suggested deleting once, every one decided', () => {
    expect(markup(inText('deletion').doc)).toEqual(['alpha [-beta ]gamma delta']);
    expect(decide(inText('deletion'), acceptAllSuggestions)?.doc.textContent).toBe(
      'alpha gamma delta',
    );
    const kept = decide(inText('deletion'), rejectAllSuggestions);
    expect(kept && markup(kept.doc)).toEqual(['alpha beta gamma delta']);
    const across = decide(acrossBlocks('deletion'), acceptAllSuggestions);
    expect(across && markup(across.doc)).toEqual(['alpha ', ' delta']);
    const back = decide(acrossBlocks('deletion'), rejectAllSuggestions);
    expect(back && markup(back.doc)).toEqual(['alpha beta', 'gamma delta']);
  });

  it('DOCE-SUGGESTIONS-2.9 removes text two writers suggested inserting once, every one decided', () => {
    expect(decide(inText('insertion'), rejectAllSuggestions)?.doc.textContent).toBe(
      'alpha gamma delta',
    );
    const kept = decide(inText('insertion'), acceptAllSuggestions);
    expect(kept && markup(kept.doc)).toEqual(['alpha beta gamma delta']);
    expect(textNode(kept?.doc ?? read(), 'beta ')?.marks.map((mark) => mark.attrs)).toMatchObject([
      { dataAuthor: 'ann' },
    ]);
    const across = decide(acrossBlocks('insertion'), rejectAllSuggestions);
    expect(across && markup(across.doc)).toEqual(['alpha ', ' delta']);
    const back = decide(acrossBlocks('insertion'), acceptAllSuggestions);
    expect(back && markup(back.doc)).toEqual(['alpha beta', 'gamma delta']);
  });

  it('DOCE-SUGGESTIONS-2.9 decides one of the two, reporting the other when its text goes with it', () => {
    for (const blocks of [inText, acrossBlocks]) {
      const deletion = blocks('deletion');
      const accepted = deciding(deletion, 'accept', 'aaaa0001');
      expect(accepted.blocks).toEqual(
        blocks === inText ? ['alpha gamma delta'] : ['alpha ', ' delta'],
      );
      expect(accepted.report?.dependents).toEqual([
        { suggestion: expect.objectContaining({ id: 'bbbb0002' }), dependsOn: 'aaaa0001' },
      ]);
      const rejected = deciding(deletion, 'reject', 'aaaa0001');
      expect(rejected.blocks).toEqual(markup(deletion.doc));
      expect(listSuggestions(rejected.doc).map((each) => each.id)).toEqual(['bbbb0002']);
      expect(rejected.report?.dependents).toEqual([]);
      const insertion = blocks('insertion');
      const withdrawn = deciding(insertion, 'reject', 'bbbb0002');
      expect(withdrawn.report?.dependents).toEqual([
        { suggestion: expect.objectContaining({ id: 'aaaa0001' }), dependsOn: 'bbbb0002' },
      ]);
      const taken = deciding(insertion, 'accept', 'bbbb0002');
      expect(listSuggestions(taken.doc).map((each) => each.id)).toEqual(['aaaa0001']);
    }
  });
});

const threadAuthor = (thread: string) => (thread === 't1' ? 'opener' : null);

const decideIn = (doc: Node, command: Command) => decide(EditorState.create({ doc }), command);

describe('suggestion parts', () => {
  type Part = {
    text: string;
    kind?: 'insertion' | 'deletion';
    id?: string;
    author?: string;
    thread?: string;
  };
  const runs = (...parts: Part[]) =>
    readKept({
      type: 'paragraph',
      content: parts.map(({ text, kind, id, author, thread }) =>
        kind
          ? { type: 'text', text, marks: [{ type: kind, attrs: { id, author, thread } }] }
          : { type: 'text', text },
      ),
    });

  it('DOCE-SUGGESTIONS-2.4 groups the parts discussed in one thread as one suggestion', () => {
    const doc = runs(
      { text: 'Alpha ' },
      { text: 'blue', kind: 'deletion', id: 'd1', author: 'writer', thread: 't1' },
      { text: 'gamma', kind: 'insertion', id: 'i1', author: 'writer', thread: 't1' },
    );
    expect(listSuggestions(doc)).toEqual([
      expect.objectContaining({ id: 'd1', thread: 't1', deleted: 'blue', inserted: 'gamma' }),
    ]);
    const accepted = decideIn(doc, acceptSuggestion('d1'));
    expect(accepted && markup(accepted.doc)).toEqual(['Alpha gamma']);
  });

  it('DOCE-SUGGESTIONS-2.4 groups many distinct part ids in one discussion without exhausting the stack', () => {
    const count = 50_000;
    const doc = readKept({
      type: 'paragraph',
      content: Array.from({ length: count }, (_, index) => ({
        type: 'text',
        text: 'x',
        marks: [
          {
            type: 'insertion',
            attrs: { thread: 'review', id: index.toString(16).padStart(8, '0') },
          },
        ],
      })),
    });
    expect(listSuggestions(doc)).toEqual([
      expect.objectContaining({ id: '00000000', thread: 'review', inserted: 'x'.repeat(count) }),
    ]);
  });

  it('DOCE-SUGGESTIONS-2.4 keeps parts named only by their threads apart', () => {
    const doc = runs(
      { text: 'one', kind: 'insertion', thread: 't1' },
      { text: ' two ', kind: 'deletion', thread: 't2' },
      { text: 'three', kind: 'insertion', thread: 't1' },
    );
    expect(listSuggestions(doc)).toEqual([
      expect.objectContaining({ id: 't1', thread: 't1', inserted: 'onethree' }),
      expect.objectContaining({ id: 't2', thread: 't2', deleted: ' two ' }),
    ]);
    const rejected = decideIn(doc, rejectSuggestion('t1'));
    expect(rejected && markup(rejected.doc)).toEqual(['[- two ]']);
  });

  it('DOCE-SUGGESTIONS-2.5 falls back to the thread’s writer for an unattributed suggestion', () => {
    const doc = runs({ text: 'one', kind: 'insertion', id: 'i1', thread: 't1' });
    const [suggestion] = listSuggestions(doc);
    expect(suggestion && findSuggestionAuthor(suggestion, threadAuthor)).toBe('opener');
    const tr = EditorState.create({ doc }).tr;
    decideSuggestions(tr, 'accept', { threadAuthor });
    expect(textNode(tr.doc, 'one')?.marks.map((mark) => mark.attrs)).toEqual([
      expect.objectContaining({ dataAuthor: 'opener' }),
    ]);
  });

  it('DOCE-SUGGESTIONS-2.6 reports the suggestions a rejected insertion removes as decided', () => {
    const doc = read(paragraph('Alpha'));
    const end = positionOf(doc, 'Alpha') + 5;
    const typed = suggest(select(EditorState.create({ doc }), end), typing(' blue sky'));
    const at = typed ? positionOf(typed.doc, 'blue') : 0;
    const nested = typed && suggest(select(typed, at, at + 4), backspace, 'reviewer');
    expect(nested && markup(nested.doc)).toEqual(['Alpha[+ ][-blue][+ sky]']);
    const [outer, inner] = nested ? listSuggestions(nested.doc) : [];
    const tr = nested?.tr;
    const report = tr && decideSuggestions(tr, 'reject', { ids: new Set([outer?.id ?? '']) });
    expect(report).toEqual({
      decision: 'reject',
      suggestions: [expect.objectContaining({ id: outer?.id })],
      dependents: [
        { suggestion: expect.objectContaining({ id: inner?.id }), dependsOn: outer?.id },
      ],
    });
    expect(tr && getSuggestionDecision(tr)).toBe(report);
    expect(tr && markup(tr.doc)).toEqual(['Alpha']);
  });

  it('DOCE-SUGGESTIONS-2.7 keeps who suggested accepted text', () => {
    const doc = read(paragraph('Alpha'));
    const end = positionOf(doc, 'Alpha') + 5;
    const typed = suggest(select(EditorState.create({ doc }), end), typing('!'));
    const accepted = typed && decide(typed, acceptAllSuggestions);
    const inserted = accepted && textNode(accepted.doc, '!');
    expect(accepted && markup(accepted.doc)).toEqual(['Alpha!']);
    expect(inserted?.marks.map((mark) => ({ ...mark.attrs, type: mark.type.name }))).toMatchObject([
      { type: 'contributor', dataAuthor: 'writer' },
    ]);
  });

  it('DOCE-SUGGESTIONS-1.7 makes typing after deleting one replacement', () => {
    const doc = read(paragraph('Alpha blue'));
    const at = positionOf(doc, ' blue');
    const back = suggest(select(EditorState.create({ doc }), at), backspace);
    const twice = back && suggest(back, backspace);
    const typed = twice && suggest(twice, typing('X'));
    expect(typed && markup(typed.doc)).toEqual(['Alp[+X][-ha] blue']);
    expect(typed && listSuggestions(typed.doc)).toEqual([
      expect.objectContaining({ inserted: 'X', deleted: 'ha' }),
    ]);
  });
});
