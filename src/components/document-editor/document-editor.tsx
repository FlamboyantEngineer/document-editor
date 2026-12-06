// A document editor: the document on pages or in the web layout, styled by its template, editable
// or read. The caller holds the editor state, as with every engine of the base library, so
// commands, toolbars and saving work on the same state the editor shows.

import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';
import type { AriaLabellingProps, BaseProps } from '@flamboyantengineer/ui-components/core';
import type {
  RichTextEngineEvents,
  RichTextNodeViewProps,
  RichTextStateUpdate,
} from '@flamboyantengineer/ui-components/rich-text-editor';
import type { EditorState } from 'prosemirror-state';
import { type ComponentType, type ReactNode, type Ref, useMemo, useRef, useState } from 'react';
import type { EditingMode, EditorCapabilities, EditorHost } from '../../host/index.js';
import {
  type FragmentRules,
  getTemplateProperties,
  type LayoutRules,
  type TemplateFile,
  type TemplatePin,
} from '../../model/index.js';
import type { LayoutTrace, PageDebugParts } from '../../pagination/index.js';
import type { LoadProgress } from '../../session/load-progress.js';
import { createHooks } from '../../utils/hooks.js';
import type { DocumentCommentsOptions } from '../document-comments/document-comments.js';
import { useAtomFocus } from './atom-focus.js';
import type { DocumentBanner } from './banners.js';
import { useChromeRegions } from './chrome-regions.js';
import type { DocumentContextMenuOptions } from './context-providers.js';
import { useDebugShortcut } from './debug-modes.js';
import type { HostDialogProps } from './dialog-parts.js';
import type { DocumentFindMode } from './document-find-bar.js';
import { useDocumentPlace } from './document-place.js';
import type { DocumentStatusBarOptions } from './document-status-bar.js';
import type { ToolbarMenus } from './document-toolbar.js';
import { EditorBody } from './editor-body.js';
import { type ChromeProps, useRootScrollReset, useWheelZoom } from './editor-chrome.js';
import type { EditorContentsOptions } from './editor-contents.js';
import { type ObjectDialog, type ReferenceKind, useShownContext } from './editor-context.js';
import { type DocumentEditorHandle, useCommentRefs } from './editor-handle.js';
import { useKeyDialog } from './editor-keys.js';
import { DEFAULT_EDITOR_LABELS, type DocumentEditorLabels } from './editor-labels.js';
import type { DocumentOverviewOptions } from './editor-overview.js';
import { EditorScope } from './editor-scope.js';
import { EditorSurface } from './editor-surface.js';
import { useMenuFocusReturn } from './menu-focus.js';
import type { DocumentMenubarOptions } from './menubar-menus.js';
import { ObjectDialogs, useObjectDialog } from './object-dialogs.js';
import { rootData, rootStyle } from './root-data.js';
import {
  type EditorSession,
  useRoomReloadNotice,
  useSaveShortcut,
  useUndoKeptNotice,
} from './save-status-item.js';
import { usePinnedScripts } from './script-entries.js';
import type { TextChromeProps } from './text-chrome.js';
import type { DocumentToolbarOptions } from './toolbar-items.js';
import type { MenuKeys } from './trigger-menu.js';
import { useReviewNotifications } from './use-change-notifications.js';
import { useEngineView } from './use-editor-engine.js';
import { useEditorLayout } from './use-editor-layout.js';
import { useLayoutTap } from './use-editor-telemetry.js';
import {
  type DocumentEditorNotifications,
  useActiveProps,
  useElementIdRepair,
  useHostProps,
} from './use-host-events.js';
import { useHostReach } from './use-host-reach.js';
import { usePagesStore } from './use-paged-projection.js';
import { useShownFonts } from './use-pages-fonts.js';
import type { EditorViewProps } from './view-props.js';
import type { VisibleElement } from './visible-elements.js';
import { useZoomFit } from './zoom-fit.js';
import { useZoomKeys } from './zoom-keys.js';

/** How the editor repairs the element ids of the documents it is given. */
export interface DocumentEditorIdRepair {
  /** The writer the repaired elements without one are attributed to, such as a system account. */
  readonly author?: string | undefined;
}

