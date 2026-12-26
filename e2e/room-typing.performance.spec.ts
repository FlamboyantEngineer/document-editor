import { appendFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { CollabRoomProbe } from '../labs/src/collab-room.lab.js';
import { type Budget, BUDGETS, keystrokeWork, percentile, SIZE } from './budgets.js';
import { expect, test, waitForLab } from './fixtures.js';
import { ROOM_MOVE_BUDGETS } from './room-move-budgets.js';

declare global {
  interface Window {
    collabRoom: CollabRoomProbe;
  }
}

// The 300-page typing budget in a room (DOCE-LABS-2.10): two writers on the scale lab's 300 pages,
// behind the room's write guard, one typing. Each key's own work (`keystrokeWork`) counts the
// binding sending the letter to the room and the other writer's editor taking it, both in this
// page, as well as the room server's guard checking it: two editors' work and the guard's, so the
// budget is its own (`latencyRoom300`), not the one editor's. The same budget holds once the room
// holds move records (DOCE-COLLAB-4.9): a section break, or a row moved in each of 32 tables.

test.describe.configure({ timeout: 300_000 });

const KEYS = 60;

async function openRoom(page: Page, query = '') {
  await page.goto(`collab-room.html?document=stress&size=${String(SIZE.pages300)}${query}`);
  // A plain function polled, as the stress labs are: an expectation's polls read the page's
  // accessibility tree, a second of its own time on 300 pages each.
  await page.waitForFunction(
    () => document.documentElement.getAttribute('data-lab-ready') === 'true',
    null,
    { timeout: 180_000, polling: 100 },
  );
  await waitForLab(page);
}

// Types at the end of the fourth paragraph of Ada's pages and holds the budget.
async function expectTypingWithin(page: Page, { name, budget }: { name: string; budget: Budget }) {
  await page.evaluate(() => window.collabRoom.settled());
  const block = page
    .getByRole('region', { name: 'Ada', exact: true })
    .locator('.de-document-editor__content .pm-page-content > p')
    .nth(3);
  await block.scrollIntoViewIfNeeded();
  await block.click();
  await page.keyboard.press('End');
  const before = await page.evaluate(() => window.collabRoom.canonicalText('Grace')?.length ?? 0);
  const works = await keystrokeWork(page, KEYS, async (lab) => {
    await lab.evaluate(() => window.collabRoom.settled());
  });
  const p95 = percentile(works, 0.95);
  const reading = `p95 ${p95.toFixed(1)} ms, median ${percentile(works, 0.5).toFixed(1)} ms`;
  test.info().annotations.push({ type: `keystroke work in a room${name}`, description: reading });
  const readings = process.env.TIMING_READINGS;
  if (readings) appendFileSync(readings, `DOCE-LABS-2.10 room typing${name}: ${reading}\n`);
  // Every letter reached the other writer through the guarded room, which refused none.
  await expect
    .poll(() => page.evaluate(() => window.collabRoom.canonicalText('Grace')?.length ?? 0), {
      timeout: 30_000,
    })
    .toBe(before + KEYS);
  expect(await page.evaluate(() => window.collabRoom.roomLog())).toEqual([]);
  expect(budget.meets(p95), `${reading}, target ${budget.target}`).toBe(true);
}

test('DOCE-LABS-2.10 DOCE-COLLAB-4.16 answers each keystroke on 300 pages in a guarded room within the typing budget', async ({
  page,
}) => {
  await openRoom(page);
  await expectTypingWithin(page, { name: '', budget: BUDGETS.latencyRoom300 });
});

test('DOCE-LABS-2.10 DOCE-COLLAB-4.9 holds the room typing budget after a section break', async ({
  page,
}) => {
  await openRoom(page);
  // A section from the writer's 40th body paragraph on, which the room keeps as a move record.
  expect(await page.evaluate(() => window.collabRoom.startSection('Ada', 40))).toBe(true);
  await expectTypingWithin(page, {
    name: ' after a section break',
    budget: ROOM_MOVE_BUDGETS.latencyRoomSection300,
  });
});

test('DOCE-LABS-2.10 DOCE-COLLAB-4.9 holds the room typing budget after 32 row moves', async ({
  page,
}) => {
  await openRoom(page, '&tables=32');
  for (let table = 0; table < 32; table += 1)
    expect(await page.evaluate((nth) => window.collabRoom.moveRow('Ada', nth), table)).toBe(true);
  await expectTypingWithin(page, {
    name: ' after 32 row moves',
    budget: ROOM_MOVE_BUDGETS.latencyRoomRows300,
  });
});
