import type { CDPSession, Locator, Page } from '@playwright/test';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { expect, test } from './fixtures.js';
import { reopen, selectWhenShown } from './regression-reopen.js';

// Composing with an input method over a selection from one block into another (DOCE-EDITING-2.16):
// only the committed text stays, and nothing when the composition is cancelled, as typing the
// committed text there or pressing Delete leaves; also where deleting the selection changes an
// entry of a list of contents, or the selection ends in a code block. A composition the edit lock
// refuses leaves the pages as they were (DOCE-PAGINATION-7.30). The steps go through the DevTools
// protocol as a browser receives them from an input method.

const STEPS = ['に', 'にほ', 'にほん'] as const;
const COMMIT = '日本';
const JAPANESE = /[぀-ヿ一-鿿]/;

async function compose(cdp: CDPSession, commit: boolean) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Process',
    windowsVirtualKeyCode: 229,
  });
  for (const text of STEPS) {
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }
  if (commit) await cdp.send('Input.insertText', { text: COMMIT });
  else await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
}

// The editor of the document editor lab, without its list of contents.
const editor = (page: Page): Locator => page.locator('.de-document-editor__content.ProseMirror');

// The document's text blocks, read from the editor's state.
const readBlocks = (page: Page) =>
  editor(page)
    .first()
    .evaluate((root) => {
      const view = (root as Element & { pmViewDesc?: { node?: ProseMirrorNode } }).pmViewDesc;
      const blocks: string[] = [];
      view?.node?.descendants((node) => {
        if (!node.isTextblock) return true;
        if (node.type.name !== 'page_header' && node.type.name !== 'page_footer')
          blocks.push(node.textContent);
        return false;
      });
      return blocks.join('\n');
    });

// The document's blocks once two readings a moment apart agree.
async function settled(page: Page, read: () => Promise<string>) {
  let last = '';
  await expect
    .poll(async () => {
      const now = await read();
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

// A point before a text inside the nth element a selector matches in the document's pages.
async function pointBefore(page: Page, selector: string, nth: number, text: string) {
  const element = editor(page).locator(selector, { hasText: text }).nth(nth);
  await element.scrollIntoViewIfNeeded();
  return element.evaluate((root, value) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(value) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };
    }
    throw new Error(`no ${value} there`);
  }, text);
}

interface Place {
  readonly selector: string;
  readonly nth: number;
  readonly text: string;
}

// Selects from one place to another, by a click and a Shift+click.
async function select(page: Page, from: Place, to: Place) {
  const start = await pointBefore(page, from.selector, from.nth, from.text);
  await page.mouse.click(start.x, start.y);
  const end = await pointBefore(page, to.selector, to.nth, to.text);
  await page.keyboard.down('Shift');
  await page.mouse.click(end.x, end.y);
  await page.keyboard.up('Shift');
  await expect.poll(() => page.evaluate(() => getSelection()?.isCollapsed)).toBe(false);
}

// The document editor lab's paragraphs, headings and list items, its list of contents left out.
const P = 'p:not(.de-contents p)';
const PAIRS: readonly (readonly [string, Place, Place])[] = [
  [
    'a paragraph to a heading',
    { selector: P, nth: 0, text: 'so a test' },
    { selector: 'h2', nth: 0, text: 'conditions' },
  ],
  [
    'a heading to a paragraph',
    { selector: 'h2', nth: 0, text: 'pe conditions' },
    { selector: P, nth: 1, text: 'requirement' },
  ],
  [
    'a list item to a heading',
    { selector: 'li p', nth: 0, text: 'mal operation' },
    { selector: 'h2', nth: 0, text: 'responses' },
  ],
];