/** What the layout debugging shows. */
export interface DocumentEditorDebug extends PageDebugParts {
  /** The pages' markup, read-only and highlighted, in a pane beside them. */
  readonly source?: boolean | undefined;
  /** Receives the layout's trace, a line for each layout, mirror and scheduling event. */
  readonly trace?: ((entry: LayoutTrace) => void) | undefined;
  /**
   * Counts the pages drawn taller than they are after each layout (`overflowPages` in the layout
   * stats), reading each drawn page's box; the count stays 0 without it.
   */
  readonly overflow?: boolean | undefined;
}
import type { DocumentComparison, DocumentLayout } from './use-document-layout.js';

/** What a document editor shows and how. */
export interface DocumentEditorProps
  extends
    BaseProps,
    AriaLabellingProps,
    DocumentEditorNotifications,
    TextChromeProps,
    EditorViewProps {
  /** Receives the editor's handle, for a host that drives it from outside. */
  handleRef?: Ref<DocumentEditorHandle> | undefined;
  /** The state shown, with the plugins the document runs (`createDocumentEditing` and others). */
  state: EditorState;
  /** Commits a state, or an update of the current one: pass a React state setter. */
  onStateChange: (update: RichTextStateUpdate) => void;
  /** The resolved template the document is shown in. */
  template: TemplateFile;
  /**
   * The template the document pins (`SessionDocument.pin`), written with the document an export or
   * a script is given; none for the base template.
   */
  templatePin?: TemplatePin | null | undefined;
  /** On pages (the default), or as one page per section that fills the surface. */
  layout?: DocumentLayout | undefined;
  /**
   * How wide the web layout shows each section (`data-web-width`): filling the surface, as an
   * article (`fill`, the default); at its page width without page margins, as a document
   * (`page`); or as an endless page, at most its page width and inset by its page margins
   * (`sheet`).
   */
  webWidth?: 'fill' | 'page' | 'sheet' | undefined;
  /**
   * The widest an endless page (`webWidth` `sheet`) shows, as a CSS length such as `'800px'`, in
   * place of its page width (`--de-web-max-width`).
   */
  webMaxWidth?: string | undefined;
  /** Whether the writer can edit; a read document keeps its state and selection. Defaults to true. */
  isEditable?: boolean | undefined;
  /**
   * Whether the editor is shown. A hidden editor, such as one in a background tab, keeps showing
   * the state it last showed, so it lays out, measures and proofs nothing, and shows the latest
   * state once it is active again. Defaults to true.
   */
  isActive?: boolean | undefined;
  /** Whether an editable document takes changes as suggestions (`suggestTransaction`). */
  isSuggesting?: boolean | undefined;
  /**
   * Shows the grips beside the table cell under the pointer, which drag and open the menus of its
   * row and column (DOCE-TABLES-2.1). Defaults to false: the context menu offers the same actions.
   */
  showTableHandles?: boolean | undefined;
  /** The writer suggestions are attributed to. */
  author?: string | null | undefined;
  /** Shows the document's changes from an older version (`createVersionChanges`). */
  compare?: DocumentComparison | null | undefined;
  /** Shows the document's comment threads and suggestions in a margin beside it. */
  comments?: DocumentCommentsOptions | undefined;
  /** React views by node type name, beside the views the plugins draw. */
  nodeViews?: Readonly<Record<string, ComponentType<RichTextNodeViewProps>>> | undefined;
  /** Notifications of the engine's commits. */
  events?: Omit<RichTextEngineEvents, 'props'> | undefined;
  /**
   * Shows the editor's toolbar above the document, with the host's items and controls when given
   * as options. Defaults to false.
   */
  toolbar?: boolean | DocumentToolbarOptions | undefined;
  /**
   * Shows a menubar above the toolbar: File, Edit, View, Insert, Format and Tools, shaped by the
   * host when given as options. Defaults to false.
   */
  menubar?: boolean | DocumentMenubarOptions | undefined;
  /**
   * Scrolls the document inside the editor, with overlay scrollbars, the toolbar staying above it;
   * the host gives the editor its height. Defaults to false.
   */
  isScrollable?: boolean | undefined;
  /**
   * Shows the editor's status bar below the document: the page in view, the words, and whether the
   * writer is editing, suggesting, commenting or reading, rearranged by the host when given as
   * options. Defaults to false.
   */
  statusBar?: boolean | DocumentStatusBarOptions | undefined;
  /** Tells the host the elements on screen, with their boxes, each time the set of them changes. */
  onVisibleElementsChange?: ((elements: readonly VisibleElement[]) => void) | undefined;
  /**
   * The document's session (`createDocumentSession`): the status bar shows where its changes stand,
   * with Retry after a failed save, and Mod-S saves it.
   */
  session?: EditorSession | undefined;
  /**
   * Saves the document of an editor without a `session`: Mod-S runs it, and without it the key
   * does nothing, the browser's own save never opening over the document.
   */
  onSave?: (() => void) | undefined;
  /**
   * What the reader may do, as the session's live capabilities say: without `decide` the editor
   * offers no accept or reject. Defaults to every capability.
   */
  capabilities?: EditorCapabilities | undefined;
  /**
   * Lets the writer switch the editing mode: the toolbar's and the View menu's mode control offer
   * the `modes`. The host then sets `editable` and `suggesting`.
   */
  onModeChange?: ((mode: EditingMode) => void) | undefined;
  /** Why a mode is unavailable, by mode: the mode control offers it disabled with the reason. */
  modeReasons?: Readonly<Partial<Record<EditingMode, string>>> | undefined;
  /** The modes the mode control lists, in order. Defaults to editing, suggesting and reading. */
  modes?: readonly EditingMode[] | undefined;
  /**
   * The host's adapters, by the host's names (DOCE-HOST-1.31): `assets` stores the figures the
   * writer uploads, pastes or drops; `diagrams` draws diagrams in the host's editor; `codeSource`
   * resolves linked code; `references` finds citations of other documents; `glossary` gives the
   * abbreviations; `scripts` runs the script blocks; `variables` gives the values the headers,
   * footers and text show; `fonts` serves the faces the pages are laid out with
   * (DOCE-PAGINATION-5.6, DOCE-PAGINATION-12.5); `feedback` tells the reader what failed; `links`
   * opens the addresses links lead to (DOCE-HOST-1.27); `exports` fills File > Export and Print;
   * `telemetry` receives the layout times; `selectionActions` runs the handle's selection actions.
   * A feature whose adapter is absent stays off.
   */
  host?: Partial<EditorHost> | undefined;
  /** How long the pages wait for the template's fonts, in milliseconds; `FONT_TIMEOUT` by default. */
  fontTimeout?: number | undefined;
  /** How the pages are painted: as HTML (`dom`), or each into a canvas (`html-canvas`, DOCE-EDITOR-1.9). */
  rendering?: 'dom' | 'html-canvas' | undefined;
  /**
   * The host's layout rules by node type, over the library's: how its blocks split and keep
   * together on pages. Other rules lay the pages out again; rules passed inline with the same
   * settings do not, so keep any functions in them stable (DOCE-PAGINATION-5.11).
   */
  layoutRules?: LayoutRules | undefined;
  /** The host's fragment rules by node type, over `FRAGMENT_RULES`: how its fragments join. */
  fragmentRules?: FragmentRules | undefined;
  /**
   * Shows the pages' layout for debugging: `true` shows what each page's blocks take and what is
   * left; the parts name what else shows.
   */
  debug?: boolean | DocumentEditorDebug | undefined;
  /** Receives the next debugging mode's parts when the writer presses the `debug` shortcut. */
  onDebugChange?: ((debug: DocumentEditorDebug) => void) | undefined;
  /** Shows who wrote what: each writer's text in their colour slot (`data-author-slot`). */
  showAuthorship?: boolean | undefined;
  /**
   * How many colour slots people are told apart by, one count for the carets, the avatars, the
   * authorship tints and the contributors pane (`data-presence-slot`, `data-author-slot`, the
   * avatars' `data-color`); `PRESENCE_COLOR_SLOTS` (8) by default. Give the host's sheet a colour
   * for each slot.
   */
  colorSlots?: number | undefined;
  /**
   * Repairs the element ids of each document the editor is given while it is editable
   * (`repairElementIds`), telling the host through `onContentChange`; `{ author }` attributes the
   * repaired elements without a writer to that author. Defaults to false.
   */
  repairIds?: boolean | DocumentEditorIdRepair | undefined;
  /**
   * Where the editor finds and replaces text: `'bar'` opens a find bar above the document with
   * Mod-F, `'pane'` sends the find and replace keys to the side panel's search pane, and to the
   * browser while no panel holds one, and `'none'` leaves them to the browser. Defaults to `'none'`.
   */
  find?: DocumentFindMode | undefined;
  /**
   * Whether the document opens the editor's context menu, with the host's providers and
   * arrangement when given as options. Defaults to true.
   */
  contextMenu?: boolean | DocumentContextMenuOptions | undefined;
  /**
   * The host's own reference types, which the reference menu offers after the editor's, each
   * inserted and edited through one of the host's `dialogs`.
   */
  referenceKinds?: readonly ReferenceKind[] | undefined;
  /**
   * The kinds of list and labels of the lists of contents the editor draws when the state holds no
   * contents plugin of the host's own (DOCE-CONTENTS-2.12), read when the editor mounts.
   */
  contents?: EditorContentsOptions | undefined;
  /**
   * Whether opening a document brings the abbreviations it cites up to date with the glossary, for
   * a writer who edits directly; off by default, when only the Tools menu does it.
   */
  refreshAbbreviationsOnOpen?: boolean | undefined;
  /** The symbol picker's characters, in place of the editor's own. */
  symbols?: readonly CharacterGridCategory[] | undefined;
  /** The languages a code block's language menu offers, in place of the editor's own. */
  codeLanguages?: readonly string[] | undefined;
  /**
   * The host's own dialogs by name, opened through the editor context's
   * `openDialog({ kind: 'host', name, data })`, each typically an `EditorModal`.
   */
  dialogs?: Readonly<Record<string, ComponentType<HostDialogProps>>> | undefined;
  /** The text of the editor's menus and table handles, beside the defaults. */
  labels?: Partial<DocumentEditorLabels> | undefined;
  /**
   * Banners above the document, before the editor's own: the document out of step with its
   * template, and the template's fonts that did not load.
   */
  banners?: readonly DocumentBanner[] | undefined;
  /** The host's content before the document's pages, scrolling with them, such as its title. */
  lead?: ReactNode;
  /**
   * Shown before the document while the pages await their first layout, such as a skeleton; the
   * document is busy and inert until then.
   */
  placeholder?: ReactNode;
  /**
   * The load this editor ends (`createLoadProgress`, shown by `SessionLoading`): its first layout
   * makes the load ready, or failed.
   */
  loadProgress?: LoadProgress | undefined;
  /**
   * Marks the changes, the search matches, the proofing issues and the elements the reader has not
   * read on a scroll overview beside the frame, while the editor scrolls the document.
   */
  overview?: boolean | DocumentOverviewOptions | undefined;
  /**
   * Chrome inside the editor, after the document, such as a toolbar reading it
   * (`useDocumentEditor`). It stays mounted as the pages start and through a switch of layout.
   */
  children?: ReactNode;
  /**
   * Panels beside the document, between the toolbar and the status bar, such as a
   * `DocumentSidePanel` of the outline and search at the start and the properties at the end.
   */
  panels?: { readonly start?: ReactNode; readonly end?: ReactNode } | undefined;
}

