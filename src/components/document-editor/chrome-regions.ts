// Keys between the document and the chrome around it: Tab stays in the document (DOCE-EDITING-2.5),
// so the shortcut table's region keys take a keyboard user out and back. `next-region` and
// `previous-region` (F6, Shift+F6) cycle the document, the menubar, the toolbar, the find bar, the
// banners, the panels beside the document and the status bar, skipping parts not shown or with
// nothing to focus; `focus-toolbar` (Alt+F10) goes to the toolbar, else the menubar; and
// `focus-document` (Escape) in any of them returns to the document. Each part remembers the control
// last focused in it, which focus returns to.

import type { EditorView } from 'prosemirror-view';
import { type RefObject, useEffect } from 'react';
import { getShortcuts, isShortcutPress, type ShortcutId } from '../../engine/index.js';
import { getComposedActiveElement } from '../../utils/composed-focus.js';
import { focusDocument } from '../../utils/document-focus.js';
import { isElement } from '../../utils/is-element.js';

const part = (root: Element, name: string) => root.querySelector(`.de-document-editor__${name}`);

// What a keyboard user reaches first in a part: a control in its tab order.
const TAB_STOP = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
]
  .map((selector) => `${selector}:not([tabindex^="-"])`)
  .join(', ');

// Whether an element is drawn: where the browser can tell, it checks.
const isShown = (element: Element) => !('checkVisibility' in element) || element.checkVisibility();

/**
 * The parts of an editor in the region keys' cycle, the document's first (its centre column, under
 * the banners): then the menubar, the toolbar, the find bar, the banners, the panels and panes
 * beside the document, and the status bar.
 */
function regionsOf(root: Element): Element[] {
  const workspace = part(root, 'workspace');
  const center = part(root, 'center');
  const sides = workspace ? [...workspace.children].filter((child) => child !== center) : [];
  const chrome = [
    part(root, 'menubar'),
    part(root, 'toolbar'),
    part(root, 'find'),
    part(root, 'banners'),
    ...sides,
    part(root, 'status-bar'),
  ];
  return [center, ...chrome].filter((region): region is Element => region !== null);
}

// The part of the cycle an element is in: the innermost, as the banners float in the centre.
function regionOf(regions: readonly Element[], element: Element | null) {
  if (!element) return null;
  const holding = regions.filter((region) => region.contains(element));
  return (
    holding.find(
      (region) => !holding.some((other) => other !== region && region.contains(other)),
    ) ?? null
  );
}

// The control to focus in a part: the one last focused there while it still is a tab stop shown,
// else its first tab stop shown.
function stopIn(region: Element, remembered: WeakMap<Element, Element>): HTMLElement | null {
  const stops = [...region.querySelectorAll<HTMLElement>(TAB_STOP)].filter(isShown);
  const last = remembered.get(region);
  // A panel's resize handle comes before its content in its tab order, but is not what it holds.
  const content = stops.find((stop) => stop.getAttribute('role') !== 'separator');
  return stops.find((stop) => stop === last) ?? content ?? stops[0] ?? null;
}

// The region keys, by the shortcut table's ids.
const REGION_KEYS: readonly ShortcutId[] = [
  'next-region',
  'previous-region',
  'focus-toolbar',
  'focus-document',
];

/** Moves focus between the document and the editor's chrome by the table's region keys. */
export function useChromeRegions(root: RefObject<HTMLElement | null>, view: EditorView | null) {
  useEffect(() => {
    const element = root.current;
    if (!element || !view) return undefined;
    const remembered = new WeakMap<Element, Element>();
    const onFocusIn = (event: FocusEvent) => {
      if (!isElement(event.target)) return;
      const regions = regionsOf(element);
      const region = regionOf(regions, event.target);
      if (region && region !== regions[0]) remembered.set(region, event.target);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || view.isDestroyed) return;
      const table = getShortcuts(view.state);
      const id = REGION_KEYS.find((each) => isShortcutPress(table, each, event));
      if (!id) return;
      const regions = regionsOf(element);
      const [document] = regions;
      if (!document) return;
      const at = regionOf(regions, getComposedActiveElement(element.ownerDocument));
      const inDocument = at === null || at === document;
      if (id === 'focus-document') {
        if (inDocument) return;
        event.preventDefault();
        focusDocument(view);
        return;
      }
      const target =
        id === 'focus-toolbar'
          ? [part(element, 'toolbar'), part(element, 'menubar')].find(
              (region) => region !== null && stopIn(region, remembered) !== null,
            )
          : nextRegion(
              // The parts with something to focus, the one focus is in, and the document.
              regions.filter(
                (region) => region === document || region === at || stopIn(region, remembered),
              ),
              at ?? document,
              id === 'next-region' ? 1 : -1,
            );
      if (!target) return;
      event.preventDefault();
      if (target === document) focusDocument(view);
      else stopIn(target, remembered)?.focus();
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('keydown', onKeyDown);
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('keydown', onKeyDown);
    };
  }, [root, view]);
}

// The next part round the cycle from one, in a direction.
function nextRegion(cycle: readonly Element[], from: Element, step: 1 | -1) {
  const at = Math.max(cycle.indexOf(from), 0);
  return cycle[(at + step + cycle.length) % cycle.length];
}
