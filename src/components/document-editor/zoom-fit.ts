// The zoom that fits the pages' width to the document's scroller (`zoomFit: 'width'`), tracking its
// size: the editor works out the percentage from the widest page and the content's own side room,
// and zooms by it as by a level the host gave. Any level the reader picks after ends the fit.

import { type RefObject, useLayoutEffect, useMemo, useState } from 'react';
import { scrollerOf } from '../../utils/scroll-frame.js';
import type { EditorViewProps } from './view-props.js';

// The smallest zoom a fit asks for, in percent, so a scroller squeezed to nothing leaves the pages
// readable once it grows.
const SMALLEST_FIT = 10;

// The zoom, in percent, that fits the widest page and the content's side room to the scroller;
// null before the pages show. Sizes are read unscaled: an element's offset sizes ignore the zoom
// applied to the content.
function fittedZoom(content: HTMLElement, scroller: Element): number | null {
  const pages = content.querySelectorAll<HTMLElement>('.pm-page');
  let widest = 0;
  for (const page of pages) widest = Math.max(widest, page.offsetWidth);
  if (widest === 0 || scroller.clientWidth === 0) return null;
  const style = content.ownerDocument.defaultView?.getComputedStyle(content);
  const room = style
    ? Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
    : 0;
  const fit = Math.floor((100 * scroller.clientWidth) / (widest + (room || 0)));
  return Math.max(SMALLEST_FIT, fit);
}

/**
 * The host's props with the zoom fitted while `zoomFit` asks for it, the percentage following the
 * scroller's size and the pages' widths; a level chosen meanwhile ends the fit
 * (`onZoomFitChange(undefined)`) before the host is given it.
 */
export function useZoomFit<Props extends EditorViewProps>(
  root: RefObject<HTMLElement | null>,
  props: Props,
): Props {
  const { zoomFit, onZoomFitChange, onZoomChange } = props;
  const [fitted, setFitted] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (!zoomFit || !element) return undefined;
    let observer: ResizeObserver | null = null;
    // Follows the content and its scroller once the pages show, the editor drawing them later.
    const follow = () => {
      const content = element.querySelector<HTMLElement>('.de-document-editor__content');
      const scroller = content && scrollerOf(content);
      if (!content || !scroller) return false;
      // A scroller with no room for a moment, as while panels open, keeps the fit it had.
      const measure = () => {
        const fit = fittedZoom(content, scroller);
        if (fit !== null) setFitted(fit);
      };
      measure();
      observer = new ResizeObserver(measure);
      observer.observe(scroller);
      observer.observe(content);
      return true;
    };
    const waiting = follow() ? null : new MutationObserver(() => follow() && waiting?.disconnect());
    waiting?.observe(element, { childList: true, subtree: true });
    return () => {
      waiting?.disconnect();
      observer?.disconnect();
    };
  }, [root, zoomFit]);
  const choose = useMemo(
    () =>
      onZoomChange &&
      ((zoom: number) => {
        if (zoomFit) onZoomFitChange?.(undefined);
        onZoomChange(zoom);
      }),
    [zoomFit, onZoomFitChange, onZoomChange],
  );
  return useMemo(() => {
    const zoom = zoomFit && fitted !== null ? fitted : props.zoom;
    if (zoom === props.zoom && choose === onZoomChange) return props;
    return { ...props, zoom, onZoomChange: choose };
  }, [props, zoomFit, fitted, choose, onZoomChange]);
}
