// The editor's chrome around the document: the toolbar and the find bar above it, the status bar
// and the context menu below it, and Ctrl+wheel or Cmd+wheel stepping the zoom.

import { findNextZoomLevel } from '@flamboyantengineer/ui-components/zoom-control';
import type { EditorView } from 'prosemirror-view';
import { memo, type RefObject, useCallback, useEffect, useMemo } from 'react';
import { createHooks } from '../../utils/hooks.js';
import type { DocumentContextMenuOptions } from './context-providers.js';
import { contextFeatures, DocumentContextMenu } from './document-context-menu.js';
import type { DocumentEditorProps } from './document-editor.js';
import { DocumentFindBar, type FindBarMode, type FindRequest } from './document-find-bar.js';
import type { DocumentMenuFeatures } from './document-menu.js';
import { DocumentMenubar } from './document-menubar.js';
import {
  DocumentStatusBar,
  type DocumentStatusBarOptions,
  type EditorZoom,
  ZOOM_LEVELS,
} from './document-status-bar.js';
import { DocumentToolbar, type ToolbarMenus } from './document-toolbar.js';
import { contextOptionsOf, type EditorContext, type ObjectDialog } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useEditorPart, useFollowingValue } from './editor-store.js';
import { figurePasteOptions } from './figure-paste.js';
import { FloatingChrome } from './floating-chrome.js';
import { useInsertFeatures } from './insert-features.js';
import { DocumentMentionMenu, isMentionTyped } from './mention-menu.js';
import type { DocumentMenubarOptions } from './menubar-menus.js';
import type { ShellFeatures } from './mode-controls.js';
import { DocumentSlashMenu, isSlashTyped, type SlashMenuOptions } from './slash-menu.js';
import { editorSuggestionPolicy } from './suggestion-policy.js';
import type { DocumentToolbarOptions } from './toolbar-items.js';
import type { MenuKeys } from './trigger-menu.js';
import type { DocumentExports } from './use-document-exports.js';
import type { HostProps } from './use-host-events.js';

// The chrome's slots, in the editor's hooks.
const hooks = createHooks('document-editor', ['toolbar', 'find', 'status-bar']);

const NO_TOOLBAR_OPTIONS: DocumentToolbarOptions = {};
const NO_MENU_OPTIONS: DocumentContextMenuOptions = {};
const NO_MENUBAR_OPTIONS: DocumentMenubarOptions = {};
const NO_STATUS_BAR_OPTIONS: DocumentStatusBarOptions = {};
const NO_SLASH_OPTIONS: SlashMenuOptions = {};
const URGENT = { urgent: true };

/** What the chrome reads. */
export interface ChromeProps {
  /** The host's props without the state, which the chrome reads from the store. */
  props: HostProps<DocumentEditorProps>;
  labels: DocumentEditorLabels;
  view: EditorView | null;
  templateStyle: Readonly<Record<string, string>>;
  startCommentRef: RefObject<(() => void) | null>;
  /** The open typed menus' keys, which the document's keys ask first. */
  menuKeys: MenuKeys;
  /** Opens the find bar, or the search pane, at a box, while the editor has one. */
  openFind?: ((mode?: FindBarMode) => boolean) | null | undefined;
  /** The host's exports, for File > Export. */
  exports?: DocumentExports | undefined;
  /** Where the toolbar's menus say how to open them, for the editor's keys. */
  toolbarMenus?: ToolbarMenus | undefined;
}

/** What the chrome above the document reads. */
export type TopChromeProps = ChromeProps & {
  findRequest: FindRequest | null;
  onFindClose: () => void;
};

/** What the chrome below the document reads. */
export type BottomChromeProps = ChromeProps & { openDialog: (dialog: ObjectDialog) => void };

/**
 * The chrome above the document as it follows the editor: it takes the editor's values after the
 * render that draws the document (`useFollowingValue`), so it draws each state in a render of its
 * own, which React may interrupt, and only it draws again in that render; its controls read the
 * editor's context from the store in that same later render (DOCE-EDITOR-1.7).
 */
export function FollowingTopChrome(chrome: TopChromeProps) {
  return <ShownTopChrome chrome={useFollowingValue(chrome)} />;
}

/** The chrome below the document as it follows the editor, as `FollowingTopChrome`. */
export function FollowingBottomChrome(chrome: BottomChromeProps) {
  return <ShownBottomChrome chrome={useFollowingValue(chrome)} />;
}

// The chrome as the deferred values show it: the urgent render leaves it as it was.
const ShownTopChrome = memo(function ShownTopChrome({ chrome }: { chrome: TopChromeProps }) {
  return <TopChrome {...chrome} />;
});

const ShownBottomChrome = memo(function ShownBottomChrome({
  chrome,
}: {
  chrome: BottomChromeProps;
}) {
  return <BottomChrome {...chrome} />;
});

