// The clipboard on the pages. A copy, a cut or a drag takes the canonical selection's content,
// whole blocks with no page between them, where the pages' own slice would hold the pages it
// crosses and the parts of split blocks (DOCE-PAGINATION-7.11). The canonical plugins then make
// of it, and of a paste or a drop, what they would on a view of the canonical state: the slice and
// the text they copy, the HTML and text they transform, the text they parse and the slice they
// transform, on the canonical view, with their parser and serializer (DOCE-PAGINATION-7.15).

import {
  DOMParser,
  DOMSerializer,
  type ParseOptions,
  type ResolvedPos,
  type Schema,
  type Slice,
} from 'prosemirror-model';
import type { Plugin } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import type { EditorProps, EditorView } from 'prosemirror-view';
import { joinSliceContent } from '../model/index.js';
import { copiedSectionSlice } from '../model/pagination/page-slice.js';
import { requireDefined } from '../utils/value-guards.js';
import { type CanonicalPluginsSource, canonicalViewOf } from './canonical-plugins.js';
import { canonicalSelection } from './selection-mirror.js';

type Props = EditorProps;
type Step<T> = (plugin: Plugin, value: T, canonical: EditorView) => T;

// Each canonical plugin's transform of a pasted value, in order, on the canonical view.
function transformed<T>(
  source: CanonicalPluginsSource,
  view: EditorView,
  { value, step }: { value: T; step: Step<T> },
) {
  const canonical = canonicalViewOf(view, source);
  return source
    .canonical()
    .plugins.reduce((current, plugin) => step(plugin, current, canonical), value);
}

interface PastedText {
  readonly text: string;
  readonly $context: ResolvedPos;
  readonly plain: boolean;
}

// The first canonical plugin's parse of pasted text, in the canonical document at the paste.
function parsedText(
  source: CanonicalPluginsSource,
  view: EditorView,
  { text, $context, plain }: PastedText,
): Slice | null {
  const canonical = source.canonical();
  const at = source.map().toCanonical($context.pos);
  if (at === null) return null;
  const $at = canonical.doc.resolve(at);
  const canonicalView = canonicalViewOf(view, source);
  for (const plugin of canonical.plugins) {
    const slice = plugin.props.clipboardTextParser?.call(plugin, text, $at, plain, canonicalView);
    if (slice) return slice;
  }
  return null;
}

// What the pages copy: the content of the canonical selection theirs stands for. A slice that is
// not the selection's, as a dragged node's, or whose selection maps nowhere, is taken as the blocks
// its pages hold.
function copiedSlice(source: CanonicalPluginsSource, view: EditorView, slice: Slice): Slice {
  const { selection, doc } = view.state;
  const map = source.map();
  const own = doc === map.projection && slice.eq(selection.content());
  const mapped = own ? canonicalSelection(map, selection, source.canonical().doc) : null;
  return mapped
    ? copiedSectionSlice(mapped.content(), mapped.$from, source.rules())
    : joinSliceContent(slice, source.rules());
}

// The first canonical plugin's text of a copied slice; none leaves the text to the view.
function copiedText(source: CanonicalPluginsSource, view: EditorView, slice: Slice): string {
  const canonical = canonicalViewOf(view, source);
  for (const plugin of source.canonical().plugins) {
    const text = plugin.props.clipboardTextSerializer?.call(plugin, slice, canonical);
    if (text) return text;
  }
  return '';
}

/** Copies the highlighted canonical cells. On the pages a click leaves a caret, and a drag can
 * leave a native text range across other cells and the page break. */
/** Whether a DOM event is a copy, cut or paste event, which carries the clipboard's data. */
export const isClipboardEvent = (event: Event): event is ClipboardEvent => 'clipboardData' in event;

export function copySelectedCells(
  source: CanonicalPluginsSource,
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const { selection } = source.canonical();
  const data = event.clipboardData;
  const cut = event.type === 'cut';
  if (!data || (cut && !view.editable) || !(selection instanceof CellSelection)) return false;
  const { dom, text } = view.serializeForClipboard(selection.content());
  data.clearData();
  data.setData('text/html', dom.innerHTML);
  data.setData('text/plain', text);
  event.preventDefault();
  if (cut)
    source.dispatch(
      source.canonical().tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'),
    );
  return true;
}

// The first canonical plugin's parser of pasted HTML, else the schema's.
function canonicalParser(schema: Schema, source: CanonicalPluginsSource): DOMParser {
  const parser = new DOMParser(schema, DOMParser.fromSchema(schema).rules);
  const parse = parser.parseSlice.bind(parser);
  parser.parseSlice = (dom: globalThis.Node, options?: ParseOptions) => {
    const own = source.canonical().plugins.find((plugin) => plugin.props.clipboardParser);
    const canonical = own?.props.clipboardParser;
    return canonical ? canonical.parseSlice(dom, options) : parse(dom, options);
  };
  return parser;
}

// The first canonical plugin's serializer of copied content, else the schema's.
function canonicalSerializer(schema: Schema, source: CanonicalPluginsSource): DOMSerializer {
  const { nodes, marks } = DOMSerializer.fromSchema(schema);
  const serializer = new DOMSerializer(nodes, marks);
  const serialize = serializer.serializeFragment.bind(serializer);
  serializer.serializeFragment = (fragment, options, target) => {
    const own = source.canonical().plugins.find((plugin) => plugin.props.clipboardSerializer);
    const canonical = own?.props.clipboardSerializer;
    return canonical
      ? canonical.serializeFragment(fragment, options, target)
      : serialize(fragment, options, target);
  };
  return serializer;
}

type ClipboardProps = Pick<
  Props,
  | 'clipboardParser'
  | 'clipboardSerializer'
  | 'transformCopied'
  | 'clipboardTextSerializer'
  | 'transformPastedHTML'
  | 'transformPastedText'
  | 'transformPasted'
  | 'clipboardTextParser'
>;

/** The canonical plugins' clipboard props, for a projection plugin. */
export function canonicalClipboard(source: CanonicalPluginsSource, schema: Schema): ClipboardProps {
  // With no canonical parse, the view's own parse of the text stands, as ProseMirror's does.
  const parse = (view: EditorView, pasted: PastedText) =>
    requireDefined(parsedText(source, view, pasted), 'parsedText(source, view, pasted)');
  return {
    clipboardParser: canonicalParser(schema, source),
    clipboardSerializer: canonicalSerializer(schema, source),
    transformCopied: (slice, view) =>
      transformed(source, view, {
        value: copiedSlice(source, view, slice),
        step: (plugin, value, canonical) =>
          plugin.props.transformCopied?.call(plugin, value, canonical) ?? value,
      }),
    clipboardTextSerializer: (slice, view) => copiedText(source, view, slice),
    transformPastedHTML: (html, view) =>
      transformed(source, view, {
        value: html,
        step: (plugin, value, canonical) =>
          plugin.props.transformPastedHTML?.call(plugin, value, canonical) ?? value,
      }),
    transformPastedText: (text, plain, view) =>
      transformed(source, view, {
        value: text,
        step: (plugin, value, canonical) =>
          plugin.props.transformPastedText?.call(plugin, value, plain, canonical) ?? value,
      }),
    // A slice that holds pages, as another view of pages copied it, would add a page to a section.
    transformPasted: (slice, view, plain) =>
      transformed(source, view, {
        value: joinSliceContent(slice, source.rules()),
        step: (plugin, value, canonical) =>
          plugin.props.transformPasted?.call(plugin, value, canonical, plain) ?? value,
      }),
    clipboardTextParser: (...[text, $context, plain, view]) =>
      parse(view, { text, $context, plain }),
  };
}
