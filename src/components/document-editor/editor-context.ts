// What the editor's chrome and a host's own controls act on: the engine's view, the state shown,
// whether the writer can edit, and the editor's labels, with a way to run a command. The editor
// hands it to toolbar items and context menu providers, and to any component inside it through
// its store (`useEditorPart`, `useDocumentEditor`).

import type { Attrs } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useMemo } from 'react';
import { isActive, isPositionLocked } from '../../engine/index.js';
import type { EditingMode } from '../../host/index.js';
import { editorComments } from '../document-comments/document-comments.js';
import type { DocumentEditorProps } from './document-editor.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import type { DocumentLayout } from './use-document-layout.js';

/** How suggestions show in the document. */
export type DocumentMarkup = 'all' | 'simple' | 'final' | 'original';

/**
 * A dialog of the editor's that inserts or changes an object at the selection: math, inline or as
 * a block, a figure or its size, a link, linked code, the caption of a table, figure or code block, a reference,
 * an abbreviation or a symbol, or one of the host's own. It changes the object selected, or inserts one.
 */
export type ObjectDialog =
  | { readonly kind: 'math'; readonly display: boolean }
  | { readonly kind: 'figure'; readonly figureType?: 'image' | 'diagram' | undefined }
  /** Resizes the figure selected. */
  | { readonly kind: 'figure-size' }
  /** Draws a new diagram in the host's editor at once and inserts it, with no dialog of its own. */
  | { readonly kind: 'diagram' }
  | { readonly kind: 'link' }
  | { readonly kind: 'linked-code' }
  | { readonly kind: 'caption' }
  | { readonly kind: 'reference'; readonly reference?: 'internal' | 'external' | undefined }
  /** Confirms taking the update of the citation at the selection. */
  | { readonly kind: 'reference-update' }
  | { readonly kind: 'abbreviation' }
  | { readonly kind: 'script' }
  /** The symbol picker as a dialog, for the menus that cannot hold its grid. */
  | { readonly kind: 'symbol' }
  /** One of the host's own dialogs (`dialogs`), by its name, with what the opener hands it. */
  | { readonly kind: 'host'; readonly name: string; readonly data?: unknown };

/**
 * A reference type of the host's own, which the reference menu offers after the editor's: picking
 * it, or editing a reference of the type, opens the host's dialog of that name (`dialogs`), handed
 * `{ refType }`.
 */
export interface ReferenceKind {
  /** The reference type its references record, which the schema knows (`referenceTypes`). */
  readonly refType: string;
  /** The reference menu's entry, which also titles the dialog. */
  readonly label: string;
  /** The name of the host's dialog that inserts and edits references of the type. */
  readonly dialog: string;
}

/** The editor as its chrome and a host's controls see it. */
export interface EditorContext {
  /** The engine's view, once it is mounted. */
  readonly view: EditorView | null;
  /** The state the editor shows. */
  readonly state: EditorState;
  /** Whether the writer can edit the document now. */
  readonly isEditable: boolean;
  /** Whether the selection's head is at a locked position (`createEditLock`). */
  readonly locked: boolean;
  /** How the writer works in the document now. */
  readonly mode: EditingMode;
  /** Whether an editable document takes changes as suggestions. */
  readonly isSuggesting: boolean;
  /** How suggestions show. */
  readonly markup: DocumentMarkup;
  /** On pages or in the web layout. */
  readonly layout: DocumentLayout;
  /** The document's zoom, in percent. */
  readonly zoom: number;
  readonly labels: DocumentEditorLabels;
  /** Whether a command can run on the state shown, while the writer can edit there. */
  canRun(command: Command): boolean;
  /**
   * Whether the mark or node of a schema name holds at the selection shown, with each of `attrs`
   * when given (`isActive`).
   */
  isActive(name: string, attrs?: Attrs): boolean;
  /** Runs a command on the view's latest state, then returns focus to the document. */
  run(command: Command): void;
  /** Opens one of the editor's dialogs for the selection; nothing while the editor has none. */
  openDialog(dialog: ObjectDialog): void;
}

