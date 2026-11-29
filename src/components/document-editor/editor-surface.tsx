// The editor's surface around its engine: the chrome above the document, the banners, the document
// between the panels beside it in its named scrolling frame, and the chrome below it, all inside
// the editor's live regions (`Announcer`).

import { Announcer } from '@flamboyantengineer/ui-components/announcer';
import { ScrollRegion } from '@flamboyantengineer/ui-components/scroll-region';
import { memo, type ReactNode, type RefObject, useState } from 'react';
import type { BrowserLayoutReason } from '../../pagination/index.js';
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
import type { EditorContext, ObjectDialog } from './editor-context.js';
import { type DocumentOverviewOptions, useDocumentOverview } from './editor-overview.js';
import { Following, useEditorPart } from './editor-store.js';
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
  panels,
  debug,
  banners,
  children,
}: {
  panels: DocumentEditorProps['panels'];
  debug: { readonly pane: ReactNode; readonly isShown: boolean };
  banners: ReactNode;
  children: ReactNode;
}) {
  const end = debug.isShown ? null : panels?.end;
  const held = Boolean(panels?.start) || Boolean(end) || debug.isShown;
  return (
    <div {...hooks.slot('workspace', { panels: held })}>
      {panels?.start ? <Following>{panels.start}</Following> : null}
      <div {...hooks.slot('center')}>
        {banners}
        {children}
      </div>
      {debug.pane}
      {end ? <Following>{end}</Following> : null}
    </div>
  );
}

// The host's lead before the document, then its placeholder while the pages await their first
// layout or the error when that layout failed, before the document they stand in for.
function SurfaceContent({
  props,
  firstLayout,
  failedText,
  children,
}: {
  props: ChromeProps['props'];
  firstLayout: FirstLayout;
  failedText: string;
  children: ReactNode;
}) {
  return (
    <>
      {props.lead ? <div {...hooks.slot('lead')}>{props.lead}</div> : null}
      <FirstLayoutCover
        firstLayout={firstLayout}
        placeholder={props.placeholder}
        failedText={failedText}
      />
      {children}
    </>
  );
}

// The host's banners and the editor's own, over the document.
function EditorBanners({
  chrome: { props, labels, view },
  root,
  missingFonts,
  pagesUnavailable,
}: Pick<EditorSurfaceProps, 'chrome' | 'root' | 'missingFonts' | 'pagesUnavailable'>) {
  // The banners follow each state after the pages show it, as the rest of the chrome.
  const state = useEditorPart(editorState);
  if (!state) return null;
  return (
    <DocumentBanners
      root={root}
      view={view}
      state={state}
      template={props.template}
      // A suggesting writer cannot bring the template's sections back, so no drift shows.
      editable={(props.editable ?? true) && !(props.suggesting ?? false)}
      labels={labels}
      banners={props.banners}
      missingFonts={missingFonts}
      pagesUnavailable={pagesUnavailable}
      session={props.session}
    />
  );
}

const editorState = (editor: EditorContext) => editor.state;

/**
 * The chrome, the banners and the document, in its frame while the editor scrolls it. Its props
 * stay the same from one state to the next, so it draws again only when the host's props change:
 * the document inside it draws through its own slot, and the chrome follows the store.
 */
export const EditorSurface = memo(function EditorSurface({
  chrome,
  following,
  root,
  openDialog,
  missingFonts,
  pagesUnavailable,
  firstLayout,
  children,
}: EditorSurfaceProps) {
  const { props, labels, view } = chrome;
  const shown = debugPaneView(debugParts(props.debug));
  const pane = <DebugPane shown={shown} view={view} labels={labels} />;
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
  const content = (
    <SurfaceContent props={props} firstLayout={firstLayout} failedText={labels.layoutFailed}>
      {children}
    </SurfaceContent>
  );
  return (
    <Announcer>
      <FollowingTopChrome {...following.top} />
      <Workspace
        panels={props.panels}
        debug={{ pane, isShown: shown !== null }}
        banners={
          <EditorBanners
            chrome={chrome}
            root={root}
            missingFonts={firstLayout === 'shown' ? missingFonts : NO_FONTS}
            pagesUnavailable={pagesUnavailable}
          />
        }
      >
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
      <FollowingBottomChrome {...following.bottom} />
      <EditorContextMenu {...chrome} openDialog={openDialog} />
      <EditorTypedMenus {...chrome} />
    </Announcer>
  );
});
