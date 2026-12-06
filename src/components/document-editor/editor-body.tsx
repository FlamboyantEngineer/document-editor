// The editor's body: the document in its engine, with its view props (the host's keys, the
// editor's own keys, pasted figures), the comments margin around it, the caller's chrome after
// it, and the table handles.

import {
  RichTextEngineContent,
  RichTextEngineHost,
} from '@flamboyantengineer/ui-components/rich-text-editor';
import { DecorationSet, type EditorProps, type EditorView } from 'prosemirror-view';
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useMemo,
  useState,
} from 'react';
import { inlineCompletion, matchesShortcut, shortcutsOf } from '../../engine/index.js';
import { takeKey } from '../../engine/taken-keys.js';
import { documentDirection } from '../../model/index.js';
import type { DomAttributes } from '../../model/schema/dom-attributes.js';
import { keepInputAfterFocus } from '../../utils/dom-selection.js';
import { createHooks } from '../../utils/hooks.js';
import { followLinkClick } from '../../utils/link-opening.js';
import { DocumentComments } from '../document-comments/document-comments.js';
import { AbbreviationTip } from './abbreviation-tip.js';
import { useCommentedDocument, useCommentsProps } from './body-comments.js';
import { copyContentLink } from './copy-link.js';
import { DebugTooltip } from './debug-tooltip.js';
import type { DocumentEditorProps } from './document-editor.js';
import { useDocumentValues } from './document-values.js';
import type { ObjectDialog } from './editor-context.js';
import type { CommentRefs } from './editor-handle.js';
import { editorKeys, isCommentsOnly, useReadOnlyCommentKey } from './editor-keys.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { Following } from './editor-store.js';
import { figurePasteHandlers, figurePasteOptions } from './figure-paste.js';
import { refuseInFootnote } from './footnote-keys.js';
import { useHeldSelection } from './held-selection.js';
import { ObjectEditors } from './object-editors.js';
import { useOpeningAbbreviations } from './opening-abbreviations.js';
import { PagesView, useContentAttributes } from './pages-view.js';
import { plainPaste, plainPasteCancels } from './plain-paste.js';
import { debugParts } from './root-data.js';
import { useStaleScripts } from './script-entries.js';
import { suggestionAuthor } from './suggestion-policy.js';
import { TableHandles } from './table-handles.js';
import { type MenuKeys, menuTakesKey } from './trigger-menu.js';
import { withTypedText } from './typed-text.js';
import {
  READ_SELECTION_FIRST,
  SelectionFirst,
  useDispatchBody,
  type useEngineView,
} from './use-editor-engine.js';
import { useHostViewProps } from './use-host-events.js';
import {
  canonicalViewProps,
  type PagedEditor,
  projectionDispatch,
  useProjectionEvents,
} from './use-paged-projection.js';
import { useWritingDecorations } from './writing-decorations.js';

// The body's slots, in the editor's hooks.
const hooks = createHooks('document-editor', ['body', 'content']);

// Whether a link is in the document itself, rather than in the comments or the host's chrome.
const inDocument = (link: Element) => link.closest(`.${hooks.slot('content').className}`) !== null;

// In an edited document a Ctrl or Cmd click opens a link, as it follows every kind of link.
const modified = (_link: Element, event: MouseEvent) => event.ctrlKey || event.metaKey;

// The body's handlers: the held selection's; the links', which the browser never follows in place
// of the host's page, and which a click opens in a read document (DOCE-EDITOR-3.10); and the
// comments', which follow presses and clicks in the document: a click back into the page puts a
// thread being started away, and one on commented text goes to its thread.
function useBodyHandlers(pointer: CommentRefs['commentPointerRef'], props: DocumentEditorProps) {
  const { held, handlers } = useHeldSelection();
  const { editable = true, links } = props;
  const onLink = (event: ReactMouseEvent<HTMLElement>) =>
    followLinkClick(event.nativeEvent, {
      owner: event.currentTarget,
      opens: editable ? modified : () => true,
      links,
      owns: inDocument,
    });
  return {
    held,
    handlers: {
      ...handlers,
      onPointerDown: (event: ReactPointerEvent) => pointer.current?.down(event),
      onClickCapture: onLink,
      onAuxClickCapture: onLink,
      onClick: (event: ReactMouseEvent) => pointer.current?.click(event),
    },
  };
}

// The view's decorations while no writing helper draws.
const noDecorations = () => DecorationSet.empty;

