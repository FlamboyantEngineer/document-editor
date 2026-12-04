// A press held as a person holds one, for the comments margin's cards (DOCE-COMMENTS-2.40): an
// automated click presses and releases within one frame, which hides anything that moves the
// control between the two.

import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.js';

const nextFrame = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve);
      }),
  );

/**
 * Presses a control once it stands still in view, holds it two frames, checking that it stays
 * under the pointer meanwhile, then releases it.
 */
export async function holdPress(page: Page, control: Locator): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  // Once the cards have stopped moving to their places (the sheet eases them there).
  let box = await control.boundingBox();
  await expect(async () => {
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 100);
        }),
    );
    const now = await control.boundingBox();
    const settled = now?.y === box?.y;
    box = now;
    expect(settled).toBe(true);
  }).toPass();
  if (!box) throw new Error('The control should be laid out.');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await nextFrame(page);
  await nextFrame(page);
  expect((await control.boundingBox())?.y).toBeCloseTo(box.y, 0);
  await page.mouse.up();
}
