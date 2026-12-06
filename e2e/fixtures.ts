import { expect, type Page, test as base } from '@playwright/test';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { ELEMENT_ID_PATTERN } from '../src/model/element-id.js';
import { DELETED_COPY_ID } from '../src/model/pagination/deleted-copies.js';
import { isString } from '../src/utils/value-guards.js';

export interface LabFixture {
  /** Opens `labs/<name>.html` and waits until it has rendered and its stylesheet has loaded. */
  open(name: string): Promise<void>;
  /** Page and console errors collected so far; the fixture fails the test if any remain. */
  errors: string[];
}

/**
 * The element ids of the lab's open documents that are not of the form the editor keeps, each with
 * its node's kind (DOCE-LABS-1.8). Like `forEachStoredElement`, it skips the structure around the
 * elements (sections, pages, the content region) and the regions drawn from the template and the
 * footnotes; the copies of deleted blocks a comparison draws are not elements either.
 */
async function invalidElementIds(page: Page): Promise<string[]> {
  const stored = await page.evaluate(
    ({ structure, drawn }) => {
      const found: { kind: string; id: unknown }[] = [];
      for (const root of document.querySelectorAll('.ProseMirror')) {
        // An editor's root element holds its view's description, and with it the document.
        const doc = (root as Element & { pmViewDesc?: { node?: ProseMirrorNode } }).pmViewDesc
          ?.node;
        doc?.descendants((node) => {
          if (drawn.includes(node.type.name)) return false;
          const id: unknown = node.attrs.dataId;
          if (!structure.includes(node.type.name)) found.push({ kind: node.type.name, id });
          return true;
        });
      }
      return found;
    },
    {
      structure: ['page_section', 'page', 'page_content'],
      drawn: ['page_header', 'page_footnotes', 'page_footer'],
    },
  );
  const invalid = stored.flatMap(({ kind, id }) =>
    isString(id) && !ELEMENT_ID_PATTERN.test(id) && !id.startsWith(DELETED_COPY_ID)
      ? [`${kind} ${id}`]
      : [],
  );
  return [...new Set(invalid)];
}

export async function waitForLab(page: Page): Promise<void> {
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-lab-ready', 'true');
  await expect(root).toHaveAttribute('data-lab-stylesheet-state', /^(none|loaded)$/);
  expect(await invalidElementIds(page), 'element ids of another form').toEqual([]);
}

export const test = base.extend<{ lab: LabFixture; labErrors: string[] }>({
  labErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use(errors);
      expect(errors, 'page and console errors').toEqual([]);
    },
    { auto: true },
  ],
  lab: async ({ page, labErrors }, use) => {
    await use({
      errors: labErrors,
      async open(name) {
        await page.goto(`${name}.html`);
        await waitForLab(page);
      },
    });
  },
});

export { expect };