/** What the editor body reads. */
interface EditorBodyProps {
  props: DocumentEditorProps;
  /** Opens one of the editor's dialogs, while the writer can edit. */
  onDialog: ((dialog: ObjectDialog) => void) | null;
  engine: ReturnType<typeof useEngineView>;
  /** The view the chrome acts on: the engine's, or its canonical view over a projection. */
  view: EditorView | null;
  /** The projection the engine renders in page layout, when the pages are one. */
  paged: PagedEditor | null;
  labels: DocumentEditorLabels;
  /** Receive the comments' ways to start a thread and to take the reader to one. */
  commentRefs: CommentRefs;
  /** The open typed menus' keys, which the document's keys ask first. */
  menuKeys: MenuKeys;
  /** The pages await or failed their first layout: the document is busy and out of reach. */
  isBlocked: boolean;
}

// The body's view props: pasted figures, the host's keys before the editor's own (comment,
// reference, script), secondary clicks left to the context menu, and the events that read the DOM
// selection first.
function useBodyViewProps({
  props,
  labels,
  startCommentRef,
  onDialog,
  menuKeys,
  held,
}: Omit<EditorBodyProps, 'engine' | 'view' | 'paged' | 'commentRefs' | 'isBlocked'> & {
  startCommentRef: CommentRefs['startCommentRef'];
  /** Focus is elsewhere on the page, so the editor draws the selection. */
  held: boolean;
}) {
  const { editable = true, assets, feedback, onCopyLink } = props;
  const commentsOnly = isCommentsOnly(props);
  const scripts = Boolean(props.scriptRunner);
  const host = useHostViewProps(props);
  const decorations = useWritingDecorations(props, labels, held);
  const [plain] = useState(plainPaste);
  // One direction for the whole document, its own, else its template's (DOCE-PAGINATION-9.12).
  const dir = documentDirection(props.state.doc, props.template);
  return useMemo(() => {
    const figures = figurePasteHandlers(figurePasteOptions({ assets, feedback }, labels));
    // The host's proofer checks the text; the browser's own spelling check stays off.
    const attributes: DomAttributes = { spellcheck: 'false', dir };
    // The read-only document takes focus as the reader selects in it when they may comment, so
    // the comment key reaches it.
    if (commentsOnly) attributes.tabindex = '0';
    const selecting = host.focus
      ? { ...READ_SELECTION_FIRST, focus: host.focus }
      : READ_SELECTION_FIRST;
    return {
      ...figures,
      // An unformatted paste the writer asked for skips the pasted images (DOCE-EDITING-5.6).
      handlePaste: (view: EditorView, event: ClipboardEvent) =>
        plain.paste(view, event) || figures.handlePaste(view, event),
      editable: () => editable,
      // Always given, so helpers turned off take their decorations off the pages too.
      decorations: decorations ?? noDecorations,
      attributes,
      handleKeyDown: (view: EditorView, event: KeyboardEvent) => {
        plain.keydown(view, event);
        // An Escape the menu, the host or an inline completion takes is not left for the chrome
        // (`takeKey`); the completion's own plugin dismisses it.
        if (menuTakesKey(menuKeys, event)) return takeKey(event);
        if (host.handleKeyDown?.(view, event)) return takeKey(event);
        if (event.key === 'Escape' && inlineCompletion(view.state)) takeKey(event);
        if (refuseInFootnote(view, event, { labels, feedback })) return true;
        const table = shortcutsOf(view.state);
        const action = editorKeys({
          startComment: startCommentRef.current,
          cannotComment: () => feedback?.notify({ tone: 'info', text: labels.commentCannotStart }),
          onDialog,
          scripts,
          copyLink: onCopyLink ? () => copyContentLink(view, onCopyLink) : null,
          state: view.state,
          run: (command) => command(view.state, view.dispatch, view),
        }).find(([id]) => matchesShortcut(table, id, event))?.[1];
        if (!action) return false;
        event.preventDefault();
        action();
        return true;
      },
      // A secondary click belongs to the context menu, which selects what it opens on: left to the
      // engine, its release would select the clicked object again and take focus from the menu.
      handleClick: (_view: EditorView, _pos: number, event: MouseEvent) => event.button === 2,
      handleDOMEvents: keepingInput({ ...selecting, ...plainPasteCancels(plain, host.blur) }),
    };
  }, [
    editable,
    host,
    onDialog,
    scripts,
    assets,
    feedback,
    labels,
    startCommentRef,
    menuKeys,
    decorations,
    onCopyLink,
    plain,
    dir,
    commentsOnly,
  ]);
}

// DOM handlers with a click or key right after focus kept, on the pages as in the web layout
// (DOCE-PAGINATION-7.22).
const keepingInput = (handlers: NonNullable<EditorProps['handleDOMEvents']>) => ({
  ...handlers,
  ...keepInputAfterFocus(handlers),
});

// The projection takes each of its states itself (`projectionDispatch`), so a commit the engine
// makes has nothing more to do.
const keepProjection = () => undefined;

