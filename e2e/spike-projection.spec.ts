// The paged projection spike's browser checks (PG-40, P0-9): input and selection routed between a
// read-only paged projection and the canonical whole document. Check 6, exact position mapping on
// generated edits, is the property test in src/pagination/projection-map.test.ts. Check 5, typing
// latency at 300 pages, is spike-projection.performance.spec.ts, which runs with nothing beside it.

import type { Page } from '@playwright/test';
import { sampleId } from '../labs/src/sample-ids.js';
import { expect, test } from './fixtures.js';

interface CanonicalSelection {
  from: number;
  to: number;
  text: string;
  cells: number;
  before: string;
  after: string;
}

interface SpikeStats {
  layouts: number;
  layoutMs: number[];
  resyncs: number;
  outOfSync: number;
  refused: number;
}

const canonical = (page: Page) =>
  page.evaluate(() => {
    const probe = window.projectionSpike;
    if (!probe) throw new Error('no probe');
    return probe.canonicalSelection();
  }) as Promise<CanonicalSelection>;

const stats = (page: Page) =>
  page.evaluate(() => window.projectionSpike?.stats()) as Promise<SpikeStats>;

const layouts = async (page: Page) => (await stats(page)).layouts;

const SPLIT = `.lab-pages p[data-id="${sampleId('p2-0')}"]`;
const TABLE = sampleId('t-0');

// Puts the DOM caret in a fragment of the split paragraph: at the start of its second part, or the
// end of its first, as a click there would.
async function caretAtBreak(page: Page, side: 'start' | 'end') {
  await page.evaluate(
    ({ selector, side: at }) => {
      const part = document.querySelector(
        `${selector}[data-split-part-index="${at === 'start' ? '1' : '0'}"]`,
      );
      const walker = document.createTreeWalker(part ?? document.body, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      if (at === 'end') {
        for (let next = node; next; next = walker.nextNode()) node = next;
      }
      if (!node) throw new Error('no text');
      (part?.closest('[contenteditable]') as HTMLElement | null)?.focus();
      document.getSelection()?.collapse(node, at === 'start' ? 0 : (node.textContent?.length ?? 0));
    },
    { selector: SPLIT, side },
  );
}

// The canonical text at the break: what the first part ends and the second starts with.
async function breakText(page: Page) {
  return page.evaluate((selector) => {
    const parts = [...document.querySelectorAll(selector)];
    return {
      end: parts[0]?.textContent?.slice(-8) ?? '',
      start: parts[1]?.textContent?.slice(0, 8) ?? '',
    };
  }, SPLIT);
}

// Lays the pages out now and checks they join into the canonical document, and that no edit was
// refused or had to lay the pages out at once.
async function expectInSync(page: Page) {
  await page.evaluate(() => window.projectionSpike?.editor?.layout());
  const { outOfSync, resyncs, refused } = await stats(page);
  expect({ outOfSync, resyncs, refused }).toEqual({ outOfSync: 0, resyncs: 0, refused: 0 });
}

// Each key at the split paragraph's break, as the page saw it: the browser's selection, the
// canonical one and the pages' own as the key went down, whether a handler took it, and the same
// after it. Check 1 loses a Shift+ArrowLeft at the break now and then on CI only, never locally
// (follow-up in the merge queue's known flakes); a failed test prints this log, which shows which
// press was lost and why. CI keeps no traces.
function recordBreakKeys() {
  const log: string[] = [];
  (window as unknown as { breakKeys: string[] }).breakKeys = log;
  const where = () => {
    const selection = document.getSelection();
    const side = (node: Node | null | undefined, offset: number | undefined) => {
      const part = node?.parentElement?.closest('[data-split-part-index]');
      const index = part instanceof HTMLElement ? part.dataset.splitPartIndex : '-';
      const text = node?.textContent ?? '';
      const at = offset ?? 0;
      return `${String(index)}:${String(at)}${JSON.stringify(text.slice(Math.max(0, at - 3), at + 3))}`;
    };
    const focus = side(selection?.focusNode, selection?.focusOffset);
    return `${side(selection?.anchorNode, selection?.anchorOffset)}..${focus}`;
  };
  const canonical = () => {
    try {
      const { from, to, text } = window.projectionSpike?.canonicalSelection() ?? {};
      const { anchor, head } = window.projectionSpike?.editor?.projection.selection ?? {};
      return `${String(from)}-${String(to)}${JSON.stringify(text ?? '')} pages ${String(anchor)}>${String(head)}`;
    } catch {
      return 'none';
    }
  };
  // The layouts so far: one between two keys may have moved the break.
  const write = (line: string) => {
    const layouts = document.documentElement.dataset.labLayouts ?? '0';
    log.push(`${performance.now().toFixed(1)} layouts ${layouts} ${line}`);
  };
  const named = (event: KeyboardEvent) => `${event.shiftKey ? 'Shift+' : ''}${event.key}`;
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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(recordBreakKeys);
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const log = await page
    .evaluate(() => (window as unknown as { breakKeys?: string[] }).breakKeys ?? [])
    .catch(() => []);
  const body = log.join('\n');
  console.log(`Keys at the break (${testInfo.title}):\n${body}`);
  await testInfo.attach('break-keys.log', { body, contentType: 'text/plain' });
});

