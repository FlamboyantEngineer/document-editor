// The canonical state's plugins, run through the pages. No view holds the canonical state: the
// view that renders the projection stands in for one (`createCanonicalView`). The canonical plugins'
// views run on it, and are updated as the canonical state changes; their keys, text input, clicks
// and DOM events run on it, with positions mapped, before the projection's own handling. A press
// stays the projection's: it places the caret on the pages, or starts a cell drag across them.

import { Mark, type Node as ProseMirrorNode, type Schema, type Slice } from 'prosemirror-model';
import {
  type EditorState,
  Plugin,
  type PluginView,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { tableEditingKey } from 'prosemirror-tables';
import type { DOMEventMap, EditorProps, EditorView } from 'prosemirror-view';
import type { FragmentRules } from '../model/index.js';
import { isNumber, isString } from '../utils/value-guards.js';
import { canonicalClipboard, copySelectedCells, isClipboardEvent } from './canonical-clipboard.js';
import {
  canonicalAttributes,
  canonicalDrop,
  canonicalKeyPress,
  canonicalScroll,
  clickOn,
  clickOnNode,
} from './canonical-handlers.js';
import { createCanonicalView } from './canonical-view.js';
import type { ProjectionMap } from './projection-map.js';

/** What the canonical plugins run on, and how their input reaches the canonical state. */
export interface CanonicalPluginsSource {
  canonical(): EditorState;
  map(): ProjectionMap;
  /** The rules the pages' fragments join by. */
  rules(): FragmentRules;
  /** Takes a canonical transaction and shows it on the pages at once. */
  dispatch(tr: Transaction): void;
  /**
   * Readies the canonical state for input: the selection the pages show, mirrored there, read from
   * the browser first unless the view has just read it (`fromDom: false`).
   */
  prepare(options?: { readonly fromDom?: boolean }): void;
}

// The DOM events handed to the canonical plugins. A press starts the projection's own cell drag
// first, so the canonical cell drag (`tableEditing`) does not take it. A drop and a paste are
// among them: a plugin that tells content moved within the document from content pasted into it
// does so by the drop it saw.
const DOM_EVENTS = [
  'mousedown',
  'mousemove',
  'mouseleave',
  'beforeinput',
  'compositionstart',
  'compositionend',
  'focus',
  'blur',
  'copy',
  'cut',
  'contextmenu',
  'dragstart',
  'drop',
  'paste',
  'mouseup',
  'dblclick',
] as const;

type Props = EditorProps;
type DomHandlers = NonNullable<Props['handleDOMEvents']>;
type Handler = (plugin: Plugin, view: EditorView) => boolean | void | undefined;

// Each projection view as its canonical view.
const canonicalViews = new WeakMap<EditorView, EditorView>();

/** The canonical view of a projection view, the same one each time (`createCanonicalView`). */
export function canonicalViewOf(view: EditorView, source: CanonicalPluginsSource): EditorView {
  let canonical = canonicalViews.get(view);
  if (!canonical) {
    canonical = createCanonicalView(view, source);
    canonicalViews.set(view, canonical);
  }
  return canonical;
}

// How input readies the canonical state: by the selection the browser shows, read first; by the
// selection the view holds, which it has just read; or not at all.
type Input = 'read' | 'held' | false;

/** An event for the canonical plugins: which of them take it, and how each is handed it. */
interface Offer {
  readonly has: (plugin: Plugin) => boolean;
  readonly handle: Handler;
}

// Whether a canonical plugin handles an event, in order, on the canonical view; input that acts on
// the selection has the selection the pages show mirrored first. With no plugin that takes it,
// nothing is done, so typing costs nothing more.
export function offered(
  view: EditorView,
  source: CanonicalPluginsSource,
  { has, handle, input }: Offer & { readonly input: Input },
): boolean {
  const takers = source.canonical().plugins.filter(has);
  if (takers.length === 0) return false;
  if (input) source.prepare({ fromDom: input === 'read' });
  const canonical = canonicalViewOf(view, source);
  return takers.some((plugin) => handle(plugin, canonical) === true);
}

// Whether a canonical plugin handles input, with the selection the pages show mirrored first.
export const handled = (view: EditorView, source: CanonicalPluginsSource, offer: Offer) =>
  offered(view, source, { ...offer, input: 'read' });

// The canonical plugins' views, started on the canonical view and updated as its state changes
// and as the pages change under it, as a layout redraws them, so a view that paints the DOM, such
// as code highlighting, paints the pages shown.
function pluginViews(view: EditorView, source: CanonicalPluginsSource): PluginView {
  const canonical = canonicalViewOf(view, source);
  let shown = source.canonical();
  let pages = view.state.doc;
  const start = (state: EditorState) =>
    state.plugins.flatMap((plugin) => (plugin.spec.view ? [plugin.spec.view(canonical)] : []));
  let views = start(shown);
  const stop = () => {
    for (const started of views) started.destroy?.();
  };
  return {
    update(updated) {
      const now = source.canonical();
      const redrawn = updated.state.doc !== pages;
      pages = updated.state.doc;
      if (now === shown && !redrawn) return;
      const previous = shown;
      shown = now;
      if (now.plugins === previous.plugins) {
        for (const started of views) started.update?.(canonical, previous);
        return;
      }
      stop();
      views = start(now);
    },
    destroy: stop,
  };
}

// Text typed on the pages, offered to the canonical plugins, as input rules read it. It arrives as
// the view reads the browser's change, with the selection: reading the browser again there would
// show the pages without the text, and draw it back after (DOCE-PAGINATION-7.19). Text no plugin
// takes is typed on the canonical state when the pages cannot type it as the canonical state would
// (`typedOnCanonical`).
function textInput(source: CanonicalPluginsSource): NonNullable<Props['handleTextInput']> {
  return (view, ...[from, to, text]) =>
    offered(view, source, {
      input: 'held',
      has: (plugin) => Boolean(plugin.props.handleTextInput),
      handle(plugin, canonical) {
        const map = source.map();
        const range = typedRange(map, from, to);
        if (!range) return false;
        const { start, end } = range;
        const typed = () => source.canonical().tr.insertText(text, start, end);
        return plugin.props.handleTextInput?.call(plugin, canonical, start, end, text, typed);
      },
    }) || typedOnCanonical(source, { pages: view.state.doc, from, to }, text);
}

// A caret has one position even where splitting a code block left a newline off the pages.
function typedRange(map: ProjectionMap, from: number, to: number) {
  const start = map.toCanonical(from);
  const end = from === to ? start : map.toCanonical(to);
  return start === null || end === null ? null : { start, end };
}

// At a split the continuation sees only the formatting on its right, and the head cannot
// tell whether a non-inclusive mark such as a link continues on the next page.
function differentMarks(map: ProjectionMap, pos: number): boolean {
  const here = map.projection.resolve(pos);
  if (!isNumber(here.parent.attrs.splitPartIndex)) return false;
  if (here.parentOffset !== 0 && here.parentOffset !== here.parent.content.size) return false;
  const at = map.toCanonical(pos);
  return at !== null && !Mark.sameSet(here.marks(), map.canonical.resolve(at).marks());
}

// Types text no plugin took on the canonical state, where every block stands whole: over a range
// that joins blocks (DOCE-EDITING-2.16), or with the marks the canonical state holds for the next
// text, such as bold turned on at the caret or a shortcut's closed mark. False otherwise, so the
// pages type it as usual.
function typedOnCanonical(
  source: CanonicalPluginsSource,
  {
    pages,
    from,
    to,
  }: { readonly pages: ProseMirrorNode; readonly from: number; readonly to: number },
  text: string,
): boolean {
  const joins = from !== to && !pages.resolve(from).sameParent(pages.resolve(to));
  const whole = joins || (from === to && differentMarks(source.map(), from));
  if (!whole && !source.canonical().storedMarks) return false;
  source.prepare({ fromDom: false });
  const state = source.canonical();
  const range = typedRange(source.map(), from, to);
  if ((!whole && !state.storedMarks) || !range) return false;
  const { start, end } = range;
  // The browser may hand back text already there with the new text, such as a space at the end of
  // a line: that keeps its own marks, and only what is new takes the held ones.
  const kept = joins ? 0 : sharedStart(state.doc.textBetween(start, end), text);
  // Text over selected cells replaces the selection, written once in its first cell.
  const tr =
    state.selection instanceof TextSelection
      ? state.tr.insertText(text.slice(kept), start + kept, end)
      : state.tr.insertText(text);
  source.dispatch(tr.scrollIntoView());
  return true;
}
const plain = (char: string | undefined) => (char === '\u00a0' ? ' ' : char);

// How many characters two texts start with alike, a no-break space matching a space.
function sharedStart(was: string, typed: string): number {
  let index = 0;
  while (index < was.length && index < typed.length && plain(was[index]) === plain(typed[index]))
    index += 1;
  return index;
}

type DomEventName = (typeof DOM_EVENTS)[number];

// A plugin's handler of one DOM event.
function handlerOf<K extends DomEventName>(plugin: Plugin, name: K): DomHandlers[K] {
  const handlers: DomHandlers = plugin.props.handleDOMEvents ?? {};
  return handlers[name];
}

function domEvent<K extends DomEventName>(source: CanonicalPluginsSource, name: K) {
  return (view: EditorView, event: DOMEventMap[K]) =>
    offered(view, source, {
      has: (plugin) =>
        Boolean(plugin.props.handleDOMEvents?.[name]) &&
        !(name === 'mousedown' && plugin.spec.key === tableEditingKey),
      handle: (plugin, canonical) =>
        handlerOf(plugin, name)?.call(plugin, canonical, event) ?? undefined,
      input: false,
    }) ||
    ((name === 'copy' || name === 'cut') &&
      isClipboardEvent(event) &&
      copySelectedCells(source, view, event));
}

function domEvents(source: CanonicalPluginsSource): DomHandlers {
  return Object.fromEntries(DOM_EVENTS.map((name) => [name, domEvent(source, name)]));
}

/** The canonical plugins' keys, run on the canonical view of the projection view. */
export function canonicalKeys(source: CanonicalPluginsSource) {
  return (view: EditorView, event: KeyboardEvent): boolean =>
    handled(view, source, {
      has: (plugin) => Boolean(plugin.props.handleKeyDown),
      handle: (plugin, canonical) => plugin.props.handleKeyDown?.call(plugin, canonical, event),
    });
}

/** The canonical plugins' paste handlers, run on the canonical view of the projection view. */
export function canonicalPaste(source: CanonicalPluginsSource) {
  return (view: EditorView, event: ClipboardEvent, slice: Slice): boolean =>
    handled(view, source, {
      has: (plugin) => Boolean(plugin.props.handlePaste),
      handle: (plugin, canonical) =>
        plugin.props.handlePaste?.call(plugin, canonical, event, slice),
    });
}

type NodeViews = NonNullable<Props['nodeViews']>;
type NodeViewConstructor = NodeViews[string];

// Each canonical node view as drawn on a projection's pages, the same one each time.
const drawnNodeViews = new WeakMap<
  CanonicalPluginsSource,
  WeakMap<NodeViewConstructor, NodeViewConstructor>
>();

// A canonical node view drawn on the pages: it sees the canonical view, and its node's canonical
// position.
function onPages(make: NodeViewConstructor, source: CanonicalPluginsSource): NodeViewConstructor {
  let drawnBy = drawnNodeViews.get(source);
  if (!drawnBy) {
    drawnBy = new WeakMap();
    drawnNodeViews.set(source, drawnBy);
  }
  let drawn = drawnBy.get(make);
  if (!drawn) {
    drawn = (node, view, ...[getPos, ...rest]) => {
      const canonicalPos = () => {
        const pos = getPos();
        return pos === undefined ? undefined : (source.map().toCanonical(pos, 1) ?? undefined);
      };
      return make(node, canonicalViewOf(view, source), canonicalPos, ...rest);
    };
    drawnBy.set(make, drawn);
  }
  return drawn;
}

// The canonical plugins' node views, drawn on the pages.
function canonicalNodeViews(source: CanonicalPluginsSource): NodeViews {
  const views: Record<string, NodeViewConstructor> = {};
  for (const plugin of source.canonical().plugins) {
    for (const [name, make] of Object.entries(plugin.props.nodeViews ?? {})) {
      views[name] ??= onPages(make, source);
    }
  }
  return views;
}

// The canonical plugins' node views, read from the plugins the canonical state has as the view
// builds its node views, which is only once the projection holds it.
function lazyNodeViews(source: CanonicalPluginsSource): NodeViews {
  const current = () => canonicalNodeViews(source);
  return new Proxy<NodeViews>(
    {},
    {
      ownKeys: () => Reflect.ownKeys(current()),
      getOwnPropertyDescriptor: (_target, key) => Reflect.getOwnPropertyDescriptor(current(), key),
      get: (_target, key) => (isString(key) ? current()[key] : undefined),
      has: (_target, key) => Reflect.has(current(), key),
    },
  );
}

/**
 * A projection plugin that runs the canonical plugins' views on the canonical view, and hands
 * them text input, clicks, drops, key presses, scrolling and DOM events, and gives the editor
 * their attributes; keys and paste go through `canonicalKeys` and
 * `canonicalPaste`, in the projection's own order.
 */
export function canonicalPlugins(source: CanonicalPluginsSource, schema: Schema): Plugin {
  return new Plugin({
    view: (view) => pluginViews(view, source),
    props: {
      nodeViews: lazyNodeViews(source),
      handleTextInput: textInput(source),
      handleClick: clickOn(source, 'handleClick'),
      handleDoubleClick: clickOn(source, 'handleDoubleClick'),
      handleTripleClick: clickOn(source, 'handleTripleClick'),
      handleClickOn: clickOnNode(source, 'handleClickOn'),
      handleDoubleClickOn: clickOnNode(source, 'handleDoubleClickOn'),
      handleTripleClickOn: clickOnNode(source, 'handleTripleClickOn'),
      handleDrop: canonicalDrop(source),
      handleKeyPress: canonicalKeyPress(source),
      handleScrollToSelection: canonicalScroll(source),
      attributes: canonicalAttributes(source),
      handleDOMEvents: domEvents(source),
      ...canonicalClipboard(source, schema),
    },
  });
}
