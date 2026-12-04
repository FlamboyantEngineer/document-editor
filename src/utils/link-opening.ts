// Opening the addresses a document's links lead to: never in place of the host's page, always
// through one function, which hands the address to the host's links adapter or, without one, opens
// it in a new tab with no opener and no referrer. Only web, mail and telephone addresses open.

import type { LinkAdapter } from '../host/index.js';
import { isElement } from './is-element.js';

// The schemes a link opens: those the link dialog takes (DOCE-EDITOR-4.5).
const OPENED = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/**
 * The address a link opens, trimmed; null for one the editor does not open: a fragment, a relative
 * address, or another scheme.
 */
export function openableAddress(href: string | null | undefined): string | null {
  const address = href?.trim() ?? '';
  if (!address) return null;
  try {
    return OPENED.has(new URL(address).protocol) ? address : null;
  } catch {
    return null;
  }
}

/** Where a link is opened from: an element of the page it is in, and the host's links adapter. */
interface LinkOpener {
  readonly owner: Element;
  readonly links?: LinkAdapter | null | undefined;
}

/**
 * Opens a link's address through the host's links adapter, or in a new tab without one; false, with
 * nothing opened, for an address the editor does not open (`openableAddress`).
 */
export function openLink(
  { owner, links }: LinkOpener,
  href: string | null | undefined,
  event: MouseEvent | null,
): boolean {
  const address = openableAddress(href);
  if (address === null) return false;
  if (links) links.open(address, event);
  else owner.ownerDocument.defaultView?.open(address, '_blank', 'noopener,noreferrer');
  return true;
}

/** How a click on a link is followed. */
export interface LinkClick {
  /** The element the click is handled on; a link outside it is not followed. */
  readonly owner: Element;
  /** Whether a click opens the link; while it does not, the click opens nothing. */
  readonly opens: (link: Element, event: MouseEvent) => boolean;
  readonly links?: LinkAdapter | undefined;
  /** Whether the link is one this handler follows. */
  readonly owns: (link: Element) => boolean;
}

/**
 * Keeps the browser from following a link a click (or a middle click's `auxclick`) landed on in
 * place of the host's page; where the link `opens`, a primary or middle click opens a web, mail or
 * telephone address through `openLink`.
 */
export function followLinkClick(event: MouseEvent, { owner, opens, links, owns }: LinkClick) {
  const link = isElement(event.target) ? event.target.closest('a[href]') : null;
  if (!link || !owner.contains(link) || !owns(link)) return;
  event.preventDefault();
  if (event.button <= 1 && opens(link, event))
    openLink({ owner, links }, link.getAttribute('href'), event);
}
