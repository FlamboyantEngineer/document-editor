// The context menu's entries for the link at the selection that read it: opening its address, as a
// click on it in a read document does, and copying the address. They change nothing, so a read
// document and a locked position offer them too.

import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import type { EditorView } from 'prosemirror-view';
import { linkAt } from '../../engine/index.js';
import type { LinkAdapter } from '../../host/index.js';
import { openableAddress, openLink } from '../../utils/link-opening.js';
import type { ObjectLabels } from './object-labels.js';

/** What the link's entries need. */
interface LinkEntriesOptions {
  readonly labels: Pick<ObjectLabels, 'openLink' | 'copyLinkAddress'>;
  /** The host's links adapter, which Open link hands the address to. */
  readonly links?: LinkAdapter | null | undefined;
}

/**
 * Open link and Copy link address for the link at the selection; none outside a link. Open link is
 * disabled for an address the editor does not open (`openableAddress`).
 */
export function linkReadingEntries(view: EditorView, options: LinkEntriesOptions): MenuEntry[] {
  const href = linkAt(view.state);
  if (!href) return [];
  const { labels, links } = options;
  const clipboard = view.dom.ownerDocument.defaultView?.navigator.clipboard ?? null;
  return [
    {
      id: 'open-link',
      label: labels.openLink,
      isDisabled: openableAddress(href) === null,
      onAction: () => openLink({ owner: view.dom, links }, href, null),
    },
    {
      id: 'copy-link-address',
      label: labels.copyLinkAddress,
      isDisabled: !clipboard,
      // A clipboard the browser refuses copies nothing.
      onAction: () => void clipboard?.writeText(href).catch(() => undefined),
    },
  ];
}
