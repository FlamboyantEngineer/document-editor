// The table's zoom keys (`zoom-in`, `zoom-out`, `zoom-reset`), unbound by default, stepping the
// editor's zoom as the View menu does (DOCE-EDITOR-6.4).

import { findNextZoomLevel } from '@flamboyantengineer/ui-components/zoom-control';
import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect } from 'react';
import { getShortcuts, isShortcutPress } from '../../engine/index.js';
import type { DocumentEditorProps } from './document-editor.js';
import { ZOOM_LEVELS } from './document-status-bar.js';

/**
 * The table's zoom keys (`zoom-in`, `zoom-out`, `zoom-reset`, unbound by default) anywhere in the
 * editor step the zoom through its levels, or back to 100 percent, while the reader can zoom.
 */
export function useZoomKeys(
  root: RefObject<HTMLDivElement | null>,
  view: EditorView | null,
  { zoom = 100, onZoomChange, zoomLevels = ZOOM_LEVELS }: DocumentEditorProps,
) {
  useEffect(() => {
    const element = root.current;
    if (!element || !view || !onZoomChange) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || view.isDestroyed) return;
      const table = getShortcuts(view.state);
      const next = isShortcutPress(table, 'zoom-in', event)
        ? findNextZoomLevel(zoomLevels, zoom, 1)
        : isShortcutPress(table, 'zoom-out', event)
          ? findNextZoomLevel(zoomLevels, zoom, -1)
          : isShortcutPress(table, 'zoom-reset', event)
            ? 100
            : null;
      if (next === null) return;
      // A step past the first or last level does nothing, and the browser's own zoom stays off.
      event.preventDefault();
      if (next !== undefined && next !== zoom) onZoomChange(next);
    };
    element.addEventListener('keydown', onKeyDown);
    return () => element.removeEventListener('keydown', onKeyDown);
  }, [root, view, zoom, onZoomChange, zoomLevels]);
}
