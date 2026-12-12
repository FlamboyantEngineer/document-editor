// Every action a writer is offered, run at every kind of place of a stored document by a writer in
// a guarded room: each toolbar item, menubar entry, context menu entry and editing key the editor
// enables there, with what it did to the document and to the room (DOCE-COLLAB-7.13,
// DOCE-SUGGESTIONS-1.5). One room serves every place until an action leaves it changed.

import { join } from 'node:path';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { Node } from 'prosemirror-model';
import {
  AllSelection,
  EditorState,
  NodeSelection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { contextGroups } from '../src/components/document-editor/context-entries.js';
import { resolveContextTarget } from '../src/components/document-editor/context-target.js';
import { createEditorContext } from '../src/components/document-editor/editor-context.js';
import { DEFAULT_EDITOR_LABELS } from '../src/components/document-editor/editor-labels.js';
import { createMenubarMenus } from '../src/components/document-editor/menubar-menus.js';
import { builtInToolbarGroups } from '../src/components/document-editor/toolbar-groups.js';
import {
  ALL_OPTIONAL,
  isItemEnabled,
  type ToolbarGroup,
} from '../src/components/document-editor/toolbar-items.js';
import { keysOf } from '../src/components/keys-of.js';
import { createDocumentKeys, insertDocumentSection, moveTableLine } from '../src/engine/index.js';
import { decideSuggestions, listSuggestions } from '../src/engine/suggestion-decisions.js';
import { createMemoryHost } from '../src/host/index.js';
import type { DocumentFile, StoredNode, TemplateFile } from '../src/model/index.js';
import { BASE_TEMPLATE } from '../src/model/templates/base-template.js';
import { headlessView } from './collab-fixtures.js';
import { documentSchema } from './document-markup.js';
import { type GuardedWriter, guardedWritersOn, type WriterRights } from './guarded-writers.js';
import { readDocumentFixture } from './stored-file-fixtures.js';
import { inputActions, suggestionPlacesOf } from './sweep-inputs.js';

/** Where an action is offered, or `input` for what a writer types, pastes or drags. */
export type ActionSource = 'toolbar' | 'menubar' | 'context' | 'key' | 'input';

/** An action a writer is offered at a place, by where it is offered and its path of ids. */
interface SweepAction {
  readonly source: ActionSource;
  readonly id: string;
  run(): void;
}

/** What an action did, run once at one place. */
export interface SweepRow {
  readonly place: string;
  readonly source: ActionSource;
  readonly id: string;
  /** Whether the writer's document changed. */
  readonly changed: boolean;
  /** Whether it opened one of the editor's dialogs or its find bar. */
  readonly dialog: boolean;
  /** Whether it moved the writer's selection, as going to a footnote does. */
  readonly moved: boolean;
  /** Why the editor refused it, if it did. */
  readonly refusal: string | null;
  /** Whether the room cut the writer off. */
  readonly cutOff: boolean;
  /** Whether the room, or another writer, ended up with another document than the writer's. */
  readonly diverged: boolean;
  /**
   * Suggesting, whether rejecting the suggestions the action made left the document's text other
   * than before: part of it was made directly.
   */
  readonly direct?: boolean | undefined;
}

/** A kind of place in a document: the caret in, a range of or all of a kind of block, or a node. */
interface Place {
  readonly name: string;
  select(writer: GuardedWriter): void;
}

const selectWith = (writer: GuardedWriter, make: (doc: Node) => Transaction['selection']) =>
  writer.raw(writer.state.tr.setSelection(make(writer.state.doc)));

// A node's path of types from the section's content, as `table_figure>table>table_row`.
function pathOf(doc: Node, pos: number, node: Node): string {
  const $pos = doc.resolve(pos);
  const types = Array.from({ length: $pos.depth }, (_, depth) => $pos.node(depth + 1).type.name);
  return [...types, node.type.name].join('>').replace('page_section>page>page_content>', '');
}

// The places of a text block: the caret in it, a few letters, and all of its text.
function textPlaces(path: string, pos: number, node: Node): [string, Place['select']][] {
  const size = node.content.size;
  if (size <= 3) return [[`caret in empty ${path}`, (writer) => writer.select(pos + 1)]];
  return [
    [`caret in ${path}`, (writer) => writer.select(pos + 2)],
    [`range in ${path}`, (writer) => writer.select(pos + 1, pos + 1 + Math.min(4, size))],
    [`whole ${path}`, (writer) => writer.select(pos + 1, pos + 1 + size)],
  ];
}

/** Which places of a document a sweep runs at. */
export type SweptPlaces = 'all' | 'suggestions';

/**
 * One place of each kind a document has, those in and around other writers' pending suggestions
 * among them, and the whole document; with `only` `suggestions`, those and the whole document.
 */
export function placesOf(doc: Node, only: SweptPlaces = 'all'): Place[] {
  const places = new Map<string, Place['select']>();
  const add = (name: string, select: Place['select']) => {
    if (!places.has(name)) places.set(name, select);
  };
  for (const place of suggestionPlacesOf(doc, (pos, node) => pathOf(doc, pos, node)))
    add(`at a suggestion: ${place.name}`, place.select);
  if (only === 'all') everyKindOfPlace(doc, add);
  add('everything', (writer) => selectWith(writer, (current) => new AllSelection(current)));
  return [...places].map(([name, select]) => ({ name, select }));
}

// The places of each kind of node and text of a document, and a range over its first blocks.
function everyKindOfPlace(doc: Node, add: (name: string, select: Place['select']) => void) {
  doc.descendants((node, pos) => {
    const path = pathOf(doc, pos, node);
    if (node.isTextblock)
      for (const [name, select] of textPlaces(path, pos, node)) add(name, select);
    else if (node.isAtom && !node.isText)
      add(`node ${path}`, (writer) =>
        selectWith(writer, (current) => NodeSelection.create(current, pos)),
      );
    if (node.isText)
      for (const mark of node.marks)
        add(`caret in mark ${mark.type.name}`, (writer) => writer.select(pos + 1));
    return true;
  });
  const first = doc.child(0).nodeSize;
  if (doc.childCount > 2)
    add('range over blocks', (writer) =>
      selectWith(writer, (current) =>
        TextSelection.between(current.resolve(1), current.resolve(first + 2)),
      ),
    );
}

// Each enabled entry of a menu, by its path of ids, submenus' entries included.
function menuActions(source: ActionSource, entries: readonly MenuEntry[], trail: string) {
  const actions: SweepAction[] = [];
  for (const entry of entries) {
    if (entry.type === 'separator') continue;
    if (entry.type === 'section') {
      actions.push(...menuActions(source, entry.items, trail));
      continue;
    }
    if (entry.isDisabled) continue;
    const id = `${trail}${String(entry.id)}`;
    if (entry.items) actions.push(...menuActions(source, entry.items, `${id} > `));
    const { onAction } = entry;
    if (onAction) actions.push({ source, id, run: () => onAction() });
  }
  return actions;
}

// The writer's editor as the menus and toolbar run their commands on it.
const viewOf = (writer: GuardedWriter): EditorView =>
  headlessView({
    dom: writer.view().dom,
    get state() {
      return writer.state;
    },
    dispatch: (tr: Transaction) => writer.dispatch(tr),
    editable: true,
    isDestroyed: false,
    focus: () => undefined,
    nodeDOM: () => null,
  });

const host = createMemoryHost({ scripts: () => [] });
const VARIABLES = { value: () => 'A title', catalog: () => [] };
const groupsOf = (): ToolbarGroup[] =>
  builtInToolbarGroups(documentSchema, DEFAULT_EDITOR_LABELS, {
    templateStyle: {},
    optional: ALL_OPTIONAL,
    features: {
      linkedCode: true,
      symbols: [],
      glossary: true,
      template: BASE_TEMPLATE,
      references: true,
      scripts: true,
      diagrams: true,
      variables: VARIABLES,
    },
  });

function toolbarActions(groups: readonly ToolbarGroup[], context: ReturnType<typeof contextOf>) {
  const actions: SweepAction[] = [];
  for (const group of groups)
    for (const item of group.items) {
      if (item.kind === 'custom' || (item.isVisible && !item.isVisible(context))) continue;
      if (!isItemEnabled(item, context)) continue;
      const id = `${group.id} > ${item.id}`;
      if (item.kind === 'button')
        actions.push({ source: 'toolbar', id, run: () => item.run(context) });
      else actions.push(...menuActions('toolbar', item.entries(context), `${id} > `));
    }
  return actions;
}

const contextOf = (view: EditorView, suggesting: boolean, openDialog: () => void) =>
  createEditorContext(view, view.state, {
    isEditable: true,
    isSuggesting: suggesting,
    labels: DEFAULT_EDITOR_LABELS,
    openDialog,
  });

/**
 * How a sweep runs: whether the writer suggests and decides, whether keys are run too, and the
 * template the editors run under, if any.
 */
interface SweepMode {
  readonly suggesting: boolean;
  readonly decides: boolean;
  readonly withKeys: boolean;
  readonly template?: TemplateFile | undefined;
  /** Whether a drag drops in the first content rather than before the first page. */
  readonly dropInContent?: boolean;
}

/** Every action the writer is offered where their selection is. */
export function actionsAt(
  writer: GuardedWriter,
  { suggesting, decides, withKeys, template, dropInContent = false }: SweepMode,
  openDialog: () => void,
) {
  const view = viewOf(writer);
  const context = contextOf(view, suggesting, openDialog);
  const groups = groupsOf();
  const menus = createMenubarMenus(context, {
    view,
    groups,
    openFind: openDialog,
    openReplace: openDialog,
    zoom: null,
    template: template ?? BASE_TEMPLATE,
    glossary: host.glossary,
    variables: VARIABLES,
    scriptRunner: host.scripts,
  });
  const target = resolveContextTarget(view.state, view.state.selection.head, true);
  const groupsAtCaret = contextGroups(view, target, {
    labels: DEFAULT_EDITOR_LABELS,
    isEditable: true,
    isSuggesting: suggesting,
    suggestionPolicy: { me: 'writer', canDecide: decides, canWithdraw: true },
    startComment: null,
    glossary: true,
    scriptRunner: host.scripts,
    linkedCode: true,
    openDialog,
  });
  const keys = keysOf(createDocumentKeys(documentSchema)).map((name): SweepAction => ({
    source: 'key',
    id: name,
    run: () => writer.key(name),
  }));
  const inputs = inputActions(writer, { dropInContent }).map(({ id, run }): SweepAction => ({
    source: 'input',
    id,
    run,
  }));
  const toolbar = toolbarActions(groups, context);
  // A menubar entry of a toolbar item runs the item as the toolbar does: it is run there.
  const items = new Set(groups.flatMap((group) => group.items.map((item) => item.id)));
  const menubar = menus
    .flatMap((menu) => menuActions('menubar', menu.entries(context), `${menu.id} > `))
    .filter((action) => !items.has(action.id.split(' > ').at(-1) ?? ''));
  return [
    ...toolbar,
    ...menubar,
    ...groupsAtCaret.flatMap((group) => menuActions('context', group.entries, `${group.id} > `)),
    ...(withKeys ? keys : []),
    ...(withKeys ? inputs : []),
  ];
}

const OTHER: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

/**
 * A move made in the room before a sweep, so that the room holds a placement record
 * (DOCE-COLLAB-4.9): a section started at the second block of the first section, or the last row of
 * the first table of three rows or more moved up one; made by the swept writer or the other.
 */
export interface PreparedMove {
  readonly move: 'split' | 'rows';
  readonly by: 'writer' | 'other';
}

// The first table of three rows or more, and where it starts.
function tableToMove(doc: Node) {
  let found: { pos: number; rows: number } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.type.spec.tableRole === 'table' && node.childCount >= 3)
      found = { pos, rows: node.childCount };
    return !found;
  });
  return found as { pos: number; rows: number } | null;
}

