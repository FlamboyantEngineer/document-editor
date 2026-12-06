// Lists of contents: a table of contents, lists of figures, tables, code and equations, and any
// kind of list a host configures, drawn live from the document's catalog. A plugin keeps the
// catalog and hands each list block its rows, with the page the layout shows each entry on; the
// list's node view draws them, and an entry takes the reader to what it names.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import type { Decoration, DecorationSet, EditorView, NodeViewConstructor } from 'prosemirror-view';
import type { ContentsList } from '../layout-engine/blocks/types.js';
import {
  type CatalogEntry,
  type ContentsKind,
  type DocumentCatalog,
  type FontStacks,
  formatAbbreviationTargetId,
  getContentsListProperties,
  type TemplateFile,
} from '../model/index.js';
import { type CitationHref, referencePrintHref } from '../model/schema/reference-mark.js';
import { getPageMap, type PageMap } from '../pagination/page-map.js';
import {
  type ContentsGroup,
  type ContentsState,
  decorate,
  type InnerState,
  type Kinds,
  listGroups,
  stateOf,
} from './contents-listing.js';
import { kindsOf, listLook, listOf } from './contents-look.js';
import { hasContents } from './contents-presence.js';
import {
  type ContentsDrawing,
  type ContentsLabels,
  type ContentsRows,
  copyRows,
  draw,
  drawnIn,
  partRows,
  rowsIn,
} from './contents-view.js';
import { followsLink } from './link-follow.js';

export { CONTENTS_LABELS } from '../model/contents/contents-labels.js';
export type { ContentsGroup } from './contents-listing.js';
export type { ContentsLabels } from './contents-view.js';

/** How lists of contents are drawn. */
export interface ContentsOptions {
  /** The document's resolved template, which numbers what the lists show. */
  template: () => TemplateFile;
  /**
   * Kinds of list to add, or to use in place of a default one of the same key. A list block's
   * `tocType` names its kind; a block naming none the editor knows lists headings.
   */
  kinds?: Readonly<Record<string, ContentsKind>> | undefined;
  /** Labels in place of the default ones, by kind. */
  labels?: Readonly<Record<string, Partial<ContentsLabels>>> | undefined;
  /** The fonts the host serves itself, by the family name a template uses. */
  fontStacks?: FontStacks | undefined;
  /**
   * Where an entry that stands for a citation of another document opens, in a new tab; such an
   * entry is plain text without it, or when it gives nothing (DOCE-CONTENTS-2.11).
   */
  citationHref?: CitationHref | undefined;
}

export type { ContentsState } from './contents-listing.js';

/** The catalog a contents plugin keeps; marks a transaction that draws the lists again. */
export const contentsKey = new PluginKey<ContentsState>('contents');

// The rows a plugin state draws, each entry on the page the layout shows it on, once for each
// state and layout: the catalog counts a section as one page, the layout knows where pages break.
const onLayout = new WeakMap<ContentsState, WeakMap<PageMap, DecorationSet>>();

type ContentsDecorations = (state: EditorState, map?: PageMap) => DecorationSet | null;

// What a contents plugin answers for the views, the layout engine and print, beside its state.
interface ContentsHooks {
  readonly decorationsFor: ContentsDecorations;
  readonly groups: GroupsOf;
  readonly drawingOf: DrawingOf;
  readonly listOf: ListOf;
}

// Each contents plugin's hooks, set when it is made.
const pluginHooks = new WeakMap<Plugin<ContentsState>, ContentsHooks>();

// The hooks of the state's contents plugin; none without one.
function hooksOf(state: EditorState): ContentsHooks | undefined {
  const plugin = contentsKey.get(state);
  return plugin && pluginHooks.get(plugin);
}

const isInner = (value: ContentsState): value is InnerState => 'listing' in value;

// The state a contents plugin keeps is always its inner state, from `stateOf`.
function innerOf(value: ContentsState): InnerState {
  if (!isInner(value)) throw new Error('A contents state is made by its plugin.');
  return value;
}

/** The contents plugin's decorations with page numbers from the view that is drawing them. */
export function contentsDecorations(state: EditorState, map: PageMap): DecorationSet | null {
  return hooksOf(state)?.decorationsFor(state, map) ?? null;
}

