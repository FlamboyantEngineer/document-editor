import { appendFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { BUDGETS, caretAtEnd, keystrokeWork, openScale, percentile, SIZE } from './budgets.js';
import { expect, test } from './fixtures.js';

// The 300-page typing budget with the chrome around the pages (specs/LABS.md DOCE-LABS-2.9): p95 of
// each key's own work, as the budget's own lab measures it (DOCE-LABS-2.3). With a host's chrome
// (menubar, find bar, two side panels) it is enforced: on 30 November 2026 it read p95 20.1 and
// 22.8 ms on the development machine, where the median key read 46 ms before the chrome render review. Beside
// 500 comment threads it is recorded, not held: at e4670dc it read p95 32.5 to 41.5 ms there. With
// the find bar open on “the” (45,826 matches) it is enforced too: on 1 December 2026 the median key
// read 531 to 545 ms there before the search followed typing by its marks near the view.

test.describe.configure({ timeout: 300_000 });

async function typing(page: Page, name: string) {
  await caretAtEnd(page, 3);
  const works = await keystrokeWork(page, 60);
  const p95 = percentile(works, 0.95);
  const reading = `p95 ${p95.toFixed(1)} ms, median ${percentile(works, 0.5).toFixed(1)} ms`;
  test.info().annotations.push({ type: `keystroke work, ${name}`, description: reading });
  // On CI, into the file each labs job prints as its last step, where the log's tail shows them.
  const readings = process.env.TIMING_READINGS;
  if (readings) appendFileSync(readings, `DOCE-LABS-2.9 ${name}: ${reading}\n`);
  return { p95, reading };
}

test('DOCE-LABS-2.9 answers each keystroke on 300 pages with a host’s chrome within the typing budget', async ({
  lab,
  page,
}) => {
  await openScale(lab, page, SIZE.pages300, { chrome: 'host' });
  const { p95, reading } = await typing(page, 'a host’s chrome');
  expect(BUDGETS.latency300.meets(p95), `${reading}, target ${BUDGETS.latency300.target}`).toBe(
    true,
  );
});

test('DOCE-LABS-2.9 answers each keystroke on 300 pages with the find bar open on a common word within the typing budget', async ({
  lab,
  page,
}) => {
  await openScale(lab, page, SIZE.pages300, { chrome: 'host' });
  await caretAtEnd(page, 3);
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('searchbox', { name: 'Find in document' });
  await find.pressSequentially('the', { delay: 80 });
  // Tens of thousands of matches: the count shows the search is done.
  await expect(page.locator('.de-document-editor__find')).toContainText(/of \d{2},?\d{3}/);
  const { p95, reading } = await typing(page, 'the find bar open on “the”');
  expect(BUDGETS.latency300.meets(p95), `${reading}, target ${BUDGETS.latency300.target}`).toBe(
    true,
  );
});

test('DOCE-LABS-2.9 records each keystroke’s work on 300 pages beside 500 comment threads', async ({
  lab,
  page,
}) => {
  await openScale(lab, page, SIZE.review300);
  const { p95 } = await typing(page, '500 comment threads');
  expect(p95).toBeGreaterThan(0);
});

// A held key as the system repeats it, on a machine four times slower: a key every 33 ms for 5 s,
// each sent without waiting for the page to take the one before. On 1 December 2026, before the
// pages took the keys that waited without drawing each, the page took 5.9 to 6.2 s to take them all
// on the development machine, with tasks of up to 1.8 s; after, 5.05 to 5.07 s and 0.3 to 0.5 s.
test('DOCE-EDITOR-1.11 takes every key of a key held on a slow machine on 300 pages', async ({
  lab,
  page,
}) => {
  await openScale(lab, page, SIZE.pages300, { chrome: 'host' });
  await caretAtEnd(page, 3);
  const cdp = await page.context().newCDPSession(page);
  const keys = 150;
  await page.evaluate(() => {
    const seen = { typed: 0, first: 0, last: 0, longest: 0 };
    Object.assign(window, { heldKey: seen });
    document.addEventListener(
      'beforeinput',
      (event) => {
        if (event.data !== 'x') return;
        seen.typed += 1;
        seen.last = performance.now();
        seen.first ||= seen.last;
      },
      true,
    );
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.longest = Math.max(seen.longest, entry.duration);
    }).observe({ type: 'longtask' });
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const sent: Promise<unknown>[] = [];
  for (let index = 0; index < keys; index += 1) {
    const repeat = { autoRepeat: index > 0 };
    sent.push(
      cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'x',
        code: 'KeyX',
        text: 'x',
        windowsVirtualKeyCode: 88,
        ...repeat,
      }),
    );
    await page.waitForTimeout(33);
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX' });
  await Promise.all(sent);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const seen = await page.evaluate(
    () =>
      (
        window as unknown as {
          heldKey: { typed: number; first: number; last: number; longest: number };
        }
      ).heldKey,
  );
  const reading = `took ${String(Math.round(seen.last - seen.first))} ms for ${String(keys)} keys held 5 s, longest task ${String(Math.round(seen.longest))} ms`;
  test.info().annotations.push({ type: 'held key, 4x slower', description: reading });
  const readings = process.env.TIMING_READINGS;
  if (readings) appendFileSync(readings, `DOCE-EDITOR-1.11 held key: ${reading}\n`);
  expect(seen.typed).toBe(keys);
  // Every key reached the document, and the pages draw them all.
  await expect(
    page.locator('.de-document-editor__content .pm-page-content > p').nth(3),
  ).toContainText('x'.repeat(keys));
});