// Where the first text of the first section's second or later block is.
function secondBlockText(doc: Node): number | null {
  let at: number | null = null;
  doc.descendants((node, pos, parent) => {
    if (at !== null || node.isText) return false;
    if (parent?.type.name !== 'page_content') return true;
    if (doc.resolve(pos).index() < 1) return false;
    if (node.isTextblock) at = pos + 1;
    else
      node.descendants((child, offset) => {
        if (at === null && child.isTextblock) at = pos + 1 + offset + 1;
        return at === null;
      });
    return false;
  });
  return at;
}

// Makes the move as the writer, and says whether it changed the document.
function prepare(writer: GuardedWriter, move: PreparedMove['move']): boolean {
  const before = writer.state.doc;
  if (move === 'rows') {
    const table = tableToMove(before);
    if (!table) return false;
    const line = { table: table.pos, axis: 'row', index: table.rows - 1 } as const;
    writer.run(moveTableLine(line, table.rows - 2));
  } else {
    const at = secondBlockText(before);
    if (at === null) return false;
    writer.select(at);
    writer.run(insertDocumentSection(BASE_TEMPLATE, null));
  }
  return !writer.state.doc.eq(before);
}
const settled = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Runs every action the writer `rights` give is offered, at every kind of place of `file`, in a
 * guarded room beside another writer, each once from the same document, and says what it did;
 * without `keys`, the editing keys and what the writer types, pastes and drags are left out, and
 * with `places` `suggestions`, it runs only at other writers' pending suggestions. With a
 * `template`, the writers' editors are built as the document editor builds them under it
 * (`GuardedRoomOptions`), in a room seeded with its page headers and footers.
 */
