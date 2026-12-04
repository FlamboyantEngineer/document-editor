// The floating toolbar over selected text: the character formats and the link, and a comment while
// the reader may comment, over the selection while the writer selects in the document. It never
// takes focus as it shows; Alt+F10 moves focus into it and Escape hides it until the selection
// changes, focus back in the document.

import { ChatBubblePlusGlyph } from '@flamboyantengineer/ui-components/core';
import { FloatingToolbar } from '@flamboyantengineer/ui-components/floating-toolbar';
import { type EditorState, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canStartComment, matchesShortcut, shortcutsOf } from '../../engine/index.js';
import { isKeyTaken, takeKey } from '../../engine/taken-keys.js';
import { createHooks } from '../../utils/hooks.js';
import { ToolbarItemGroups } from './document-toolbar.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useEditorPart } from './editor-store.js';
import { markItems } from './format-items.js';
import { linkItem } from './insert-controls.js';
import {
  arrangeToolbar,
  sameBasics,
  type ToolbarBasics,
  toolbarBasics,
  type ToolbarButtonItem,
  type ToolbarGroup,
  type ToolbarItem,
} from './toolbar-items.js';

const hooks = createHooks('document-editor', ['selection-toolbar']);

/** How the host shapes the floating toolbar over selected text. */
export interface SelectionToolbarOptions {
  /** Items added to the toolbar's, each joining the group it names, as the toolbar's items do. */
  readonly items?: readonly ToolbarItem[] | undefined;
  /** Rearranges the groups once the items joined them: reorders, drops or regroups items. */
  readonly arrange?: ((groups: readonly ToolbarGroup[]) => readonly ToolbarGroup[]) | undefined;
}

/** The selection toolbar's own groups and the ids of their items. */
export const SELECTION_TOOLBAR_GROUPS = {
  marks: [
    'bold',
    'italic',
    'underline',
    'strikethrough',
    'code',
    'superscript',
    'subscript',
    'link',
  ],
  comment: ['comment'],
} as const;

// The comment item, shown while the reader may comment, as the context menu's.
function commentItem(
  labels: DocumentEditorLabels,
  startCommentRef: RefObject<(() => void) | null>,
): ToolbarButtonItem {
  return {
    kind: 'button',
    id: 'comment',
    label: labels.addComment,
    icon: ChatBubblePlusGlyph,
    run: () => startCommentRef.current?.(),
    isVisible: () => startCommentRef.current !== null,
    isEnabled: (context) => canStartComment(context.state),
  };
}

// The selected text's range, or null while nothing is selected or the selection is not text.
function selectedText(state: EditorState): { from: number; to: number } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  return { from: selection.from, to: selection.to };
}

/** The box around a range of text, in the viewport: from its first character's line to its last's. */
export function selectionRect(view: EditorView, from: number, to: number): DOMRect | null {
  if (view.isDestroyed) return null;
  try {
    const start = view.coordsAtPos(from, 1);
    const end = view.coordsAtPos(to, -1);
    const left = Math.min(start.left, end.left);
    const top = Math.min(start.top, end.top);
    return new DOMRect(
      left,
      top,
      Math.max(start.right, end.right) - left,
      Math.max(start.bottom, end.bottom) - top,
    );
  } catch {
    return null;
  }
}

/** Whether focus is in the document, and whether a pointer is pressed on it, as the reader selects. */
export function useDocumentFocus(view: EditorView | null) {
  const [focused, setFocused] = useState(() => view?.hasFocus() ?? false);
  const [pressing, setPressing] = useState(false);
  useEffect(() => {
    if (!view) return undefined;
    const { dom } = view;
    const owner = dom.ownerDocument.defaultView;
    const onFocusIn = () => setFocused(true);
    const onFocusOut = () => setFocused(false);
    const onDown = (event: PointerEvent) => {
      if (event.button === 0) setPressing(true);
    };
    // A press ends when it is let go, or when the browser cancels it, as it does when a touch turns
    // into a scroll: otherwise the toolbar would wait for a release that never comes.
    const onUp = () => setPressing(false);
    dom.addEventListener('focusin', onFocusIn);
    dom.addEventListener('focusout', onFocusOut);
    dom.addEventListener('pointerdown', onDown);
    owner?.addEventListener('pointerup', onUp);
    owner?.addEventListener('pointercancel', onUp);
    return () => {
      dom.removeEventListener('focusin', onFocusIn);
      dom.removeEventListener('focusout', onFocusOut);
      dom.removeEventListener('pointerdown', onDown);
      owner?.removeEventListener('pointerup', onUp);
      owner?.removeEventListener('pointercancel', onUp);
    };
  }, [view]);
  return { focused, pressing };
}

