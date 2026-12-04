// The card under a link in an edited document: its address, with Open, Edit and Remove. It shows
// while the caret is in the link and focus in the document, or while the pointer rests on the link
// or on the card. It never takes focus as it shows; Alt+F10 moves focus into it and Escape hides it
// until neither the caret nor the pointer is on the link, focus back in the document.

import { EditGlyph, ExternalLinkGlyph, UnlinkGlyph } from '@flamboyantengineer/ui-components/core';
import { FloatingToolbar } from '@flamboyantengineer/ui-components/floating-toolbar';
import { type EditorState, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { memo, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { matchesShortcut, setLink, shortcutsOf } from '../../engine/index.js';
import { type LinkRange, linkRangeAt } from '../../engine/object-commands.js';
import { isKeyTaken, takeKey } from '../../engine/taken-keys.js';
import type { LinkAdapter } from '../../host/index.js';
import { createHooks } from '../../utils/hooks.js';
import { isElement } from '../../utils/is-element.js';
import { openableAddress, openLink } from '../../utils/link-opening.js';
import { ToolbarItemGroups } from './document-toolbar.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useEditorPart } from './editor-store.js';
import { selectionRect, useDocumentFocus } from './selection-toolbar.js';
import type { ToolbarGroup } from './toolbar-items.js';

const hooks = createHooks('document-editor', ['link-card', 'link-card-address']);

// How long the pointer rests on a link before its card shows, and away from both before it hides.
const SHOW_DELAY = 400;
const HIDE_DELAY = 300;

/** What the link card reads. */
interface DocumentLinkCardProps {
  readonly view: EditorView | null;
  /** The host's links adapter, which Open hands the address to. */
  readonly links?: LinkAdapter | undefined;
}

// The link at the caret, while the selection is a caret.
const caretLink = (state: EditorState) => (state.selection.empty ? linkRangeAt(state) : null);

const sameLink = (a: LinkRange | null, b: LinkRange | null) =>
  a?.from === b?.from && a?.to === b?.to && a?.href === b?.href;

// What the card reads from the editor: the link at the caret, and its labels.
interface CardPart {
  readonly caret: LinkRange | null;
  readonly labels: DocumentEditorLabels;
}

const cardPart = (context: EditorContext): CardPart => ({
  caret: caretLink(context.state),
  labels: context.labels,
});

const sameCardPart = (a: CardPart, b: CardPart) =>
  sameLink(a.caret, b.caret) && a.labels === b.labels;

// The link a link element in the document carries, as the view's state holds it now.
function linkOfElement(view: EditorView, element: Element): LinkRange | null {
  if (view.isDestroyed || !view.dom.contains(element)) return null;
  try {
    return linkRangeAt(view.state, view.posAtDOM(element, 0));
  } catch {
    return null;
  }
}

// The link element the pointer rests on in the document, held while the pointer moves onto the
// card: it changes a moment after the pointer does, so passing over a link shows nothing.
function useHoveredLink(view: EditorView | null, card: RefObject<HTMLElement | null>) {
  const [hovered, setHovered] = useState<Element | null>(null);
  useEffect(() => {
    if (!view) return undefined;
    const owner = view.dom.ownerDocument;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown: Element | null = null;
    let pending: Element | null = null;
    const show = (link: Element | null) => {
      shown = link;
      setHovered(link);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const target = isElement(event.target) ? event.target : null;
      // The card keeps the link it shows.
      if (target && card.current?.contains(target)) {
        clearTimeout(timer);
        pending = shown;
        return;
      }
      const link = target && view.dom.contains(target) ? target.closest('a[href]') : null;
      if (link === pending) return;
      pending = link;
      clearTimeout(timer);
      timer = setTimeout(() => show(link), link ? SHOW_DELAY : HIDE_DELAY);
    };
    owner.addEventListener('pointermove', onMove);
    return () => {
      clearTimeout(timer);
      owner.removeEventListener('pointermove', onMove);
    };
  }, [view, card]);
  return hovered;
}

// Puts the selection on a link unless it is in it already, for the commands that act on the link
// at the selection.
function selectLink(view: EditorView, { from, to }: LinkRange) {
  const { state } = view;
  if (state.selection.from >= from && state.selection.to <= to) return;
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

// The card's buttons, for the link it shows: Open, Edit and Remove.
function linkGroups(
  view: EditorView | null,
  link: LinkRange | null,
  { labels, links }: { labels: DocumentEditorLabels | null; links: LinkAdapter | undefined },
): ToolbarGroup[] {
  if (!view || !link || !labels) return [];
  return [
    {
      id: 'link',
      items: [
        {
          kind: 'button',
          id: 'open-link',
          label: labels.openLink,
          icon: ExternalLinkGlyph,
          run: () => openLink({ owner: view.dom, links }, link.href, null),
          isEnabled: () => openableAddress(link.href) !== null,
        },
        {
          kind: 'button',
          id: 'edit-link',
          label: labels.editLink,
          icon: EditGlyph,
          run: (context) => {
            selectLink(view, link);
            context.openDialog({ kind: 'link' });
          },
        },
        {
          kind: 'button',
          id: 'remove-link',
          label: labels.removeLink,
          icon: UnlinkGlyph,
          run: (context) => {
            selectLink(view, link);
            context.run(setLink(''));
            view.focus();
          },
        },
      ],
    },
  ];
}

// The table's `focus-toolbar` key (Alt+F10) in the document moves focus to the card's first
// control while it shows; Escape there hides it (`onEscape`), before anything else around the
// document takes Escape.
function useCardKeys(
  view: EditorView | null,
  row: RefObject<HTMLDivElement | null>,
  onEscape: () => void,
) {
  useEffect(() => {
    if (!view) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      const first = row.current?.querySelector<HTMLElement>('button:not([disabled])');
      if (!first) return;
      if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (isKeyTaken(event)) return;
        event.preventDefault();
        takeKey(event);
        onEscape();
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

const keyOf = (link: LinkRange | null) => (link ? `${link.from}:${link.to}` : '');

// The link the card is for: the one the pointer rests on, or else the caret's while focus is in the
// document or in the card, no pointer is pressed on the document, and Escape has not hidden it.
function useCardLink(
  view: EditorView | null,
  caret: LinkRange | null,
  card: RefObject<HTMLElement | null>,
) {
  const hovered = useHoveredLink(view, card);
  const { focused, pressing } = useDocumentFocus(view);
  const [inside, setInside] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const hoveredLink = view && hovered ? linkOfElement(view, hovered) : null;
  // Escape hides the card until neither the caret nor the pointer is on the link it showed.
  const hidden = (each: LinkRange | null) => each !== null && keyOf(each) === dismissed;
  if (dismissed !== null && !hidden(caret) && !hidden(hoveredLink)) setDismissed(null);
  const atCaret = (focused || inside) && !pressing && !hidden(caret) ? caret : null;
  const link = (hidden(hoveredLink) ? null : hoveredLink) ?? atCaret;
  return { link, setInside, setDismissed };
}

/**
 * The card under a link in an edited document (DOCE-EDITOR-4.33): the link the pointer rests on,
 * or else the one holding the caret while focus is in the document or in the card, not while a
 * pointer is still pressed; it shows the link's address and Open, Edit and Remove.
 */
export const DocumentLinkCard = memo(function DocumentLinkCard({
  view,
  links,
}: DocumentLinkCardProps) {
  const part = useEditorPart(cardPart, sameCardPart);
  const card = useRef<HTMLElement | null>(null);
  const row = useRef<HTMLDivElement | null>(null);
  const caret = part?.caret ?? null;
  const { link, setInside, setDismissed } = useCardLink(view, caret, card);
  const key = keyOf(link);
  const { from = 0, to = 0, href = '' } = link ?? {};
  const shown = link !== null;
  const labels = part?.labels ?? null;
  // The buttons are made again only when the link's place or address changes.
  const groups = useMemo(
    () => linkGroups(view, shown ? { from, to, href } : null, { labels, links }),
    [view, shown, from, to, href, labels, links],
  );
  const trigger = useMemo(() => ({ current: view?.dom ?? null }), [view]);
  const onEscape = useMemo(() => () => setDismissed(key), [key, setDismissed]);
  useCardKeys(caret && key === keyOf(caret) ? view : null, row, onEscape);
  if (!labels || !view) return null;
  return (
    <FloatingToolbar
      {...hooks.slot('link-card')}
      ref={card}
      aria-label={labels.linkCard}
      isOpen={link !== null}
      triggerRef={trigger}
      getTargetRect={() => (link ? selectionRect(view, link.from, link.to) : null)}
      targetKey={key}
      placement="bottom start"
      rowRef={row}
      onFocus={() => setInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setInside(false);
      }}
      onDismiss={() => {
        setDismissed(key);
        setInside(false);
        view.focus();
      }}
    >
      <span {...hooks.slot('link-card-address')} title={href}>
        {href}
      </span>
      <ToolbarItemGroups groups={groups} />
    </FloatingToolbar>
  );
});