function pagedDecorations(
  state: EditorState,
  { value, kinds }: { readonly value: ContentsState; readonly kinds: Kinds },
  map: PageMap,
): DecorationSet {
  const layouts = onLayout.get(value) ?? new WeakMap<PageMap, DecorationSet>();
  const cached = layouts.get(map);
  if (cached) return cached;
  const { listing } = innerOf(value);
  const catalog = Object.fromEntries(
    Object.entries(listing.catalog).map(([key, entries]) => [
      key,
      entries.map((entry) => ({ ...entry, page: map.pageAt(entry.pos)?.number ?? entry.page })),
    ]),
  );
  const set = decorate(state.doc, { catalog, lists: listing.lists }, kinds);
  layouts.set(map, set);
  onLayout.set(value, layouts);
  return set;
}

/** Takes the reader to what an entry names, with the caret at its start. */
function goTo(view: EditorView, entry: CatalogEntry) {
  const { doc } = view.state;
  const pos = Math.min(entry.pos + 1, doc.content.size);
  view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(pos))).scrollIntoView());
  view.focus();
}

/**
 * Follows an abbreviation to its entry in a list of abbreviations, on a click in a read document
 * or a Ctrl or Cmd click in an edited one; false when no list shows its entry.
 */
function followAnchor(view: EditorView, node: ProseMirrorNode, event: MouseEvent): boolean {
  if (node.type.name !== 'abbreviation_reference' || !followsLink(view, event)) return false;
  const target = view.dom.ownerDocument.getElementById(
    formatAbbreviationTargetId(String(node.attrs.entryId)),
  );
  if (!target || !view.dom.contains(target)) return false;
  event.preventDefault();
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return true;
}

/** The catalog a contents plugin keeps in a state, or null without one. */
export function contentsCatalog(state: EditorState): DocumentCatalog | null {
  return contentsKey.getState(state)?.catalog ?? null;
}

/**
 * The groups the list of contents at a position may show (DOCE-CONTENTS-2.11), with their
 * headings and whether it shows each; none for a kind that does not group or without a plugin.
 */
export function listContentsGroupsAt(state: EditorState, pos: number): ContentsGroup[] {
  const node = state.doc.nodeAt(pos);
  const groups = hooksOf(state)?.groups;
  return node?.type.name === 'toc_block' && groups ? groups(state, node) : [];
}

type GroupsOf = (state: EditorState, node: ProseMirrorNode) => ContentsGroup[];
type ListOf = (state: EditorState, node: ProseMirrorNode) => ContentsList | undefined;

/**
 * What the list of contents block shows in a state, as the layout engine lays it out
 * (DOCE-PAGINATION-10.11); none without a contents plugin.
 */
export function contentsListOf(
  state: EditorState,
  node: ProseMirrorNode,
): ContentsList | undefined {
  const listed = hooksOf(state)?.listOf;
  return listed?.(state, node);
}

/** The rows the list of contents at a position shows; none without a contents plugin. */
export function contentsRowsAt(state: EditorState, pos: number): ContentsRows {
  const node = state.doc.nodeAt(pos);
  const rows = rowsIn(
    contentsKey.getState(state)?.decorations.find(pos, pos + (node?.nodeSize ?? 0)) ?? [],
  );
  return node ? partRows(rows, node) : rows;
}

// What a list block draws, by its kind: the kind's labels and title, its levels' leaders and
// custom properties, from the template.
function drawingWith(options: Omit<ContentsOptions, 'kinds'> & { kinds: Kinds }) {
  const { citationHref, fontStacks } = options;
  const look = listLook(options);
  const href = (entry: CatalogEntry) =>
    citationHref && entry.cites ? referencePrintHref(entry.cites, citationHref) : null;
  return (node: ProseMirrorNode, rows: ContentsRows): ContentsDrawing => {
    const { list, labels, leaders, showPage } = look(node);
    return {
      rows,
      labels,
      leaders,
      properties: getContentsListProperties(list, fontStacks),
      showPage,
      href,
    };
  };
}

type DrawingOf = (node: ProseMirrorNode, decorations: readonly Decoration[]) => PrintedContents;

/**
 * What a list of contents block draws, as data a viewer or a print draws it from
 * (DOCE-PAGINATION-13.2): its kind, labels, leaders and properties, its rows as its decorations
 * hand them (a split part's range of them), each citation row's address, and the lines the layout
 * engine laid them out on.
 */