export async function sweepActions(
  file: DocumentFile,
  rights: WriterRights,
  {
    keys = true,
    places = 'all',
    template,
    prepared,
    dropInContent = prepared !== undefined,
  }: {
    keys?: boolean;
    places?: SweptPlaces;
    template?: TemplateFile;
    prepared?: PreparedMove;
    /** Whether a drag drops in the first content (by default after a prepared move only). */
    dropInContent?: boolean;
  } = {},
): Promise<SweepRow[]> {
  const mode = {
    suggesting: rights.suggesting ?? false,
    decides: rights.decide,
    withKeys: keys,
    template,
    dropInContent,
  };
  // Whether the last run left the room holding another document than the writer's.
  let diverged = false;
  const make = () => {
    diverged = false;
    const made = guardedWritersOn(
      file,
      { writer: rights, other: OTHER },
      template ? { template } : {},
    );
    made.sync();
    if (prepared && !prepare(made.writers[prepared.by], prepared.move))
      throw new Error(`The ${prepared.move} move does not apply to this document.`);
    if (prepared) made.sync();
    return made;
  };
  let room = make();
  const start = room.writers.writer.state.doc;
  const rows: SweepRow[] = [];
  // Whether the action being run opened a dialog.
  const opened = { dialog: false };
  const openDialog = () => {
    opened.dialog = true;
  };
  const fresh = () =>
    !diverged && room.writers.writer.state.doc.eq(start) && room.refused.length === 0;
  for (const place of placesOf(start, places)) {
    if (!fresh()) room = make();
    place.select(room.writers.writer);
    const offered = actionsAt(room.writers.writer, mode, openDialog);
    let actions = offered;
    let builtFor = room;
    for (const [index, { source, id }] of offered.entries()) {
      if (!fresh()) room = make();
      const writer = room.writers.writer;
      place.select(writer);
      // In a room made again, the same action as offered there.
      if (builtFor !== room) {
        actions = actionsAt(writer, mode, openDialog);
        builtFor = room;
      }
      const nth = offered.slice(0, index).filter((each) => each.id === id).length;
      const action = actions.filter((each) => each.id === id)[nth];
      if (!action) continue;
      const before = writer.state.doc;
      const selection = writer.state.selection;
      opened.dialog = false;
      action.run();
      await settled();
      room.sync();
      const after = writer.state.doc;
      const cutOff = room.refused.length > 0;
      rows.push({
        place: place.name,
        source,
        id,
        changed: !after.eq(before),
        dialog: opened.dialog,
        moved: !writer.state.selection.eq(selection),
        refusal: writer.refusal(),
        cutOff,
        diverged: !(room.room()?.eq(after) ?? false) || !room.writers.other.state.doc.eq(after),
        direct: mode.suggesting && !cutOff && !after.eq(before) && madeDirectly(before, after),
      });
      diverged = rows.at(-1)?.diverged ?? false;
      if (!after.eq(before) && !cutOff) {
        writer.undo();
        room.sync();
      }
    }
  }
  return rows;
}