test.describe('composition over a selection between blocks', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');

  for (const [name, from, to] of PAIRS) {
    for (const commit of [true, false]) {
      test(`DOCE-EDITING-2.16 composes over ${name} as typing does, ${commit ? 'committed' : 'cancelled'}, with a list of contents`, async ({
        lab,
        page,
        context,
      }) => {
        await lab.open('document-editor');
        await select(page, from, to);
        const cdp = await context.newCDPSession(page);
        await compose(cdp, commit);
        const composed = await settled(page, () => readBlocks(page));
        await lab.open('document-editor');
        await select(page, from, to);
        if (commit) await page.keyboard.insertText(COMMIT);
        else await page.keyboard.press('Delete');
        const typed = await settled(page, () => readBlocks(page));
        expect(composed).toBe(typed);
        expect(composed.includes(COMMIT)).toBe(commit);
        expect(composed.replace(COMMIT, '')).not.toMatch(JAPANESE);
      });
    }
  }

  // Selections in the regression lab's documents, set on the document with its pages joined.
  const REGRESSION: readonly (readonly [
    string,
    string,
    (kind: string) => boolean,
    (kind: string) => boolean,
  ])[] = [
    [
      'a figure caption to a table caption, with lists of figures and tables',
      'contents-lists',
      (kind) => kind.endsWith('figure_caption'),
      (kind) => kind.endsWith('table_caption'),
    ],
    [
      'a code block into the next code block',
      'code-blocks',
      (kind) => kind.endsWith('code_block'),
      (kind) => kind.endsWith('code_block'),
    ],
  ];
  for (const [name, document, isFrom, isTo] of REGRESSION) {
    for (const commit of [true, false]) {
      test(`DOCE-EDITING-2.16 composes over ${name} as typing does, ${commit ? 'committed' : 'cancelled'}`, async ({
        page,
        context,
      }) => {
        await page.goto(`regression.html?document=${document}`);
        await page.waitForFunction(() => window.regressionLab.layout() !== null);
        const stored = await page.evaluate(() => window.regressionLab.stored());
        const blocks = await page.evaluate(() => window.regressionLab.textBlocks());
        const first = blocks.findIndex((block) => isFrom(block.kind) && block.text.length > 6);
        const last = blocks.slice(first + 1).find((block) => isTo(block.kind));
        const start = blocks[first];
        if (!start || !last) throw new Error(`${document} holds no such pair`);
        const read = () =>
          page.evaluate(() =>
            window.regressionLab
              .textBlocks()
              .map((block) => block.text)
              .join('\n'),
          );
        const run = async (input: () => Promise<void>) => {
          if (stored) await reopen(page, stored);
          await selectWhenShown(page, start.from + 3, last.from + 3);
          await input();
          return settled(page, read);
        };
        const cdp = await context.newCDPSession(page);
        const composed = await run(() => compose(cdp, commit));
        const typed = await run(() =>
          commit ? page.keyboard.insertText(COMMIT) : page.keyboard.press('Delete'),
        );
        expect(composed).toBe(typed);
        expect(composed.includes(COMMIT), composed).toBe(commit);
        expect(composed.replace(COMMIT, '')).not.toMatch(JAPANESE);
      });
    }
  }
});

// The text each page of the document editor lab holds. Text the view draws in widgets is left out:
// only the pages near the screen are drawn on the layout engine's lines (DOCE-PAGINATION-11.6),
// and there a split table's repeated caption shows its first part's text in a widget, so reading
// it would depend on where the reader scrolled and when the drawing caught up.
function pagesRead(page: Page) {
  return editor(page)
    .first()
    .evaluate((root) =>
      [...root.querySelectorAll('.pm-page')].map((each) => {
        const walker = document.createTreeWalker(each, NodeFilter.SHOW_TEXT);
        let text = '';
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.parentElement?.closest('.ProseMirror-widget')) text += node.textContent ?? '';
        }
        return text.replaceAll('\u00a0', ' ');
      }),
    );
}

test.describe('a composition the edit lock refuses', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');

  const SELECTIONS: readonly (readonly [string, (page: Page) => Promise<void>])[] = [
    [
      'over the whole document',
      async (page) => {
        await editor(page).first().locator(P).first().click();
        await page.keyboard.press('ControlOrMeta+a');
      },
    ],
    [
      'from the first page to the end, past the locked paragraph',
      async (page) => {
        const start = await pointBefore(page, P, 0, 'so a test');
        await page.mouse.click(start.x, start.y);
        await page.keyboard.press('ControlOrMeta+Shift+End');
      },
    ],
  ];
  for (const [name, selecting] of SELECTIONS) {
    for (const commit of [true, false]) {
      test(`DOCE-PAGINATION-7.30 keeps the pages after a composition ${name}, ${commit ? 'committed' : 'cancelled'}`, async ({
        lab,
        page,
        context,
      }) => {
        await lab.open('document-editor');
        const before = await pagesRead(page);
        expect(before.length).toBeGreaterThan(1);
        await selecting(page);
        const cdp = await context.newCDPSession(page);
        await compose(cdp, commit);
        await expect(
          page.getByText('Part of the selection is locked, so nothing changed'),
        ).toBeVisible();
        await settled(page, () => readBlocks(page));
        await expect.poll(async () => (await pagesRead(page)).length).toBe(before.length);
        expect(await pagesRead(page)).toEqual(before);
      });
    }
  }
});