export interface PrintedContents extends Omit<ContentsDrawing, 'href'> {
  /** The list's kind (`data-contents-type`). */
  readonly type: string;
  /** Where each row opens, by index, for a row that stands for a citation; null otherwise. */
  readonly hrefs: readonly (string | null)[];
}

// What a list block draws, as data, from the rows its decorations hand it, a split part's range of
// them, and the lines the engine laid them out on.
function printedWith(drawingFor: ReturnType<typeof drawingWith>, kinds: Kinds): DrawingOf {
  return (node, decorations) => {
    const { href, ...drawing } = drawingFor(node, partRows(rowsIn(decorations), node));
    return {
      ...drawing,
      type: kinds.of(node),
      hrefs: drawing.rows.entries.map((entry, index) => href(entry, index)),
      drawn: drawnIn(decorations),
    };
  };
}

/**
 * What the list of contents block draws with the decorations it is drawn with, as data; none
 * without a contents plugin in the state.
 */
export function printedContents(
  state: EditorState,
  node: ProseMirrorNode,
  decorations: readonly Decoration[],
): PrintedContents | undefined {
  return hooksOf(state)?.drawingOf(node, decorations);
}

/**
 * Lists of contents drawn from the document under its template: a plugin that keeps the catalog
 * and draws each `toc_block` with its node view, in every view it runs in. After the template
 * changes, a host dispatches a transaction with `contentsKey` meta to draw them again.
 */
export function createContents({
  template,
  kinds: added = {},
  labels = {},
  fontStacks,
  citationHref,
}: ContentsOptions): Plugin<ContentsState> {
  const kinds = kindsOf(added, labels);
  const drawingFor = drawingWith({ template, kinds, labels, fontStacks, citationHref });
  const look = listLook({ template, kinds, labels });
  const view: NodeViewConstructor = (...[node, editor, , decorations]) => {
    const dom = document.createElement('div');
    dom.className = 'de-contents';
    dom.contentEditable = 'false';
    let current = node;
    let rows = partRows(rowsIn(decorations), node);
    // An entry clicked follows the links' rule; one chosen with the keys always goes.
    const navigate = (index: number, event?: MouseEvent) => {
      if (event && !followsLink(editor, event)) return;
      const entry = rows.entries[index];
      if (entry) goTo(editor, entry);
    };
    const render = (next: ProseMirrorNode, decos: readonly Decoration[]) => {
      current = next;
      rows = partRows(rowsIn(decos), next);
      dom.dataset.contentsType = kinds.of(next);
      draw(dom, next, { ...drawingFor(next, rows), navigate, drawn: drawnIn(decos) });
    };
    render(node, decorations);
    return {
      dom,
      update: (next, decos) => {
        if (next.type !== current.type) return false;
        render(next, decos);
        return true;
      },
      ignoreMutation: () => true,
      stopEvent: (event) => ['mousedown', 'click', 'keydown'].includes(event.type),
    };
  };
  const counter = { builds: 0 };
  const decorationsFor: ContentsDecorations = (state, map) => {
    const value = contentsKey.getState(state);
    if (!value || !hasContents(state.doc)) return null;
    return pagedDecorations(state, { value, kinds }, map ?? getPageMap(state));
  };
  const plugin = new Plugin<ContentsState>({
    key: contentsKey,
    state: {
      init: (_config, state) => stateOf({ doc: state.doc, template: template(), kinds, counter }),
      apply: (tr, value) => {
        if (tr.getMeta(contentsKey)) {
          return stateOf({ doc: tr.doc, template: template(), kinds, counter });
        }
        if (!tr.docChanged) return value;
        const from = { state: innerOf(value), tr };
        return stateOf({ doc: tr.doc, template: template(), kinds, counter, from });
      },
    },
    props: {
      decorations: decorationsFor,
      nodeViews: { toc_block: view },
      handleClickOn: (...[editor, , node, , event]) => followAnchor(editor, node, event),
      handleDOMEvents: { copy: copyRows },
    },
  });
  pluginHooks.set(plugin, {
    decorationsFor,
    groups: (state, node) => {
      const value = contentsKey.getState(state);
      return value ? listGroups(value, node, kinds) : [];
    },
    drawingOf: printedWith(drawingFor, kinds),
    listOf: (state, node) => {
      const value = contentsKey.getState(state);
      return value ? listOf(node, { catalog: value.catalog, kinds, look }) : undefined;
    },
  });
  return plugin;
}
