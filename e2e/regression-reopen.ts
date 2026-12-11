import { expect, type Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { DocumentFile } from '../src/model/index.js';

declare global {
  interface Window {
    regressionLab: RegressionProbe;
  }
}

/**
 * Opens a stored document afresh in the regression lab, in a new editor, and waits until that
 * editor shows its pages.
 */
export async function reopen(page: Page, stored: DocumentFile): Promise<void> {
  await page.evaluate((file) => {
    document.querySelector('.ProseMirror')?.setAttribute('data-replaced', '');
    window.regressionLab.load(file);
  }, stored);
  await page.waitForFunction(
    () =>
      document.querySelector('.ProseMirror') !== null &&
      document.querySelector('.ProseMirror[data-replaced]') === null &&
      window.regressionLab.layout() !== null,
  );
}

/** Selects between two positions of the regression lab's pages once its editor takes them. */
export async function selectWhenShown(page: Page, from: number, to: number): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        ([a, b]) => {
          window.regressionLab.selectJoined(a, b);
          return getSelection()?.isCollapsed;
        },
        [from, to] as const,
      ),
    )
    .toBe(false);
}