/**
 * The toolbar, the menubar and the find bar above the document. Each reads what it shows from the
 * editor's store and takes props that keep their identity while the host's do, so a state draws
 * only the parts whose look it changes (DOCE-EDITOR-1.7).
 */
function TopChrome({
  props,
  labels,
  templateStyle,
  findRequest,
  onFindClose,
  view,
  openFind = null,
  exports,
  toolbarMenus,
}: TopChromeProps) {
  const features = useInsertFeatures(props);
  const shell = useShellFeatures(props);
  const { template, session, onSave } = props;
  const { scripts: scriptRunner, glossary, variables, assets, feedback } = props.host ?? {};
  const menubar = Boolean(props.menubar);
  const documentMenu = useMemo<DocumentMenuFeatures>(() => {
    // The toolbar's Save does what the save key does (DOCE-SESSION-9.2).
    const save = session ? () => void session.save() : onSave;
    return { template, scriptRunner, exports, save, menubar };
  }, [template, scriptRunner, exports, session, onSave, menubar]);
  const zoom = useEditorZoom(props);
  const images = useMemo(
    () => figurePasteOptions({ assets, feedback }, labels),
    [assets, feedback, labels],
  );
  const menubarMenus = useMemo(
    () => ({
      view,
      openFind: openFind ? () => openFind('find') : null,
      openReplace: openFind ? () => openFind('replace') : null,
      images,
      zoom,
      scriptRunner,
      glossary,
      variables,
      template,
      shell,
      exports,
    }),
    [view, openFind, images, zoom, scriptRunner, glossary, variables, template, shell, exports],
  );
  return (
    <>
      {props.menubar ? (
        <DocumentMenubar
          templateStyle={templateStyle}
          features={features}
          options={props.menubar === true ? NO_MENUBAR_OPTIONS : props.menubar}
          menus={menubarMenus}
          toolbarItems={props.toolbar && props.toolbar !== true ? props.toolbar.items : undefined}
        />
      ) : null}
      {props.toolbar ? (
        <DocumentToolbar
          {...hooks.slot('toolbar')}
          options={props.toolbar === true ? NO_TOOLBAR_OPTIONS : props.toolbar}
          templateStyle={templateStyle}
          features={features}
          shell={shell}
          documentMenu={documentMenu}
          menus={toolbarMenus}
        />
      ) : null}
      {findRequest ? (
        <DocumentFindBar {...hooks.slot('find')} request={findRequest} onClose={onFindClose} />
      ) : null}
    </>
  );
}

// What the mode and markup controls change, the same while the host's props are.
function useShellFeatures(
  props: Pick<
    DocumentEditorProps,
    'onModeChange' | 'modeReasons' | 'onMarkupChange' | 'markupReasons' | 'modes'
  >,
) {
  const { onModeChange, modeReasons, onMarkupChange, markupReasons, modes } = props;
  return useMemo<ShellFeatures>(
    () => ({ onModeChange, modeReasons, onMarkupChange, markupReasons, modes }),
    [onModeChange, modeReasons, onMarkupChange, markupReasons, modes],
  );
}

/** The status bar below the document, the toolbar over selected text and the card under a link. */
function BottomChrome({ props, labels, view, startCommentRef }: BottomChromeProps) {
  const { layout = 'page' } = props;
  const zoom = useEditorZoom(props);
  const shell = useShellFeatures(props);
  return (
    <>
      {props.statusBar ? (
        <DocumentStatusBar
          {...hooks.slot('status-bar')}
          labels={labels}
          layout={layout}
          options={props.statusBar === true ? NO_STATUS_BAR_OPTIONS : props.statusBar}
          session={props.session}
          zoom={zoom}
          shell={shell}
          onLayoutChange={props.onLayoutChange}
        />
      ) : null}
      <FloatingChrome props={props} view={view} startCommentRef={startCommentRef} />
    </>
  );
}

/**
 * The editor's context menu, on the editor's latest props rather than after them as the rest of the
 * chrome: it acts on the input that opens it (DOCE-EDITOR-1.7).
 */
export function EditorContextMenu({
  props,
  labels,
  view,
  startCommentRef,
  openDialog,
}: BottomChromeProps) {
  const { isEditable = true } = props;
  if (props.contextMenu === false) return null;
  return (
    <DocumentContextMenu
      view={view}
      session={props.session}
      labels={labels}
      isEditable={isEditable}
      suggestionPolicy={editorSuggestionPolicy(props)}
      startCommentRef={startCommentRef}
      copyLink={props.onCopyLink}
      links={props.host?.links}
      openDialog={openDialog}
      {...contextFeatures(props.host)}
      referenceKinds={props.referenceKinds}
      codeLanguages={props.codeLanguages}
      scriptRunner={props.host?.scripts}
      isSuggesting={isEditable && (props.isSuggesting ?? false)}
      images={figurePasteOptions(props.host ?? {}, labels)}
      options={
        props.contextMenu && props.contextMenu !== true ? props.contextMenu : NO_MENU_OPTIONS
      }
      shown={contextOptionsOf(props, { labels, openDialog })}
    />
  );
}

