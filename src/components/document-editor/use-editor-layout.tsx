// The layout of a document editor: its pages, or its web layout, from the editor's props and
// served fonts, the view its chrome acts on, and what the surface shows around the document.

import type { Transaction } from 'prosemirror-state';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getClippedRegions,
  type LayoutState,
  type PageRegionName,
} from '../../pagination/index.js';
import type { DocumentEditorProps } from './document-editor.js';
import { useFirstLayout } from './first-layout.js';
import { useLayoutPlace } from './layout-place.js';
import { debugParts } from './root-data.js';
import { suggestionAuthor } from './suggestion-policy.js';
import { useDocumentLayout } from './use-document-layout.js';
import { useDispatchBody, type useEngineView } from './use-editor-engine.js';
import { type useLayoutTap, useMountTelemetry } from './use-editor-telemetry.js';
import { usePagedEditor, usePagedView } from './use-paged-projection.js';
import type { useShownFonts } from './use-pages-fonts.js';
import { useVisibleElementsFeed } from './visible-elements.js';

// The editor's root element, in the document the pages show in.
interface EditorLayoutRefs {
  readonly root: RefObject<HTMLElement | null>;
  readonly fonts: Omit<ReturnType<typeof useShownFonts>, 'props'>;
  /** Signalled once the web layout shows the document. */
  readonly ready: ReturnType<typeof useLayoutTap>['ready'];
}

// The layout's state: drawn by React until the pages first settle, which the cover waits for, then
// written to the root's `data-layout-state` as it changes, so a layout that shows nothing else new
// commits nothing in React (DOCE-EDITOR-1.7).
function useLayoutState(root: RefObject<HTMLElement | null>) {
  const [layoutState, setLayoutState] = useState<LayoutState>('pending');
  const settled = useRef(false);
  const onLayoutStateChange = useCallback(
    (next: LayoutState) => {
      if (settled.current) {
        root.current?.setAttribute('data-layout-state', next);
        return;
      }
      settled.current = next === 'settled';
      setLayoutState(next);
    },
    [root],
  );
  return { layoutState, onLayoutStateChange };
}

const NONE_CLIPPED: readonly PageRegionName[] = [];

// The page headers and footers the latest layout cut off (DOCE-PAGINATION-11.10), told on from
// each layout to `onLayout`; drawn only when they change, so a layout cutting off the same draws
// nothing in React.
function useClippedRegions(onLayout: (tr: Transaction) => void) {
  const [clipped, setClipped] = useState(NONE_CLIPPED);
  const told = useCallback(
    (tr: Transaction) => {
      onLayout(tr);
      const next = getClippedRegions(tr);
      if (!next) return;
      setClipped((current) =>
        current.join() === next.join() ? current : next.length ? next : NONE_CLIPPED,
      );
    },
    [onLayout],
  );
  return { clipped, onLayout: told };
}

/** The editor's layout, and the view its chrome acts on: the engine's, or, while the pages are a
projection of the state, the engine's view as a view of the state. */
export function useEditorLayout(
  props: DocumentEditorProps,
  engine: ReturnType<typeof useEngineView>,
  { root, fonts, ready }: EditorLayoutRefs,
) {
  const { state, isEditable = true } = props;
  const paging = usePagedEditor({
    state,
    onStateChange: props.onStateChange,
    body: useDispatchBody(
      props,
      isEditable && (props.isSuggesting ?? false),
      suggestionAuthor(props),
    ),
    events: engine.events,
  });
  const { layoutState, onLayoutStateChange } = useLayoutState(root);
  const clipped = useClippedRegions(paging.onLayout);
  const { reported, text } = fonts;
  const progress = useDocumentLayout(root, {
    ...props,
    fonts: reported.fonts,
    text,
    layout: props.layout ?? 'page',
    compare: props.compare ?? null,
    debug: debugParts(props.debug),
    onLayoutStateChange,
    onCanonical: paging.onCanonical,
    onLayout: clipped.onLayout,
  });
  const view = usePagedView(progress.paged, engine.view, { state, ...paging });
  useEffect(() => {
    if (view && (props.layout ?? 'page') === 'web') ready.signal();
  }, [view, props.layout, ready]);
  useMountTelemetry(props.host?.telemetry, engine.view, Boolean(progress.paged?.projection));
  useVisibleElementsFeed(view, props.onVisibleElementsChange);
  useLayoutPlace(view, { root, layout: props.layout ?? 'page', pages: progress.paged?.projection });
  // Fonts the host could not load only warn: the pages draw the served files (DOCE-PAGINATION-5.6).
  const firstLayout = useFirstLayout((props.layout ?? 'page') === 'page', layoutState, props);
  // What the surface shows around the document: the fonts that did not load or that no host file
  // serves, drawn in the served body family instead, and the cover.
  const missingFonts = useMemo(
    () =>
      text.unserved.length
        ? [...new Set([...reported.missing, ...text.unserved])]
        : reported.missing,
    [reported.missing, text.unserved],
  );
  const surface = {
    missingFonts,
    pagesUnavailable: text.reason,
    // The web layout draws no page header or footer to cut off.
    clippedRegions: (props.layout ?? 'page') === 'page' ? clipped.clipped : NONE_CLIPPED,
    firstLayout,
  };
  return { progress, view, layoutState, surface };
}
