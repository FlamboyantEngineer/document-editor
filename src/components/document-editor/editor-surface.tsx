// The editor's surface around its engine: the chrome above the document, the banners, the document
// between the panels beside it in its named scrolling frame, and the chrome below it, all inside
// the editor's live regions (`Announcer`).

import { Announcer } from '@flamboyantengineer/ui-components/announcer';
import { ScrollRegion } from '@flamboyantengineer/ui-components/scroll-region';
import { memo, type ReactNode, type RefObject, useMemo, useState } from 'react';
import type { BrowserLayoutReason, PageRegionName } from '../../pagination/index.js';
import { createHooks } from '../../utils/hooks.js';
import { DocumentBanners } from './banners.js';
import { DebugPane, debugPaneView } from './debug-pane.js';
import type { DocumentEditorProps } from './document-editor.js';
import {
  type BottomChromeProps,
  type ChromeProps,
  EditorContextMenu,
  EditorTypedMenus,
  FollowingBottomChrome,
  FollowingTopChrome,
  type TopChromeProps,
} from './editor-chrome.js';
import type { ObjectDialog } from './editor-context.js';
import { type DocumentOverviewOptions, useDocumentOverview } from './editor-overview.js';
import { Following } from './editor-store.js';
import { type FirstLayout, FirstLayoutCover } from './first-layout.js';
import { debugParts } from './root-data.js';

const hooks = createHooks('document-editor', ['workspace', 'center', 'viewport', 'lead']);

const NO_FONTS: readonly string[] = [];

const NO_OVERVIEW_OPTIONS: DocumentOverviewOptions = {};

/** What the surface shows around the document. */
interface EditorSurfaceProps {
  readonly chrome: ChromeProps;
  /** What the chrome above and below the document follows, deferred there (DOCE-EDITOR-1.7). */
  readonly following: { readonly top: TopChromeProps; readonly bottom: BottomChromeProps };
  readonly root: RefObject<HTMLElement | null>;
  readonly openDialog: (dialog: ObjectDialog) => void;
  /** The template's font families that did not load. */
  readonly missingFonts: readonly string[];
  /** Why the pages cannot be laid out, so the document shows unpaged; null while they can. */
  readonly pagesUnavailable: BrowserLayoutReason | null;
  /** The page headers and footers the latest layout cut off (DOCE-PAGINATION-11.10). */
  readonly clippedRegions: readonly PageRegionName[];
  /** Where the pages stand against their first layout. */
  readonly firstLayout: FirstLayout;
  /** The document with its handles. */
  readonly children: ReactNode;
}

// The document between the panels beside it. The element is there without panels too (`data-panels`
// tells when it holds one), so a panel the host shows or hides leaves the document where it is in
// the tree: its view, its focus and the scroll position stay. While the debugging pane shows, it
// stands in for the end panel, which comes back as it was when the pane goes. The banners float
// over the top of the document, between the panels, so coming and going they move nothing.
function Workspace({
  sides,
  banners,
  children,
}: {
  sides: ReturnType<typeof useSides>;
  banners: ReactNode;
  children: ReactNode;
}) {
  return (
    <div {...hooks.slot('workspace', { panels: sides.held })}>
      {sides.start}
      <div {...hooks.slot('center')}>
        {banners}
        {children}
      </div>
      {sides.pane}
      {sides.end}
    </div>
  );
}

// The panels beside the document and the debugging pane, made once for the props they show, so
// the document drawing for a state leaves them as they are.
function useSides(
  panels: DocumentEditorProps['panels'],
  debug: { readonly pane: ReactNode; readonly isShown: boolean },
) {
  const start = panels?.start;
  const end = debug.isShown ? null : panels?.end;
  const { pane, isShown } = debug;
  return useMemo(
    () => ({
      start: start ? <Following>{start}</Following> : null,
      end: end ? <Following>{end}</Following> : null,
      pane,
      held: Boolean(start) || Boolean(end) || isShown,
    }),
    [start, end, pane, isShown],
  );
}

// The host's lead before the document, then its placeholder while the pages await their first
// layout or the error when that layout failed, before the document they stand in for.
function useSurfaceLead(props: ChromeProps['props'], firstLayout: FirstLayout, failedText: string) {
  const { lead, placeholder } = props;
  return useMemo(
    () => (
      <>
        {lead ? <div {...hooks.slot('lead')}>{lead}</div> : null}
        <FirstLayoutCover
          firstLayout={firstLayout}
          placeholder={placeholder}
          failedText={failedText}
        />
      </>
    ),
    [lead, placeholder, firstLayout, failedText],
  );
}