// The text of a document's blocks that hold any, its blocks and inline objects told apart.
const textOf = (doc: Node) =>
  doc.textBetween(0, doc.content.size, '|', '?').split('|').filter(Boolean).join('|');

// Whether rejecting the suggestions a change made, those that `after` holds and `before` does not,
// leaves another text than `before`'s: the change made part of itself directly while suggesting.
// A block the rejection empties, as a suggested footnote's entry, which the editor's upkeep then
// removes, counts as none; a decision on a suggestion is not a suggestion.
function madeDirectly(before: Node, after: Node): boolean {
  const old = new Set(listSuggestions(before).map((each) => each.id));
  const now = new Set(listSuggestions(after).map((each) => each.id));
  // A decision, accepting, rejecting or withdrawing a suggestion, is made directly.
  if ([...old].some((id) => !now.has(id))) return false;
  const ids = new Set([...now].filter((id) => !old.has(id)));
  const tr = EditorState.create({ doc: after }).tr;
  decideSuggestions(tr, 'reject', { ids });
  return textOf(tr.doc) !== textOf(before);
}

/**
 * The runs in which the room cut the writer off, or holds another document than theirs, or, while
 * suggesting, part of the change was made directly.
 */
export const cutOffRuns = (rows: readonly SweepRow[]) =>
  rows.filter((row) => row.cutOff || row.diverged || row.direct);

