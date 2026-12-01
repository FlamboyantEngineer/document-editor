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
