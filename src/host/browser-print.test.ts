import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { expectPresent } from '../../test/narrowing.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createBrowserPrintExport } from './browser-print.js';
import type { ExportRequest } from './export-adapters.js';

const CONTENT: DocumentFile = { formatVersion: 1, sections: [] };

// An export request whose snapshot names the options it was asked with.
function request(): ExportRequest {
  return {
    content: CONTENT,
    snapshot: (options) =>
      Promise.resolve({
        ok: true,
        value: `<title>${options?.title ?? ''}</title>${String(options?.stylesheets)}`,
      }),
  };
}

// Calls `added` with each frame added to the page, its print given by `print`. jsdom's documents
// have no font set; a browser's is ready once the frame's fonts have loaded.
function watchFrames(
  added: (frame: HTMLIFrameElement) => void,
  print: (frame: HTMLIFrameElement) => void,
  fonts = { ready: Promise.resolve() },
) {
  const observer = new MutationObserver((records) => {
    for (const node of records.flatMap((record) => [...record.addedNodes])) {
      if (!(node instanceof HTMLIFrameElement) || !node.contentWindow) continue;
      added(node);
      node.contentWindow.print = () => print(node);
      node.contentWindow.focus = () => undefined;
      const frameDocument = expectPresent(node.contentDocument?.defaultView).Document;
      Object.defineProperty(frameDocument.prototype, 'fonts', { value: fonts, configurable: true });
    }
  });
  observer.observe(document.body, { childList: true });
  return () => observer.disconnect();
}

// Records the snapshot each frame printed and whether the frame was in the page then; each print
// blocks, as in Chromium, so it has ended once print returns.
function blockingPrints() {
  const printed: string[] = [];
  const stop = watchFrames(
    () => undefined,
    (frame) => {
      printed.push(`${String(frame.isConnected)} ${frame.srcdoc}`);
      frame.contentWindow?.dispatchEvent(new Event('afterprint'));
    },
  );
  return { printed, stop };
}

// Stops watching for frames, once watching has started.
interface FrameWatch {
  stop?: () => void;
}

// Prints through a dialog that neither blocks nor says it ended, under fake timers, and answers its
// frame.
async function printWithoutEnd() {
  const watching: FrameWatch = {};
  const framed = new Promise<HTMLIFrameElement>((resolve) => {
    watching.stop = watchFrames(resolve, vi.fn());
  });
  const run = createBrowserPrintExport().run(request());
  const frame = await framed;
  frame.dispatchEvent(new Event('load'));
  await run;
  watching.stop?.();
  return frame;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the browser print', () => {
  it('DOCE-HOST-1.28 prints the snapshot in a hidden frame and removes the frame after', async () => {
    const frames = blockingPrints();
    const entry = createBrowserPrintExport({
      snapshot: { title: 'Notes', stylesheets: ['pages.css'] },
    });
    expect([entry.id, entry.label]).toEqual(['print', 'Print']);
    expect(await entry.run(request())).toEqual({ ok: true, value: undefined });
    frames.stop();
    expect(frames.printed).toEqual(['true <title>Notes</title>pages.css']);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('DOCE-HOST-1.28 keeps the frame out of reach until a print that does not block ends', async () => {
    const added: HTMLIFrameElement[] = [];
    const print = vi.fn();
    const stop = watchFrames((frame) => added.push(frame), print);
    await createBrowserPrintExport().run(request());
    stop();
    expect(print).toHaveBeenCalledTimes(1);
    const [frame] = added;
    expect(frame?.getAttribute('aria-hidden')).toBe('true');
    expect(frame?.tabIndex).toBe(-1);
    expect(frame?.isConnected).toBe(true);
    frame?.contentWindow?.dispatchEvent(new Event('afterprint'));
    expect(frame?.isConnected).toBe(false);
  });

  it('DOCE-HOST-1.28 keeps the frame of a dialog left open past a minute, and stops waiting after the print ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const frame = await printWithoutEnd();
      vi.advanceTimersByTime(5 * 60_000);
      expect(frame.isConnected).toBe(true);
      frame.contentWindow?.dispatchEvent(new Event('afterprint'));
      expect(frame.isConnected).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('DOCE-HOST-1.28 removes the frame of a print that never ends after ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const frame = await printWithoutEnd();
      vi.advanceTimersByTime(10 * 60_000 - 1);
      expect(frame.isConnected).toBe(true);
      vi.advanceTimersByTime(1);
      expect(frame.isConnected).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('DOCE-HOST-1.28 prints nothing once the editor unmounts', async () => {
    const frames = blockingPrints();
    const controller = new AbortController();
    controller.abort();
    const result = await createBrowserPrintExport().run(request(), { signal: controller.signal });
    frames.stop();
    expect(result.ok).toBe(false);
    expect(frames.printed).toEqual([]);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('DOCE-HOST-1.28 releases the print while the snapshot is still pending', async () => {
    const controller = new AbortController();
    const pending = deferred<Awaited<ReturnType<ExportRequest['snapshot']>>>();
    const run = createBrowserPrintExport().run(
      { content: CONTENT, snapshot: () => pending.promise },
      { signal: controller.signal },
    );
    controller.abort();
    await expect(run).resolves.toMatchObject({ ok: false, error: { kind: 'unavailable' } });
    pending.resolve({ ok: true, value: 'Late snapshot' });
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('DOCE-HOST-1.28 removes the frame without waiting for its fonts on abort', async () => {
    const controller = new AbortController();
    const print = vi.fn();
    const waiting = deferred<void>();
    const fonts = deferred<void>();
    const stop = watchFrames(() => undefined, print, {
      get ready() {
        waiting.resolve();
        return fonts.promise;
      },
    });
    try {
      const run = createBrowserPrintExport().run(request(), { signal: controller.signal });
      await waiting.promise;
      expect(document.querySelector('iframe')).toBeInTheDocument();
      controller.abort();
      await expect(run).resolves.toMatchObject({ ok: false, error: { kind: 'unavailable' } });
      expect(document.querySelector('iframe')).toBeNull();
      fonts.resolve();
      expect(print).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it('DOCE-HOST-1.28 removes the frame if the browser refuses to print', async () => {
    const stop = watchFrames(
      () => undefined,
      () => {
        throw new Error('Printing unavailable');
      },
    );
    try {
      await expect(createBrowserPrintExport().run(request())).resolves.toMatchObject({
        ok: false,
        error: { kind: 'unavailable', message: 'Printing unavailable' },
      });
      expect(document.querySelector('iframe')).toBeNull();
    } finally {
      stop();
    }
  });
});