// Actions that act outside the document, and so may leave it and the selection as they are: a
// copy to the clipboard, bringing abbreviations up to date with a glossary that has no news,
// taking the focus to a caption the caret is in, and scrolling to a reference's target or to the
// next issue of a proofreader, which this one lacks.
const OUTSIDE_THE_DOCUMENT = new Set([
  'copy-equation-latex',
  'edit-caption',
  'update-abbreviations',
  'go-to-target',
  'next-issue',
]);

// Each run by its place, where it was offered, its id, and which of the same at that place it is.
function runKeys(rows: readonly SweepRow[]) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = `${row.place} :: ${row.source} :: ${row.id}`;
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    return `${key} :: ${String(nth)}`;
  });
}

/**
 * The runs that changed the document in a sweep without a move, `control`, and change nothing in
 * the same sweep after one (`PreparedMove`), with the reason the editor gave, if it gave one.
 */
export function declinedAfterMove(control: readonly SweepRow[], moved: readonly SweepRow[]) {
  const changed = new Set(runKeys(control).filter((_, i) => control[i]?.changed));
  return runKeys(moved).flatMap((key, i) => {
    const row = moved[i];
    return row && !row.changed && changed.has(key) ? [`${key}: ${row.refusal ?? 'no reason'}`] : [];
  });
}

// The writer's undo takes back their own move first, and the sweep's redo then has none to redo:
// after a move by the swept writer, the history actions are not compared with the control.
const HISTORY = /:: (key :: (Mod-z|Mod-y|Mod-Shift-z)|\w+ :: (\w+ > )?history > (undo|redo)) ::/;

/**
 * Every action an editor is offered at every kind of place of a regression document, swept in a
 * room without a move and again after `move` by each writer (`PreparedMove`): by who moved, the
 * runs that changed the document without the move and nothing after it, and the runs the room
 * cut the writer off at.
 */