/**
 * The menus the writer opens by typing, on the editor's latest props rather than after them as the
 * rest of the chrome: the keys typed next act on them (DOCE-EDITOR-1.7).
 */
export function EditorTypedMenus({ props, view, menuKeys, templateStyle }: ChromeProps) {
  const { slashMenu } = props;
  const adapter = props.mentions ? props.host?.mentions : undefined;
  const mentions = Boolean(adapter);
  // Nothing while no trigger is typed, so a closed menu draws nothing on a key; while one is, each
  // state at once.
  const typed = useCallback(
    (editor: EditorContext) =>
      (slashMenu && isSlashTyped(editor)) || (mentions && isMentionTyped(editor)) ? editor : null,
    [slashMenu, mentions],
  );
  const context = useEditorPart(typed, Object.is, URGENT);
  const features = useInsertFeatures(props);
  if (!context) return null;
  return (
    <>
      {props.slashMenu ? (
        <DocumentSlashMenu
          context={context}
          view={view}
          menuKeys={menuKeys}
          options={props.slashMenu === true ? NO_SLASH_OPTIONS : props.slashMenu}
          features={features}
          templateStyle={templateStyle}
        />
      ) : null}
      {adapter ? (
        <DocumentMentionMenu
          context={context}
          view={view}
          menuKeys={menuKeys}
          adapter={adapter}
          options={props.mentions ?? false}
        />
      ) : null}
    </>
  );
}

// What the zoom the bars offer is made of.
type ZoomSources = Pick<
  DocumentEditorProps,
  'zoom' | 'onZoomChange' | 'zoomLevels' | 'onZoomFitChange' | 'layout'
>;

// The zoom the status bar and the menubar offer, while the reader can zoom.
function editorZoom({
  zoom = 100,
  onZoomChange: onChange,
  zoomLevels = ZOOM_LEVELS,
  onZoomFitChange,
  layout = 'page',
}: ZoomSources): EditorZoom | null {
  if (!onChange) return null;
  const fit = onZoomFitChange && layout === 'page' ? () => onZoomFitChange('width') : undefined;
  return { value: zoom, onChange, levels: zoomLevels, fit };
}

// The zoom as `editorZoom`, the same while its values are.
function useEditorZoom({ zoom, onZoomChange, zoomLevels, onZoomFitChange, layout }: ZoomSources) {
  return useMemo(
    () => editorZoom({ zoom, onZoomChange, zoomLevels, onZoomFitChange, layout }),
    [zoom, onZoomChange, zoomLevels, onZoomFitChange, layout],
  );
}

// How far a wheel or a pinch travels, in pixels, for one zoom step: about one notch of a mouse
// wheel, so a trackpad pinch, which arrives as many small movements, steps as a notch does.
const ZOOM_STEP_TRAVEL = 50;

// A wheel event's travel in pixels, whatever unit it reports in.
const wheelTravel = (event: WheelEvent) =>
  event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1);

/**
 * Ctrl+wheel, or Cmd+wheel, over the editor steps the zoom through its levels, one step for each
 * notch's travel, while the reader can zoom.
 */
export function useWheelZoom(
  root: RefObject<HTMLDivElement | null>,
  { zoom = 100, onZoomChange, zoomLevels = ZOOM_LEVELS }: DocumentEditorProps,
) {
  useEffect(() => {
    const element = root.current;
    if (!element || !onZoomChange) return undefined;
    let travelled = 0;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      travelled += wheelTravel(event);
      if (Math.abs(travelled) < ZOOM_STEP_TRAVEL) return;
      const next = findNextZoomLevel(zoomLevels, zoom, travelled < 0 ? 1 : -1);
      travelled -= Math.sign(travelled) * ZOOM_STEP_TRAVEL;
      if (next !== undefined) onZoomChange(next);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [root, zoom, onZoomChange, zoomLevels]);
}

/**
 * The editor's root never keeps a scroll offset of its own (DOCE-EDITOR-4.2): its box clips, but a
 * focus or an element's `scrollIntoView` inside it, a host's too, scrolls it as any area that
 * clips, cutting off the chrome at its top and leaving a blank band at its bottom. Any scroll of it
 * is put back at once.
 */
export function useRootScrollReset(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const reset = () => {
      if (element.scrollTop !== 0) element.scrollTop = 0;
      if (element.scrollLeft !== 0) element.scrollLeft = 0;
    };
    element.addEventListener('scroll', reset);
    return () => element.removeEventListener('scroll', reset);
  }, [root]);
}
