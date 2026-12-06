// A print through the browser's own print dialog, as the host's `print` export: the document's
// print snapshot, once its pages are ready, goes into a hidden frame of the host's page, which
// prints it once its stylesheets, images and fonts have loaded, so the dialog shows the pages
// alone, without the editor's chrome or the host's page around it.

import type { HostResult } from './adapters.js';
import type { DocumentExport, ExportSnapshotOptions } from './export-adapters.js';

/** How the browser print prints. */
export interface BrowserPrintOptions {
  /** What the snapshot holds beside the pages: the stylesheets that style them, above all. */
  readonly snapshot?: ExportSnapshotOptions | undefined;
  /** The document the frame is added to; the page's own by default. */
  readonly document?: Document | undefined;
  /** The export's id; `print` by default. */
  readonly id?: string | undefined;
  /** How a menu names it; `Print` by default. */
  readonly label?: string | undefined;
}

const DONE: HostResult<void> = { ok: true, value: undefined };
const ABORTED: HostResult<void> = { ok: false, error: { kind: 'unavailable' } };

// Resolves once the frame's document has loaded with its stylesheets and images, and its fonts.
async function whenLoaded(frame: HTMLIFrameElement) {
  await new Promise<void>((resolve) => {
    frame.addEventListener('load', () => resolve(), { once: true });
  });
  await frame.contentDocument?.fonts.ready;
}

// How long a frame stays whose print never says it ended, a last resort: a reader may keep a
// dialog that does not block open for minutes.
const FRAME_KEPT_MS = 10 * 60_000;

// Prints the frame's document, removing the frame once its window says the print ended, at once
// where the dialog blocks, as in Chromium, or, should it never say so, after ten minutes.
function printOnce(frame: HTMLIFrameElement, shown: Window) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  const end = () => {
    ended = true;
    clearTimeout(timer);
    frame.remove();
  };
  shown.addEventListener('afterprint', end, { once: true });
  shown.focus();
  shown.print();
  if (!ended) timer = setTimeout(end, FRAME_KEPT_MS);
}

/**
 * The host's print through the browser's print dialog (`ExportsAdapter.print`): the document's
 * print snapshot in a hidden frame, printed once it has loaded, the frame removed after; nothing
 * prints when the editor unmounts first.
 */
export function createBrowserPrintExport(options: BrowserPrintOptions = {}): DocumentExport {
  return {
    id: options.id ?? 'print',
    label: options.label ?? 'Print',
    run: async ({ snapshot }, { signal } = {}) => {
      const html = await snapshot(options.snapshot);
      if (!html.ok) return html;
      if (signal?.aborted) return ABORTED;
      const owner = options.document ?? document;
      const frame = owner.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      // Out of sight and out of the page's layout, yet laid out, which a frame that is not shown is
      // not: browsers print such a frame unreliably.
      Object.assign(frame.style, {
        position: 'fixed',
        top: '0',
        left: '-10000px',
        width: '0',
        height: '0',
      });
      frame.srcdoc = html.value;
      const loaded = whenLoaded(frame);
      owner.body.append(frame);
      await loaded;
      const shown = frame.contentWindow;
      if (signal?.aborted || !shown) {
        frame.remove();
        return ABORTED;
      }
      printOnce(frame, shown);
      return DONE;
    },
  };
}