export async function sweepAfterMoves(name: string, move: PreparedMove['move']) {
  const file = sweptDocument(name);
  // Without a move, with the same drops, as the runs after it.
  const control = await sweepActions(file, OTHER, { dropInContent: true });
  const after = async (by: PreparedMove['by']) => {
    const runs = await sweepActions(file, OTHER, { prepared: { move, by } });
    const declined = declinedAfterMove(control, runs);
    return {
      declined: by === 'writer' ? declined.filter((run) => !HISTORY.test(run)) : declined,
      cutOff: runs.filter((run) => run.cutOff),
    };
  };
  const found = {
    changed: control.filter((run) => run.changed).length,
    after: { other: await after('other'), writer: await after('writer') },
  };
  return found;
}

/**
 * The actions offered at some place that changed nothing at any: neither the document, nor the
 * selection, nor a dialog opened, beside those acting outside the document.
 */
export function idleActions(rows: readonly SweepRow[]): string[] {
  const acting = new Set<string>();
  const offered = new Set<string>();
  for (const row of rows) {
    const key = `${row.source}: ${row.id}`;
    offered.add(key);
    if (row.changed || row.dialog || row.moved) acting.add(key);
  }
  return [...offered].filter(
    (key) => !acting.has(key) && !OUTSIDE_THE_DOCUMENT.has(key.split(' > ').at(-1) ?? ''),
  );
}

/** A writer who may only suggest. */
export const SUGGEST_ONLY: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

/** A writer who may edit and decide, suggesting. */
export const EDITOR_SUGGESTING: WriterRights = { ...OTHER, suggesting: true };

/**
 * The regression documents the sweeps run on, in groups of about the same run time: one of each
 * kind of content, and the long mixed one left out, whose places the others have.
 */
export const SWEPT_DOCUMENTS = {
  tables: ['table-rich-cells', 'footnotes-in-structures', 'table-merged-cells'],
  references: ['nested-lists', 'cross-references', 'columns', 'scripts'],
  // The longest swept document, swept by a writer who may only suggest alone.
  numbers: ['block-numbers'],
  objects: [
    'figures',
    'people-and-abbreviations',
    'code-blocks',
    'math',
    'contents-lists',
    'template-blocks-and-variables',
    'comments-and-suggestions',
  ],
} as const;

const documents = join(import.meta.dirname, 'fixtures/documents');

// The rows of a long table a sweep keeps, its caption aside: as many kinds of place as all of them,
// at a fraction of the cost of running each action against them.
const TABLE_ROWS = 6;

// A top-level block with a long table's later rows left out.
const excerpt = (node: StoredNode): StoredNode =>
  node.type === 'table' && (node.content?.length ?? 0) > TABLE_ROWS + 1
    ? { ...node, content: node.content?.slice(0, TABLE_ROWS + 1) }
    : node;

/** A regression document by its name, its long tables cut to their first rows. */
export function sweptDocument(name: string): DocumentFile {
  const file = readDocumentFixture(join(documents, `${name}.json`));
  return {
    ...file,
    sections: file.sections.map((section) => ({
      ...section,
      content: section.content.map(excerpt),
    })),
  };
}

// The writers swept at other writers' pending suggestions besides one who may only suggest, by
// what they may do.
const OTHER_WRITERS: readonly (readonly [string, WriterRights])[] = [
  ['an editor who edits directly', OTHER],
  ['a writer who may edit but not decide', { ...OTHER, decide: false }],
  ['an editor who suggests', EDITOR_SUGGESTING],
  [
    'a writer who may edit but not decide, suggesting',
    { ...OTHER, decide: false, suggesting: true },
  ],
];

/**
 * The writers swept at other writers' pending suggestions in a regression document: one who may
 * only suggest, and one of the other four kinds, in turn from one document to the next, so each
 * kind meets several documents and the sweep's run time stays in hand.
 */
export function writersAtSuggestions(name: string): (readonly [string, WriterRights])[] {
  const names: readonly string[] = Object.values(SWEPT_DOCUMENTS).flat();
  const index = names.indexOf(name);
  const other = OTHER_WRITERS[Math.max(0, index) % OTHER_WRITERS.length];
  return [['a writer who may only suggest', SUGGEST_ONLY], ...(other ? [other] : [])];
}