// The host's banners and the editor's own, over the document.
function EditorBanners({
  chrome: { props, labels, view },
  root,
  missingFonts,
  pagesUnavailable,
  clippedRegions,
}: Pick<
  EditorSurfaceProps,
  'chrome' | 'root' | 'missingFonts' | 'pagesUnavailable' | 'clippedRegions'
>) {
  return (
    <DocumentBanners
      root={root}
      view={view}
      template={props.template}
      // A suggesting writer cannot bring the template's sections back, so no drift shows.
      editable={(props.editable ?? true) && !(props.suggesting ?? false)}
      labels={labels}
      banners={props.banners}
      missingFonts={missingFonts}
      pagesUnavailable={pagesUnavailable}
      clippedRegions={clippedRegions}
      session={props.session}
    />
  );
}

// The chrome above and below the document, its menus and the banners, made once for the props
// they show, so a state the document draws for leaves them as they are.
function useFixedParts({
  chrome,
  following,
  root,
  openDialog,
  missingFonts,
  pagesUnavailable,
  clippedRegions,
  firstLayout,
}: Omit<EditorSurfaceProps, 'children'>) {
  const shownFonts = firstLayout === 'shown' ? missingFonts : NO_FONTS;
  return useMemo(
    () => ({
      top: <FollowingTopChrome {...following.top} />,
      bottom: <FollowingBottomChrome {...following.bottom} />,
      menus: (
        <>
          <EditorContextMenu {...chrome} openDialog={openDialog} />
          <EditorTypedMenus {...chrome} />
        </>
      ),
      banners: (
        <EditorBanners
          chrome={chrome}
          root={root}
          missingFonts={shownFonts}
          pagesUnavailable={pagesUnavailable}
          clippedRegions={clippedRegions}
        />
      ),
    }),
    [following, chrome, openDialog, root, shownFonts, pagesUnavailable, clippedRegions],
  );
}

/**
 * The chrome, the banners and the document, in its frame while the editor scrolls it. Its props
 * other than the document stay the same from one state to the next: for a state it draws the few
 * elements between it and the document, and the chrome, the banners and the panels, made once for
 * the props they show, are left as they are; the chrome follows the store. The document comes as
 * a child, not through a context, so no context value changes with a state (DOCE-EDITOR-1.7).
 */
export const EditorSurface = memo(function EditorSurface({
  chrome,
  following,
  root,
  openDialog,
  missingFonts,
  pagesUnavailable,
  clippedRegions,
  firstLayout,
  children,
}: EditorSurfaceProps) {
  const { props, labels, view } = chrome;
  const shown = debugPaneView(debugParts(props.debug));
  const pane = useMemo(
    () => <DebugPane shown={shown} view={view} labels={labels} />,
    [shown, view, labels],
  );
  const sides = useSides(props.panels, { pane, isShown: shown !== null });
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  const overviewLayers = useDocumentOverview(
    region,
    view,
    props.scrollable && props.overview
      ? props.overview === true
        ? NO_OVERVIEW_OPTIONS
        : props.overview
      : null,
  );
  const lead = useSurfaceLead(props, firstLayout, labels.layoutFailed);
  const fixed = useFixedParts({
    chrome,
    following,
    root,
    openDialog,
    missingFonts,
    pagesUnavailable,
    clippedRegions,
    firstLayout,
  });
  const content = (
    <>
      {lead}
      {children}
    </>
  );
  return (
    <Announcer>
      {fixed.top}
      <Workspace sides={sides} banners={fixed.banners}>
        {props.scrollable ? (
          <ScrollRegion
            {...hooks.slot('viewport')}
            ref={setRegion}
            role="region"
            aria-label={labels.viewport}
            axis="both"
            scrollbar={overviewLayers ? 'native' : 'overlay'}
            overviewLayers={overviewLayers}
            tabIndex={0}
          >
            {content}
          </ScrollRegion>
        ) : (
          content
        )}
      </Workspace>
      {fixed.bottom}
      {fixed.menus}
    </Announcer>
  );
});
