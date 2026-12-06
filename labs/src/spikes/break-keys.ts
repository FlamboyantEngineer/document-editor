// Each key at the split paragraph's break, as the page saw it: the browser's selection, the
// canonical one and the pages' own as the key went down, whether a handler took it, and the same
// after it. The spike's browser checks (`e2e/spike-projection.spec.ts`) put a log on
// `window.breakKeys` before the lab loads; a failed check prints it, which shows which press was
// lost and why. CI keeps no traces.

declare global {
  interface Window {
    breakKeys?: string[];
  }
}

// Where a selection's end is: its part's index, its offset and the text around it.
function side(node: Node | null | undefined, offset: number | undefined) {
  const part = node?.parentElement?.closest('[data-split-part-index]');
  const index = part instanceof HTMLElement ? part.dataset.splitPartIndex : '-';
  const text = node?.textContent ?? '';
  const at = offset ?? 0;
  return `${String(index)}:${String(at)}${JSON.stringify(text.slice(Math.max(0, at - 3), at + 3))}`;
}

// The browser's selection.
function where() {
  const selection = document.getSelection();
  const focus = side(selection?.focusNode, selection?.focusOffset);
  return `${side(selection?.anchorNode, selection?.anchorOffset)}..${focus}`;
}

// The canonical selection and the pages' own.
function canonical() {
  try {
    const { from, to, text } = window.projectionSpike?.canonicalSelection() ?? {};
    const { anchor, head } = window.projectionSpike?.editor?.projection.selection ?? {};
    return `${String(from)}-${String(to)}${JSON.stringify(text ?? '')} pages ${String(anchor)}>${String(head)}`;
  } catch {
    return 'none';
  }
}

const named = (event: KeyboardEvent) => `${event.shiftKey ? 'Shift+' : ''}${event.key}`;

/** Records each key at the break, and each selection change, in the page's log, if it holds one. */
export function recordBreakKeys(): void {
  const log = window.breakKeys;
  if (!log) return;
  // The layouts so far: one between two keys may have moved the break.
  const write = (line: string) => {
    const layouts = document.documentElement.dataset.labLayouts ?? '0';
    log.push(`${performance.now().toFixed(1)} layouts ${layouts} ${line}`);
  };
  document.addEventListener(
    'keydown',
    (event) => write(`down ${named(event)} dom ${where()} canonical ${canonical()}`),
    true,
  );
  window.addEventListener('keydown', (event) => {
    write(`handled ${named(event)} ${String(event.defaultPrevented)}`);
  });
  document.addEventListener('keyup', (event) => {
    write(`up ${named(event)} dom ${where()} canonical ${canonical()}`);
  });
  document.addEventListener('selectionchange', () => {
    write(`selectionchange dom ${where()} canonical ${canonical()}`);
  });
}