// The table's `focus-toolbar` key (Alt+F10) in the document moves focus to the toolbar's first
// control, while it shows, before the editor's toolbar would take it; Escape there
// hides it (`onEscape`), before anything else around the document takes Escape.
function useFocusKey(
  view: EditorView | null,
  row: RefObject<HTMLDivElement | null>,
  onEscape: (view: EditorView) => void,
) {
  useEffect(() => {
    if (!view) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const first = row.current?.querySelector<HTMLElement>('button:not([disabled])');
      if (!first) return;
      // The engine prevents every Escape's default, so a taken one is told apart (`takeKey`).
      if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (isKeyTaken(event)) return;
        event.preventDefault();
        takeKey(event);
        onEscape(view);
      } else if (event.defaultPrevented) {
        return;
      } else if (matchesShortcut(shortcutsOf(view.state), 'focus-toolbar', event)) {
        event.preventDefault();
        first.focus();
      }
    };
    view.dom.addEventListener('keydown', onKeyDown);
    return () => view.dom.removeEventListener('keydown', onKeyDown);
  }, [view, row, onEscape]);
}

/** What the selection toolbar reads. */
interface DocumentSelectionToolbarProps {
  view: EditorView | null;
  startCommentRef: RefObject<(() => void) | null>;
  options: SelectionToolbarOptions;
}

// What the toolbar's groups are built from: the same for every state while the editor's setup is.
interface GroupsBasics extends ToolbarBasics {
  readonly editable: boolean;
}

const groupsBasics = (context: EditorContext): GroupsBasics => ({
  ...toolbarBasics(context),
  editable: context.editable,
});

const sameGroupsBasics = (a: GroupsBasics, b: GroupsBasics) =>
  sameBasics(a, b) && a.editable === b.editable;

// The groups the toolbar's own items and the host's make, as the host arranges them: the formats
// only while the writer can edit.
function useSelectionGroups({ startCommentRef, options }: DocumentSelectionToolbarProps) {
  const basics = useEditorPart(groupsBasics, sameGroupsBasics);
  return useMemo(() => {
    if (!basics) return [];
    const { schema, labels, shortcuts, editable } = basics;
    const marks = {
      id: 'marks',
      items: [...markItems(schema, labels, shortcuts), linkItem(labels)],
    };
    const comment = { id: 'comment', items: [commentItem(labels, startCommentRef)] };
    return arrangeToolbar(editable ? [marks, comment] : [comment], options);
  }, [basics, startCommentRef, options]);
}

// Where the toolbar stands for a state: over the selected text while any of its items shows.
interface Placement {
  readonly range: { readonly from: number; readonly to: number } | null;
  readonly shown: boolean;
  readonly label: string;
}

const samePlacement = (a: Placement, b: Placement) =>
  a.range?.from === b.range?.from &&
  a.range?.to === b.range?.to &&
  a.shown === b.shown &&
  a.label === b.label;

/**
 * The floating toolbar over selected text (DOCE-EDITOR-4.21): it shows while text is selected and
 * focus is in the document or in it, not while a pointer is still selecting, and its items read the
 * editor's state as the toolbar's do. It draws again only when the selected text, whether any item
 * shows, or the items' look changes.
 */
export const DocumentSelectionToolbar = memo(function DocumentSelectionToolbar(
  props: DocumentSelectionToolbarProps,
) {
  const { view } = props;
  const groups = useSelectionGroups(props);
  const placement = useEditorPart(
    useCallback(
      (context: EditorContext): Placement => ({
        range: selectedText(context.state),
        shown: groups.some((group) =>
          group.items.some((item) => item.isVisible?.(context) ?? true),
        ),
        label: context.labels.selectionToolbar,
      }),
      [groups],
    ),
    samePlacement,
  );
  const row = useRef<HTMLDivElement | null>(null);
  const trigger = useMemo(() => ({ current: view?.dom ?? null }), [view]);
  const { focused, pressing } = useDocumentFocus(view);
  const [inside, setInside] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const dismiss = useCallback((shown: EditorView) => {
    const range = selectedText(shown.state);
    setDismissed(range ? `${range.from}:${range.to}` : '');
  }, []);
  useFocusKey(view, row, dismiss);
  if (!placement) return null;
  const { range, shown, label } = placement;
  const key = range ? `${range.from}:${range.to}` : '';
  const isOpen =
    shown &&
    view !== null &&
    range !== null &&
    (focused || inside) &&
    !pressing &&
    dismissed !== key;
  return (
    <FloatingToolbar
      {...hooks.slot('selection-toolbar')}
      aria-label={label}
      isOpen={isOpen}
      triggerRef={trigger}
      getTargetRect={() => (view && range ? selectionRect(view, range.from, range.to) : null)}
      targetKey={key}
      rowRef={row}
      onFocus={() => setInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setInside(false);
      }}
      onDismiss={() => {
        setDismissed(key);
        setInside(false);
        view?.focus();
      }}
    >
      <ToolbarItemGroups groups={groups} />
    </FloatingToolbar>
  );
});
