// The editor's props for how the reader views the document: the switch between the layouts, how
// suggestions show, and the zoom, which may fit the pages' width (`zoom-fit.ts`).

import type { DocumentMarkup } from './editor-context.js';
import type { DocumentLayout } from './use-document-layout.js';

/** How the zoom fits the document: to the pages' width. */
export type ZoomFit = 'width';

/**
 * How the reader views the document: the layout switch, how suggestions show, and the zoom.
 */
export interface EditorViewProps {
  /** Switches the layout: the status bar then offers a switch between pages and the web layout. */
  onLayoutChange?: ((layout: DocumentLayout) => void) | undefined;
  /**
   * How suggestions show: all their markup (the default), `simple` (the document as if accepted,
   * with a bar beside each changed block), `final` (as if accepted) or `original` (as if rejected).
   */
  markup?: DocumentMarkup | undefined;
  /**
   * Lets the reader choose how suggestions show: the toolbar's and the View menu's markup control,
   * offering no markup (`final`), change bars (`simple`) and inline markup (`all`).
   */
  onMarkupChange?: ((markup: DocumentMarkup) => void) | undefined;
  /** Why a markup is unavailable, by markup: the markup control offers it disabled with the reason. */
  markupReasons?: Readonly<Partial<Record<DocumentMarkup, string>>> | undefined;
  /** The document's zoom, in percent. Defaults to 100. */
  zoom?: number | undefined;
  /** Lets the reader zoom: a zoom control in the status bar, and Ctrl+wheel over the document. */
  onZoomChange?: ((zoom: number) => void) | undefined;
  /** The zoom levels the reader steps through, in percent, ascending. Defaults to `ZOOM_LEVELS`. */
  zoomLevels?: readonly number[] | undefined;
  /**
   * Fits the zoom to the pages' width (`width`), following the document's size, in place of `zoom`;
   * a host gives it from the start to open the document fitted, as on a narrow screen.
   */
  zoomFit?: ZoomFit | undefined;
  /**
   * Lets the reader fit the zoom: the zoom control's menu and the View menu offer Fit width in the
   * page layout. Called with `width` when chosen, and with nothing when a level is chosen after.
   */
  onZoomFitChange?: ((fit: ZoomFit | undefined) => void) | undefined;
}