const hooks = createHooks('document-editor', ['toolbar', 'body', 'content', 'status-bar', 'find']);

/**
 * Shows and edits a document. In page layout the pages follow every change; the template's values
 * are set on the editor as `--doc-*` properties for the stylesheet. Optionally the editor shows
 * its toolbar above the document and its status bar below it, and scrolls the document itself,
 * with overlay scrollbars.
 */
export function DocumentEditor(given: DocumentEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const authored = useZoomFit(root, usePinnedScripts(useActiveProps(given)));
  const { props, ...fonts } = useShownFonts(authored, root);
  const { state, template, isEditable = true, className } = props;
  useWheelZoom(root, props);
  useRootScrollReset(root);
  useSaveShortcut(root, props);
  useDebugShortcut(root, props);
  const { tap, ready } = useLayoutTap(props.host?.telemetry, props.onLayoutReady);
  const engine = useEngineView(props.events, props, tap);
  const { progress, view, layoutState, surface } = useEditorLayout(props, engine, {
    root,
    fonts,
    ready,
  });
  useElementIdRepair(isEditable ? view : null, state, props.repairIds);
  useZoomKeys(root, view, props);
  useChromeRegions(root, view);
  useMenuFocusReturn(root, view);
  useDocumentPlace(view, (props.zoom ?? 100) / 100);
  useAtomFocus(root);
  const refs = useCommentRefs();
  const [menuKeys] = useState<MenuKeys>(() => new Set());
  useReviewNotifications(view, props);
  // The host's props by member, so a literal written anew with each state changes nothing.
  const host = useHostProps(props);
  const labels = useMemo(() => ({ ...DEFAULT_EDITOR_LABELS, ...host.labels }), [host.labels]);
  useRoomReloadNotice(props.session, props.host?.feedback, labels.roomChangeRefused);
  useUndoKeptNotice(state, props.host?.feedback, labels.undoKeptForOthers);
  const reach = { root, refs, progress, transactions: engine.transactions, drawn: template };
  const { find, scope, exports } = useHostReach(authored, view, reach);
  const templateStyle = useMemo(() => getTemplateProperties(template), [template]);
  const { dialog, open: openDialog, close: closeDialog } = useObjectDialog(isEditable);
  const context = useShownContext(props, { view, labels, openDialog });
  const pages = usePagesStore(progress.paged);
  const { toolbarMenus, keyDialog } = useKeyDialog(openDialog);
  const shown = { labels, view, templateStyle, startCommentRef: refs.startCommentRef, menuKeys };
  const reached = { ...shown, exports, find, toolbarMenus, openDialog };
  const { chrome, following } = useChromeProps(host, reached);
  const body = (
    <EditorBody
      props={props}
      engine={engine}
      view={view}
      paged={progress.paged}
      labels={labels}
      commentRefs={refs}
      onDialog={isEditable ? keyDialog : null}
      menuKeys={menuKeys}
      isBlocked={surface.firstLayout !== 'shown'}
    />
  );
  return (
    <EditorScope context={context} pages={pages} {...scope}>
      <div
        ref={root}
        {...hooks.root({ className, props, data: rootData(props, layoutState, progress.text) })}
        style={rootStyle(props, templateStyle)}
      >
        <EditorSurface
          chrome={chrome}
          following={following}
          root={root}
          openDialog={openDialog}
          {...surface}
        >
          {body}
        </EditorSurface>
        <ObjectDialogs
          {...chrome.props}
          dialog={dialog}
          view={view}
          labels={labels}
          onClose={closeDialog}
        />
      </div>
    </EditorScope>
  );
}

