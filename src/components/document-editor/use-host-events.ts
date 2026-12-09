// The editor's notifications to its host, beside the engine's: the selection moving, focus coming
// and going, and the writer's changes to the content, without the editor's own layouts and marks.
// And the host's own keys, which run before the editor's.

import { keydownHandler } from 'prosemirror-keymap';
import type { Command, EditorState, Selection, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditAddress } from '../../engine/automation-address.js';
import { isRemoteTransaction, type RegionChange, type ReviewChange } from '../../engine/index.js';
import { proofingKey } from '../../engine/proofing.js';
import type { Suggestion } from '../../engine/suggestion-decisions.js';
import { repairVariableTokens, VARIABLE_TOKENS_REPAIR } from '../../engine/variable-tokens.js';
import type { TemplatePartChange } from '../../model/index.js';
import { isPaginationTransaction } from '../../pagination/index.js';
import { readDomSelection } from '../../utils/dom-selection.js';
import { type Fields, isFields, isObject } from '../../utils/value-guards.js';
import type { ChangeBar } from './use-change-notifications.js';

/** What the editor tells its host. */
export interface DocumentEditorNotifications {
  /** The selection moved, by the writer or a change. */
  readonly onSelectionChange?: ((selection: Selection, state: EditorState) => void) | undefined;
  /** The document took or lost focus. */
  readonly onFocusChange?: ((focused: boolean) => void) | undefined;
  /**
   * The document's content changed: every change but the editor's own layouts of the pages and
   * proofing marks, such as to save it, with its cause.
   */
  readonly onContentChange?: ((tr: Transaction, cause: ContentChangeCause) => void) | undefined;
  /**
   * A change only anchored, resolved, reopened or removed comment threads, or named a suggestion's
   * thread (`getReviewChange`), with the threads and suggestions it touched; it is a content
   * change too, since anchors are stored with the document.
   */
  readonly onReviewChange?: ((change: ReviewChange, tr: Transaction) => void) | undefined;
  /** The pages are laid out for the first time, or the web layout shows: the editor is ready. */
  readonly onLayoutReady?: (() => void) | undefined;
  /**
   * The pages could not be laid out for the first time: the document stays covered by the error
   * the editor shows in its place.
   */
  readonly onLayoutFailed?: (() => void) | undefined;
  /** The document's suggestions changed: added, decided, edited or discussed. */
  readonly onSuggestionsChange?: ((suggestions: readonly Suggestion[]) => void) | undefined;
  /** The change bars a comparison draws changed, measured on their pages (`ChangeBar`). */
  readonly onChangeBarsChange?: ((bars: readonly ChangeBar[]) => void) | undefined;
  /**
   * Makes the pages' headers and footers editable in place, as a template editor does: each edit
   * shows on every page of its section and is handed here to write into the template.
   */
  readonly onRegionChange?: ((change: RegionChange) => void) | undefined;
  /**
   * Makes a template's section content and placeholders editable in place on its preview shown in
   * parts (`createTemplatePreview`), handing each part's edit here to write into the template.
   */
  readonly onTemplatePartChange?: ((change: TemplatePartChange) => void) | undefined;
  /**
   * Copies a link to the content: the context menu's Copy link and `Mod-Shift-k` hand it the
   * address of the element holding the selection, with the selected text's offsets when text is
   * selected (`contentLinkAddress`), in a read document too. The host makes and copies the link.
   */
  readonly onCopyLink?: ((address: EditAddress) => void) | undefined;
  /** The host's own keys, such as `Mod-s`, which run before the editor's. */
  readonly keymap?: Readonly<Record<string, Command>> | undefined;
}

/**
 * Why the content changed: `remote` for another writer's change (`isRemoteTransaction`), and
 * `repair` for the editor's repair of `{{key}}` text (`repairVariableTokens`). Neither is the
 * writer's.
 */
export interface ContentChangeCause {
  readonly remote: boolean;
  readonly repair: boolean;
}

/** The cause of a content change. */
export function getContentChangeCause(tr: Transaction): ContentChangeCause {
  return { remote: isRemoteTransaction(tr), repair: tr.getMeta(VARIABLE_TOKENS_REPAIR) === true };
}

/**
 * The props an editor shows: while `isActive` is false, the state it last showed while active, so a
 * hidden editor follows no change until it is shown again.
 */
export function useActiveProps<
  Props extends { state: EditorState; isActive?: boolean | undefined },
>(props: Props): Props {
  // Held outside React's state, so following each state does not draw the editor again, and taken
  // in the layout effect of the commit that shows it, so a render React drops never moves it.
  const [held] = useState(() => createShownState(props.state));
  const active = props.isActive ?? true;
  const shown = active ? props.state : held.shown();
  useLayoutEffect(() => {
    if (active) held.show(shown);
  }, [held, active, shown]);
  return shown === props.state ? props : { ...props, state: shown };
}

// The state an editor last showed while active.
function createShownState(first: EditorState) {
  let shown = first;
  return {
    shown: () => shown,
    show(state: EditorState) {
      shown = state;
    },
  };
}

/** The props an editor takes from its host apart from the state it shows. */
export type HostProps<Props extends { state: EditorState }> = Omit<Props, 'state'>;

/**
 * The host's props without the state, the same object for as long as each of them is the same, so
 * the parts that take them draw again only when the host gives another (DOCE-EDITOR-1.7).
 */
export function useHostProps<Props extends { state: EditorState }>(props: Props): HostProps<Props> {
  // Taken during render: a render React drops can leave its props held, but the held props are
  // returned only while each member equals the one given, so no render sees props it was not given.
  const [held] = useState(createHeldProps<Props>);
  return held.take(props);
}