/** What the editor context says beside its view and state. */
export interface EditorContextOptions {
  readonly isEditable: boolean;
  readonly labels: DocumentEditorLabels;
  readonly openDialog?: ((dialog: ObjectDialog) => void) | undefined;
  /** Runs a command on the view, the same function for every state of one view (`runOn`). */
  readonly run?: ((command: Command) => void) | undefined;
  /** Whether an editable document takes changes as suggestions. Defaults to false. */
  readonly isSuggesting?: boolean | undefined;
  /** Whether a read document may be commented on. Defaults to false. */
  readonly isCommenting?: boolean | undefined;
  readonly markup?: DocumentMarkup | undefined;
  readonly layout?: DocumentLayout | undefined;
  readonly zoom?: number | undefined;
}

/** The mode the editor's props put the writer in. */
export function editingModeOf({
  isEditable,
  isSuggesting = false,
  isCommenting = false,
}: Pick<EditorContextOptions, 'isEditable' | 'isSuggesting' | 'isCommenting'>): EditingMode {
  if (isEditable) return isSuggesting ? 'suggest' : 'edit';
  return isCommenting ? 'comment' : 'read';
}

/** Runs a command on the view's latest state, then returns focus to the document. */
function runOn(view: EditorView | null): (command: Command) => void {
  return (command) => {
    if (!view) return;
    command(view.state, view.dispatch, view);
    view.focus();
  };
}

// What a context reads from its state: the state, whether its selection is locked, and the
// commands and marks that apply there.
function stateParts(view: EditorView | null, state: EditorState, editable: boolean) {
  const locked = isPositionLocked(state, state.selection.head);
  return {
    state,
    locked,
    canRun: (command: Command) =>
      editable && !locked && view !== null && command(state, undefined, view),
    isActive: (name: string, attrs?: Attrs) => isActive(state, name, attrs),
  };
}

/** The editor context for a view and a state. */
export function createEditorContext(
  view: EditorView | null,
  state: EditorState,
  options: EditorContextOptions,
): EditorContext {
  const { openDialog = () => undefined, isEditable, labels, run = runOn(view) } = options;
  return {
    view,
    ...stateParts(view, state, isEditable),
    isEditable,
    labels,
    mode: editingModeOf(options),
    isSuggesting: isEditable && (options.isSuggesting ?? false),
    markup: options.markup ?? 'all',
    layout: options.layout ?? 'page',
    zoom: options.zoom ?? 100,
    openDialog,
    run,
  };
}

/** The same editor context on another state of its view, as once a command has run. */
export const contextOnState = (context: EditorContext, state: EditorState): EditorContext => ({
  ...context,
  ...stateParts(context.view, state, context.isEditable),
});

/**
 * Why the writer cannot change the document at the selection, for a control's disabled reason:
 * the document is read, or the position is locked; none while they can.
 */
export function unavailableReason(context: EditorContext): string | undefined {
  if (!context.isEditable) return context.labels.reasonReading;
  return context.locked ? context.labels.reasonLocked : undefined;
}

/** What the editor's props say of it in its context: its mode, markup, layout and zoom. */
export function contextOptionsOf(
  props: Omit<DocumentEditorProps, 'state'>,
  { labels, openDialog }: Pick<EditorContextOptions, 'labels' | 'openDialog'>,
): EditorContextOptions {
  const { isEditable = true, isSuggesting, markup, layout, zoom } = props;
  const comments = editorComments(props.comments, props.host);
  const isCommenting = Boolean(comments) && comments?.canComment !== false;
  return { isEditable, labels, openDialog, isSuggesting, isCommenting, markup, layout, zoom };
}

/**
 * The editor context of the view and the state shown, with the props' mode, markup, layout and
 * zoom. Its `view`, `labels`, `openDialog` and `run` keep their identity from one state to the
 * next, so a part reading only them never draws again.
 */
export function useShownContext(
  props: DocumentEditorProps,
  {
    view,
    labels,
    openDialog,
  }: {
    view: EditorView | null;
    labels: DocumentEditorLabels;
    openDialog: (dialog: ObjectDialog) => void;
  },
): EditorContext {
  const { state } = props;
  const { isEditable, isSuggesting, isCommenting, markup, layout, zoom } = contextOptionsOf(props, {
    labels,
  });
  const run = useMemo(() => runOn(view), [view]);
  return useMemo(
    () =>
      createEditorContext(view, state, {
        isEditable,
        labels,
        openDialog,
        run,
        isSuggesting,
        isCommenting,
        markup,
        layout,
        zoom,
      }),
    [
      view,
      state,
      isEditable,
      labels,
      openDialog,
      run,
      isSuggesting,
      isCommenting,
      markup,
      layout,
      zoom,
    ],
  );
}
