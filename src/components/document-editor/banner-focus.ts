// Focus after a banner is dismissed: the dismissed banner takes its Dismiss button with it, which
// would drop focus on the page's body. Focus goes to the next banner's first control (the one
// before it when it was the last), else back to the document.

import type { EditorView } from 'prosemirror-view';
import { type RefObject, useLayoutEffect, useMemo, useRef } from 'react';
import { isFocusLost } from '../../utils/composed-focus.js';
import { focusDocument } from '../../utils/document-focus.js';
import type { DocumentBanner } from './banners.js';

const CONTROL = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]';

// A dismissed banner whose focus is to be placed once it is gone, with the banners around it.
interface Pending {
  readonly id: string;
  readonly after: readonly string[];
  readonly before: readonly string[];
}

/**
 * The banners with each dismissal remembering where focus goes, and the effect that puts it there
 * once the banner is gone: when the host stops passing it, or at once for the editor's own.
 */
export function useFocusAfterDismiss(
  root: RefObject<HTMLElement | null>,
  view: EditorView | null,
  banners: readonly DocumentBanner[],
): readonly DocumentBanner[] {
  const pending = useRef<Pending | null>(null);
  const shown = useMemo(
    () =>
      banners.map((banner, index) => {
        const { onClose } = banner;
        if (!onClose) return banner;
        return {
          ...banner,
          onClose: () => {
            const ids = banners.map(({ id }) => id);
            pending.current = {
              id: banner.id,
              after: ids.slice(index + 1),
              before: ids.slice(0, index).reverse(),
            };
            onClose();
          },
        };
      }),
    [banners],
  );
  useLayoutEffect(() => {
    const placing = pending.current;
    const element = root.current;
    if (!placing || !element || banners.some(({ id }) => id === placing.id)) return;
    pending.current = null;
    // Focus the reader moved elsewhere meanwhile stays there.
    if (!isFocusLost(element.ownerDocument)) return;
    const shownBanners = [...element.querySelectorAll('[data-banner]')];
    const next = [...placing.after, ...placing.before]
      .map((id) => shownBanners.find((banner) => banner.getAttribute('data-banner') === id))
      .map((banner) => banner?.querySelector<HTMLElement>(CONTROL))
      .find((control) => control !== null && control !== undefined);
    if (next) next.focus();
    else if (view) focusDocument(view);
  }, [root, view, banners]);
  return shown;
}