// The host's props last taken, without the state.
function createHeldProps<Props extends { state: EditorState }>() {
  let last: HostProps<Props> | null = null;
  return {
    take(props: Props): HostProps<Props> {
      if (last && sameHostProps(last, props)) return last;
      const { state: _state, ...host } = props;
      last = host;
      return host;
    },
  };
}

// Whether the props are those held, apart from the state: each the same, or a plain object or an
// array a host writes anew on each render with the same members, such as `debug={{ blocks: true }}`.
function sameHostProps<Props extends { state: EditorState }>(
  held: HostProps<Props>,
  props: Props,
): boolean {
  const given = Object.entries(props).filter(([name]) => name !== 'state');
  const kept = new Map(Object.entries(held));
  return (
    given.length === kept.size &&
    given.every(([name, value]) => kept.has(name) && sameProp(kept.get(name), value))
  );
}

const isPlain = <V>(value: V): value is V & Fields =>
  isObject(value) && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

// One prop against the one held: the same, or the same members one level down.
function sameProp<V>(held: V, given: V): boolean {
  if (Object.is(held, given)) return true;
  if (!isPlain(held) || !isPlain(given) || Array.isArray(held) !== Array.isArray(given)) {
    return false;
  }
  const names = Object.keys(given);
  return (
    names.length === Object.keys(held).length &&
    names.every((name) => name in held && Object.is(held[name], given[name]))
  );
}

/** Whether a transaction changes the document's content, rather than its layout or marks. */
export function isContentChange(tr: Transaction): boolean {
  return tr.docChanged && !isPaginationTransaction(tr) && !tr.getMeta(proofingKey);
}

/** Calls the host's selection notification as the shown selection changes. */
export function useSelectionNotification(
  state: EditorState,
  onSelectionChange: DocumentEditorNotifications['onSelectionChange'],
) {
  const last = useRef<Selection | null>(null);
  useEffect(() => {
    if (!onSelectionChange || last.current?.eq(state.selection)) return;
    last.current = state.selection;
    onSelectionChange(state.selection, state);
  }, [state, onSelectionChange]);
}

// Whether the view holds a pointer press, which ProseMirror keeps internal.
function pointerPressed(view: EditorView): boolean {
  if (!('input' in view)) return false;
  const { input } = view;
  return isFields(input) && Boolean(input['mouseDown']);
}

// Tells the host once the click that moved focus has placed the caret and the view has read it:
// a host that renders as focus moves, mid-click, would otherwise redraw the old selection over the
// caret the click is placing. Focus the document lost meanwhile, already told, is not told after.
function afterClick(view: EditorView, notify: () => void) {
  const owner = view.dom.ownerDocument.defaultView;
  if (!owner) return;
  let timer: number | undefined;
  let cancelled = false;
  const later = () => {
    timer = owner.setTimeout(() => {
      if (view.isDestroyed || !view.hasFocus()) return;
      readDomSelection(view);
      if (!cancelled && !view.isDestroyed && view.hasFocus()) notify();
    }, 0);
  };
  if (pointerPressed(view)) {
    owner.addEventListener('mouseup', later, { once: true });
  } else later();
  return () => {
    cancelled = true;
    owner.removeEventListener('mouseup', later);
    owner.clearTimeout(timer);
  };
}

/** The view props the notifications and the host's keys need. */
export function useHostViewProps(host: DocumentEditorNotifications) {
  const { onFocusChange, keymap } = host;
  const latest = useRef(onFocusChange);
  const pending = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    latest.current = onFocusChange;
  }, [onFocusChange]);
  const tracksFocus = onFocusChange !== undefined;
  useLayoutEffect(
    () => () => {
      pending.current?.();
      pending.current = undefined;
    },
    [tracksFocus],
  );
  return useMemo(() => {
    const keys = keymap ? keydownHandler(keymap) : null;
    return {
      handleKeyDown: keys
        ? (view: EditorView, event: KeyboardEvent) => keys(view, event)
        : undefined,
      focus: tracksFocus
        ? (view: EditorView) => {
            pending.current?.();
            pending.current = afterClick(view, () => {
              pending.current = undefined;
              latest.current?.(true);
            });
            return false;
          }
        : undefined,
      blur: tracksFocus
        ? () => {
            pending.current?.();
            pending.current = undefined;
            latest.current?.(false);
            return false;
          }
        : undefined,
    };
  }, [tracksFocus, keymap]);
}

/**
 * Makes the `{{key}}` text of the document a view opens with live variables, once per document it
 * is given, while `enabled`.
 */
export function useVariableTokenRepair(
  view: EditorView | null,
  state: EditorState,
  enabled: boolean,
) {
  const { plugins } = state;
  useEffect(() => {
    // A layout switch destroys the pages' view before this effect sees the next one.
    if (!view || view.isDestroyed || !enabled) return;
    const tokens = repairVariableTokens(view.state);
    if (tokens) view.dispatch(tokens);
  }, [view, plugins, enabled]);
}

/**
 * Calls the host once when the editor is first laid out: on the first layout of its pages, which
 * the returned tap sees, or when the editor signals that it shows the web layout.
 */
export function useLayoutReady(onLayoutReady: (() => void) | undefined) {
  const ready = useRef(false);
  const latest = useRef(onLayoutReady);
  useEffect(() => {
    latest.current = onLayoutReady;
  }, [onLayoutReady]);
  return useMemo(() => {
    const signal = () => {
      if (ready.current) return;
      ready.current = true;
      latest.current?.();
    };
    return {
      signal,
      tap: (tr: Transaction) => {
        if (isPaginationTransaction(tr)) signal();
      },
    };
  }, []);
}
