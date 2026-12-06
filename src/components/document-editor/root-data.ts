// The editor root's data attributes: how it shows the document, and what its debugging shows.

import type { LayoutState } from '../../pagination/index.js';
import { customPropertiesStyle, type MeasuredStyle } from '../measured-style.js';
import type { DocumentEditorDebug, DocumentEditorProps } from './document-editor.js';
import type { PagesFontsState } from './use-pages-fonts.js';

/** The parts of the layout debugging shown: `true` shows the pages'. */
export function debugParts(debug: DocumentEditorProps['debug']): DocumentEditorDebug {
  return debug && debug !== true ? debug : { pages: debug ?? false };
}

// The root's debugging states: which parts of the layout debugging show.
function debugData(props: DocumentEditorProps) {
  const debug = debugParts(props.debug);
  return {
    debug: debug.pages ?? false,
    debugBlocks: debug.blocks ?? false,
    debugSource: debug.source ?? false,
  };
}

// Only the pages lay text out with the engine, with the fonts the host serves; the web layout keeps
// the browser's lines, and the reason says why the pages could not be laid out.
const textLayoutOf = (layout: 'page' | 'web', reason: PagesFontsState['reason']) =>
  layout === 'page' && !reason ? 'pretext' : 'dom';

/** The editor root's hook values. */
export function rootData(
  props: DocumentEditorProps,
  layoutState: LayoutState,
  text: Pick<PagesFontsState, 'reason'>,
) {
  const { layout = 'page', isEditable = true, isSuggesting = false, compare } = props;
  return {
    markup: props.markup ?? 'all',
    layout,
    textLayout: textLayoutOf(layout, text.reason),
    textLayoutReason: text.reason ?? undefined,
    webWidth: props.webWidth ?? 'fill',
    mode: isEditable ? 'authoring' : 'reading',
    suggesting: isEditable && isSuggesting,
    comparing: compare ? (compare.display ?? 'markup') : undefined,
    scrollable: props.isScrollable ?? false,
    authorship: props.showAuthorship ?? false,
    ...debugData(props),
    formattingMarks: props.showFormattingMarks ?? false,
    layoutState,
  };
}

/**
 * The editor root's custom properties: its template's, the zoom as a factor and, when the host
 * gives one, the widest an endless page shows.
 */
export function rootStyle(
  props: DocumentEditorProps,
  templateStyle: Readonly<Record<string, string>>,
): MeasuredStyle {
  const style = {
    ...customPropertiesStyle(templateStyle),
    '--de-zoom': String((props.zoom ?? 100) / 100),
  };
  return props.webMaxWidth ? { ...style, '--de-web-max-width': props.webMaxWidth } : style;
}