test.describe('paged projection spike', () => {
  test('check 1: caret, arrows, selection, Backspace and Enter across a split paragraph', async ({
    lab,
    page,
  }) => {
    await lab.open('spike-projection');
    const { end, start } = await breakText(page);
    expect(end.endsWith(' ')).toBe(true);
    await caretAtBreak(page, 'start');
    await expect.poll(async () => (await canonical(page)).after.slice(0, 8)).toBe(start);
    const at = await canonical(page);
    expect(at.after.startsWith(start)).toBe(true);
    expect(at.before.endsWith(end)).toBe(true);

    // Both sides of the break are one canonical position, so each arrow moves the caret one
    // character there: none is lost on the break.
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await canonical(page)).from).toBe(at.from - 1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await canonical(page)).from).toBe(at.from + 1);
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect
      .poll(async () => (await canonical(page)).text)
      .toBe(`${end.slice(-2)}${start.slice(0, 1)}`);

    // Backspace at the start of the second part deletes the character before the break.
    await caretAtBreak(page, 'start');
    await expect.poll(async () => (await canonical(page)).from).toBe(at.from);
    await page.keyboard.press('Backspace');
    await expect.poll(async () => (await canonical(page)).from).toBe(at.from - 1);
    expect((await canonical(page)).before.endsWith(end.trimEnd())).toBe(true);
    expect((await canonical(page)).after.startsWith(start)).toBe(true);

    // Enter splits the canonical paragraph there; the pages follow.
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await canonical(page)).before).toBe('');
    expect((await canonical(page)).after.startsWith(start)).toBe(true);
    await page.keyboard.type('New ', { delay: 10 });
    await expect.poll(async () => (await canonical(page)).before).toBe('New ');
    await expect(page.locator('.lab-pages').getByText(`New ${start}`)).toBeVisible();
    await expectInSync(page);
  });

  test('check 2: cell selection and column resize across a split table', async ({ lab, page }) => {
    // Tall enough that both parts of the table, on facing pages, are in view.
    await page.setViewportSize({ width: 1280, height: 1400 });
    await lab.open('spike-projection');
    const parts = page.locator(`.lab-pages table[data-id="${TABLE}"]`);
    await parts.nth(0).locator('td').first().scrollIntoViewIfNeeded();
    expect(await parts.count()).toBeGreaterThanOrEqual(2);
    const first = parts.nth(0).locator('td').first();
    const second = parts.nth(1).locator('td').nth(2);
    const from = await first.boundingBox();
    const to = await second.boundingBox();
    if (!from || !to) throw new Error('no cells');
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + from.height / 2 + 30, { steps: 4 });
    await page.mouse.move(to.x + 10, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    const selection = await canonical(page);
    const firstRows = await parts.nth(0).locator('tr').count();
    // From the first part's first body row to the second part's second body row, one column.
    expect(selection.cells).toBe(firstRows - 1 + 2);
    await expect(parts.nth(0).locator('.selectedCell')).toHaveCount(firstRows - 1);
    await expect(parts.nth(1).locator('.selectedCell')).toHaveCount(2);

    // Dragging the column's border on the second part resizes the column on every part.
    const cell = await parts.nth(1).locator('td').nth(2).boundingBox();
    if (!cell) throw new Error('no cell');
    const edge = cell.x + cell.width - 1;
    await page.mouse.move(edge - 10, cell.y + cell.height / 2);
    await page.mouse.move(edge, cell.y + cell.height / 2, { steps: 4 });
    await expect(parts.nth(1).locator('.column-resize-handle').first()).toBeAttached();
    await page.mouse.down();
    await page.mouse.move(edge - 80, cell.y + cell.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate((id) => window.projectionSpike?.columnWidths(id), TABLE))
      .toEqual(expect.arrayContaining([expect.any(Array)]));
    const widths =
      (await page.evaluate((id) => window.projectionSpike?.columnWidths(id), TABLE)) ?? [];
    const firstColumn = widths.filter((_, index) => index % 2 === 0);
    expect(new Set(firstColumn.map((width) => JSON.stringify(width))).size).toBe(1);
    expect(firstColumn[0]?.[0]).toBeGreaterThan(0);
    for (const index of [0, 1]) {
      await expect(parts.nth(index).locator('td[data-colwidth]').first()).toBeAttached();
    }
    await expectInSync(page);
  });

  test('check 3: IME composition and spellcheck at a page break', async ({ lab, page }) => {
    await lab.open('spike-projection');
    // A spellcheck replacement changes the DOM text directly, as the browser does: the first word
    // of the paragraph's later part, wherever the layout breaks it.
    const replaced = await page.evaluate((selector) => {
      const part = document.querySelector(`${selector}[data-split-part-index="1"]`);
      const walker = document.createTreeWalker(part ?? document.body, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode() as Text | null;
      const word = node?.data.match(/^\S+/)?.[0] ?? '';
      node?.replaceData(0, word.length, 'Recovered');
      return node?.data.slice(0, 'Recovered'.length + 12) ?? '';
    }, SPLIT);
    expect(replaced).toMatch(/^Recovered /);
    await expect
      .poll(() =>
        page.evaluate((text) => {
          const editor = window.projectionSpike?.editor;
          return editor?.canonical.doc.textContent.split(text).length;
        }, replaced),
      )
      .toBe(2);
    await expectInSync(page);
    const { start } = await breakText(page);
    const cdp = await page.context().newCDPSession(page);
    const compose = async (steps: string[], committed: string) => {
      for (const step of steps) {
        await cdp.send('Input.imeSetComposition', {
          text: step,
          selectionStart: step.length,
          selectionEnd: step.length,
        });
      }
      await cdp.send('Input.insertText', { text: committed });
    };

    // At the start of the second part.
    await caretAtBreak(page, 'start');
    await compose(['k', 'か'], 'か');
    await expect.poll(async () => (await canonical(page)).after).toMatch(new RegExp(`^${start}`));
    await expect.poll(async () => (await canonical(page)).before).toMatch(/か$/);
    await expect(page.locator('.lab-pages').getByText('か')).toHaveCount(1);

    // At the end of the first part, while the pages are due to be laid out again. The browser
    // reports the moved caret a moment later; composing before the editor took it would compose
    // at the caret before, after か, so the canonical caret is awaited first.
    const { end } = await breakText(page);
    await caretAtBreak(page, 'end');
    await expect
      .poll(async () => (await canonical(page)).before)
      .toMatch(new RegExp(`${end.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`));
    await compose(['n', 'に'], 'に');
    await expect.poll(async () => (await canonical(page)).before).toMatch(/ に$/);
    await expect(page.locator('.lab-pages').getByText('に')).toHaveCount(1);

    await expectInSync(page);
    const text = await page.evaluate(
      () => window.projectionSpike?.editor?.canonical.doc.textContent,
    );
    expect(text?.split('か').length).toBe(2);
    expect(text?.split('に').length).toBe(2);
  });

  test('check 4: undo across a repagination', async ({ lab, page }) => {
    await lab.open('spike-projection');
    const pages = await page.evaluate(() => window.projectionSpike?.pages());
    await caretAtBreak(page, 'start');
    const added = ' More notes were taken here, and kept with the others.'.repeat(8);
    const before = await layouts(page);
    await page.keyboard.type(added, { delay: 0 });
    await expect.poll(() => layouts(page)).toBeGreaterThan(before);
    await expect(page.locator('.lab-pages').getByText(added.trim().slice(0, 40))).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('.lab-pages').getByText(added.trim().slice(0, 40))).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.projectionSpike?.pages())).toBe(pages);
    await page.keyboard.press('ControlOrMeta+y');
    await expect(page.locator('.lab-pages').getByText(added.trim().slice(0, 40))).toBeVisible();
    await expectInSync(page);
  });
});