// What the engine renders and how it commits: the host's state through the editor's dispatch body,
// or, while the pages are a projection, the projection's state, every transaction going to it.
function useEngineProps(
  props: DocumentEditorProps,
  {
    engine,
    paged,
    viewProps,
  }: {
    engine: EditorBodyProps['engine'];
    paged: PagedEditor | null;
    viewProps: ReturnType<typeof useBodyViewProps>;
  },
) {
  const { editable = true, suggesting = false } = props;
  const dispatchBody = useDispatchBody(props, editable && suggesting, suggestionAuthor(props));
  const projection = paged?.projection ?? null;
  const events = useProjectionEvents(projection, engine.events);
  const shownProps = useMemo(
    () => (projection ? canonicalViewProps(viewProps, projection) : withTypedText(viewProps)),
    [viewProps, projection],
  );
  const dispatchTransaction = useMemo(
    () => (projection ? projectionDispatch(projection) : dispatchBody),
    [projection, dispatchBody],
  );
  return {
    ...events,
    dispatchTransaction,
    state: props.state,
    drawn: paged ? null : props.state,
    onStateChange: paged ? keepProjection : props.onStateChange,
    props: shownProps,
    // The engine takes the decorations apart from the other view props.
    decorations: viewProps.decorations,
  };
}

// What opening a document changes, for a writer who edits directly: the scripts that run on
// opening, the texts of variables it stores none for, and, when the host asks, the abbreviations
// brought up to date with the glossary; and the variables' texts, whenever the host's change.
function useOpeningChanges(view: EditorView | null, props: EditorBodyProps['props']) {
  const { state, editable = true, suggesting = false } = props;
  const writes = editable && !suggesting;
  useStaleScripts(view, { plugins: state.plugins, runner: props.scriptRunner, enabled: writes });
  useOpeningAbbreviations(view, {
    plugins: state.plugins,
    doc: state.doc,
    glossary: props.glossary,
    enabled: writes && props.refreshAbbreviationsOnOpen === true,
  });
  useDocumentValues(view, {
    plugins: state.plugins,
    values: state.doc.attrs.values,
    variables: props.variables,
    template: props.template,
    enabled: writes,
  });
}

/** The document in its engine, with the comments margin, the caller's chrome and the table handles. */
export function EditorBody({
  props,
  engine,
  view,
  paged,
  labels,
  commentRefs,
  onDialog,
  menuKeys,
  isBlocked,
}: EditorBodyProps) {
  const { startCommentRef, openThreadRef, commentPointerRef } = commentRefs;
  const { onStateChange, editable = true, suggesting = false } = props;
  const { held, handlers: bodyHandlers } = useBodyHandlers(commentPointerRef, props);
  const viewProps = useBodyViewProps({ props, labels, startCommentRef, onDialog, menuKeys, held });
  useReadOnlyCommentKey(view, startCommentRef, isCommentsOnly(props));
  const engineProps = useEngineProps(props, { engine, paged, viewProps });
  const attributes = useContentAttributes(props, hooks.slot('content').className);
  useOpeningChanges(view, props);
  const commentsProps = useCommentsProps(props);
  const commented = useCommentedDocument(props.comments);
  // Only the document itself differs between the pages and the engine: the comments margin and the
  // host's chrome stay at their place in the tree, so they keep their state as the pages start
  // and through a switch of layout.
  const content = paged ? (
    <PagesView
      paged={paged}
      events={engineProps}
      viewProps={engineProps.props}
      attributes={attributes}
      drawing={props}
    />
  ) : (
    <RichTextEngineHost {...engineProps} nodeViews={props.nodeViews}>
      <RichTextEngineContent
        {...hooks.slot('content')}
        role="textbox"
        aria-multiline="true"
        aria-readonly={editable ? undefined : 'true'}
        aria-label={props['aria-label']}
        aria-labelledby={props['aria-labelledby']}
      />
    </RichTextEngineHost>
  );
  return (
    <div
      {...hooks.slot('body')}
      {...bodyHandlers}
      inert={isBlocked}
      aria-busy={isBlocked || undefined}
    >
      <SelectionFirst view={engine.view} state={engineProps.drawn} />
      {props.comments ? (
        <DocumentComments
          {...props.comments}
          {...commentsProps}
          onStateChange={onStateChange}
          startRef={startCommentRef}
          openRef={openThreadRef}
          pointerRef={commentPointerRef}
          view={view}
          documentRef={commented.documentRef}
        />
      ) : null}
      {commented.place(content)}
      {props.children ? <Following>{props.children}</Following> : null}
      <DebugTooltip
        view={view}
        isShown={debugParts(props.debug).blocks ?? false}
        scale={(props.zoom ?? 100) / 100}
        labels={labels}
      />
      {props.glossary ? <AbbreviationTip view={view} /> : null}
      {editable && !suggesting && props.tableHandles ? (
        <TableHandles view={view} labels={labels} />
      ) : null}
      {editable ? <ObjectEditors view={view} labels={labels} feedback={props.feedback} /> : null}
    </div>
  );
}