// What the chrome takes, which changes only with the host's props, not with each state: the chrome
// follows each state through the store, after the pages show it (DOCE-EDITOR-1.7).
function useChromeProps(
  host: ChromeProps['props'],
  given: Omit<ChromeProps, 'props' | 'openFind'> & {
    readonly find: ReturnType<typeof useHostReach>['find'];
    readonly toolbarMenus: ToolbarMenus;
    readonly openDialog: (dialog: ObjectDialog) => void;
  },
) {
  const { labels, view, templateStyle, startCommentRef, menuKeys, exports, find } = given;
  const { toolbarMenus, openDialog } = given;
  const openFind = find.open;
  const chrome = useMemo(
    () => ({
      props: host,
      labels,
      view,
      templateStyle,
      startCommentRef,
      menuKeys,
      exports,
      openFind,
    }),
    [host, labels, view, templateStyle, startCommentRef, menuKeys, exports, openFind],
  );
  const { request: findRequest, close: onFindClose } = find;
  const following = useMemo(
    () => ({
      top: { ...chrome, findRequest, onFindClose, toolbarMenus },
      bottom: { ...chrome, openDialog },
    }),
    [chrome, findRequest, onFindClose, toolbarMenus, openDialog],
  );
  return { chrome, following };
}

// What another component reaches the editor by.
export type { DocumentStatusBarOptions } from './document-status-bar.js';
export type { DocumentMarkup, EditorContext } from './editor-context.js';
export type { ShownStore } from './editor-store.js';
export {
  EditorContextScope,
  useDocumentEditor,
  useEditorPart,
  useEditorReader,
  useEditorStore,
} from './editor-store.js';
export type { DocumentToolbarOptions } from './toolbar-items.js';
export type { DocumentLayout } from './use-document-layout.js';
export { useViewportFrames } from './visible-elements.js';
