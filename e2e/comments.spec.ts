import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { holdPress } from './held-press.js';

declare global {
  interface Window {
    commentFrames: { seen: number; without: number };
  }
}

const content = (page: Page) => page.locator('.de-document-editor__content');
const margin = (page: Page) => page.getByRole('list', { name: 'Comments' });
// A card of the margin, not one of the comments listed inside it.
const card = (page: Page, text: string) =>
  margin(page).locator(':scope > [role="listitem"]').filter({ hasText: text });

// Selects a text in the document and waits until the editor's selection covers it.
async function selectText(page: Page, value: string) {
  const box = await textBox(page, value);
  await dragAcross(page, { x: box.left + 1, y: box.y }, { x: box.right - 1, y: box.y });
}

// Drags the mouse from one point to another and waits until the editor's selection has moved.
async function dragAcross(page: Page, start: Point, end: Point) {
  const before = await page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(
    (previous) => (document.documentElement.dataset.labCaret ?? '') !== previous,
    before,
  );
}

interface Point {
  readonly x: number;
  readonly y: number;
}

// Where a text of the document is drawn: its left and right ends, and its middle line.
async function textBox(page: Page, value: string) {
  const box = await content(page).evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(text) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, right: rect.right, y: rect.top + rect.height / 2 };
    }
    return null;
  }, value);
  if (!box) throw new Error(`No text ${value}`);
  return box;
}

async function top(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('The element should be laid out.');
  return box.y;
}

test.describe('comments lab', () => {
  test('DOCE-COMMENTS-3.1 shows each card beside its text', async ({ lab, page }) => {
    await lab.open('comments');
    const thread = card(page, 'Is one second measured');
    await expect(thread).toBeVisible();
    const anchor = content(page).locator('mark[data-comment-id]');
    await expect
      .poll(async () => Math.abs((await top(thread)) - (await top(anchor))))
      .toBeLessThan(16);
    await expect(card(page, 'Grace Hopper')).toHaveCount(2);
    await expect(card(page, 'every').getByRole('button', { name: 'Accept' })).toBeVisible();
  });

  test('DOCE-COMMENTS-3.1 gives every card of the margin one width', async ({ lab, page }) => {
    await lab.open('comments');
    await selectText(page, 'log');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await page.keyboard.type('Ok');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    const cards = margin(page).locator('.de-document-comments__card');
    await expect(cards).toHaveCount(3);
    const widths = await cards.evaluateAll((items) =>
      items.map((item) => Math.round(item.getBoundingClientRect().width)),
    );
    expect(new Set(widths).size).toBe(1);
  });

  test('DOCE-COMMENTS-3.10 keeps the active card level with its text below threads that do not fit above it', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    // Six threads before the first line's own, on the same line: their cards cannot all fit
    // above it.
    for (const word of ['The', 'system', 'shall', 'report', 'each', 'fault']) {
      await selectText(page, word);
      await margin(page).getByRole('button', { name: 'Comment' }).click();
      await page.keyboard.type(`On ${word}`);
      await margin(page).getByRole('button', { name: 'Comment' }).click();
      await expect(card(page, `On ${word}`)).toBeVisible();
    }
    const thread = card(page, 'Is one second measured');
    const anchor = content(page).locator('mark[data-comment-id]').filter({ hasText: 'one second' });
    const box = await anchor.first().boundingBox();
    if (!box) throw new Error('The anchor should be laid out.');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(thread).toHaveAttribute('data-current', 'true');
    await expect
      .poll(async () => Math.abs((await top(thread)) - (await top(anchor.first()))))
      .toBeLessThan(16);
    // The view stays at the caret: the anchor is still on screen.
    const viewport = page.viewportSize();
    const at = await top(anchor.first());
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(viewport?.height ?? 720);
  });

  test('DOCE-COMMENTS-3.7 measures an anchor again when text typed before it moves it', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const anchor = content(page).locator('mark[data-comment-id]').first();
    const thread = card(page, 'Is one second measured');
    await expect(thread).toBeVisible();
    // The highlight the layer draws for that anchor: the one on its text, found once.
    const mark = await anchor.boundingBox();
    const index = await page.locator('.ui-annotation-layer__mark').evaluateAll(
      (marks, at) =>
        marks.findIndex((each) => {
          const box = each.getBoundingClientRect();
          return Math.abs(box.x - at.x) < 1 && Math.abs(box.y - at.y) < 1;
        }),
      mark ?? { x: 0, y: 0 },
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const drawn = page.locator('.ui-annotation-layer__mark').nth(index);
    // The anchor's highlight, drawn by the layer, sits on its text.
    const apart = async () => {
      const [mark, shown] = [await anchor.boundingBox(), await drawn.boundingBox()];
      if (!mark || !shown) return Infinity;
      return Math.abs(mark.x - shown.x) + Math.abs(mark.y - shown.y);
    };
    await expect.poll(apart).toBeLessThan(1);
    // Words typed before it on its line move it along the line: measured again, though no line
    // of any block moved.
    const paragraph = anchor.locator('xpath=ancestor::p[1]');
    const box = await paragraph.boundingBox();
    if (!box) throw new Error('The paragraph should be laid out.');
    await page.mouse.click(box.x + 2, box.y + 4);
    await page.keyboard.press('Home');
    const before = await top(anchor);
    const left = (await anchor.boundingBox())?.x ?? 0;
    await page.keyboard.type('x');
    await expect.poll(async () => (await anchor.boundingBox())?.x ?? 0).not.toBe(left);
    // In the frames after the key, before the thread's moved target is stored 800 ms on, which
    // lists the threads again and so measures every anchor.
    await expect.poll(apart, { timeout: 500 }).toBeLessThan(1);
    // A block started before it moves it and every card after it down a line.
    await page.keyboard.press('Enter');
    await expect.poll(async () => top(anchor)).toBeGreaterThan(before + 8);
    await expect.poll(apart).toBeLessThan(1);
    await expect
      .poll(async () => Math.abs((await top(thread)) - (await top(anchor))))
      .toBeLessThan(16);
  });

  test('DOCE-COMMENTS-2.40 acts on a held press on the controls of a card below the active one', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Copy-link action').check();
    await selectText(page, 'operator console');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await page.keyboard.type('Which console?');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    const below = card(page, 'Which console?');
    await expect(below).toBeVisible();
    // The first thread is the active one, its card taller with its reply box.
    const anchor = content(page).locator('mark[data-comment-id]', { hasText: 'one second' });
    const first = card(page, 'Is one second measured');
    // Each time at another place in the text: clicks close in time and place make a double click,
    // which selects a word.
    let place = 0;
    const activate = async () => {
      place += 1;
      await anchor.click({ position: { x: 12 * place, y: 4 } });
      await expect(first.getByRole('textbox', { name: 'Reply' })).toBeVisible();
    };
    await activate();
    await holdPress(page, below.getByRole('button', { name: 'More actions' }));
    await expect(page.getByRole('menuitem', { name: 'Copy link to thread' })).toBeVisible();
    await page.keyboard.press('Escape');
    await activate();
    await holdPress(page, below.getByRole('button', { name: 'Resolve' }));
    await expect(below).toHaveCount(0);
    await activate();
    await holdPress(page, card(page, 'every').getByRole('button', { name: 'Reject' }));
    await expect(content(page).locator('ins')).toHaveCount(0);
    await expect(content(page)).toContainText('The log keeps every report');
  });

  test('DOCE-COMMENTS-2.40 acts on a held Accept on an open card below the active one, with markers', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Markers, cards on request').check();
    await content(page).locator('ins', { hasText: 'each' }).click();
    const suggestion = card(page, 'every');
    await expect(suggestion).toBeVisible();
    await content(page).locator('mark[data-comment-id]').first().click();
    await expect(
      card(page, 'Is one second measured').getByRole('textbox', { name: 'Reply' }),
    ).toBeVisible();
    await holdPress(page, suggestion.getByRole('button', { name: 'Accept' }));
    await expect(content(page)).toContainText('The log keeps each report');
    await expect(content(page).locator('del')).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.23 opens a card only on request with markers', async ({ lab, page }) => {
    await lab.open('comments');
    await page.getByLabel('Markers, cards on request').check();
    await expect(margin(page).getByText('Is one second measured')).toHaveCount(0);
    // A click on the thread's text opens its card, focused, and a second one its reply box.
    const anchor = content(page).locator('mark[data-comment-id]').first();
    await anchor.click();
    const thread = margin(page).getByRole('group', { name: 'Comment thread' }).first();
    await expect(thread).toContainText('Is one second measured');
    await expect(page.locator('.de-document-comments__card').first()).toBeFocused();
    await anchor.click();
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toBeFocused();
  });

  test('DOCE-COMMENTS-3.8 scrolls a card opened at a narrow width into view sideways, and again on resize', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 700, height: 800 });
    await lab.open('comments');
    await page.getByLabel('Markers, cards on request').check();
    await content(page).locator('mark[data-comment-id]').first().click();
    const opened = page.locator('.de-document-comments__card').first();
    await expect(opened).toBeFocused();
    const shown = async () => {
      const box = await opened.boundingBox();
      const width = await page.evaluate(() => document.documentElement.clientWidth);
      return box !== null && box.x >= 0 && box.x + box.width <= width + 1;
    };
    await expect.poll(shown).toBe(true);
    // Only sideways: the page did not scroll up or down for it.
    expect(await page.evaluate(() => window.scrollX)).toBeGreaterThan(0);
    await page.setViewportSize({ width: 620, height: 800 });
    await expect.poll(shown).toBe(true);
  });

  test('DOCE-COMMENTS-2.24 puts a thread being started away on a click in the page', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await selectText(page, 'operator console');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    const composer = margin(page).getByRole('textbox', { name: 'Add a comment' });
    await expect(composer).toBeFocused();
    await content(page).getByText('operator console').click({ button: 'right' });
    await page.keyboard.press('Escape');
    await expect(composer).toBeVisible();
    await content(page).getByText('operator console').click();
    await expect(composer).toHaveCount(0);
    await expect(content(page).locator('mark[data-comment-draft]')).toHaveCount(0);
  });

  test('DOCE-COMMENTS-3.2 starts, answers and resolves a thread', async ({ lab, page }) => {
    await lab.open('comments');
    await selectText(page, 'operator console');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await expect(margin(page).getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
    await page.keyboard.type('Which console?');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    const thread = card(page, 'Which console?');
    await expect(thread).toContainText('Ada Lovelace');
    await expect(
      content(page).locator('mark[data-comment-id]', { hasText: 'operator console' }),
    ).toHaveCount(1);
    await thread.getByRole('textbox', { name: 'Reply' }).fill('The main one.');
    await thread.getByRole('button', { name: 'Reply' }).click();
    await expect(thread).toContainText('The main one.');
    await thread.getByRole('button', { name: 'Resolve' }).click();
    await expect(card(page, 'Which console?')).toHaveCount(0);
    await expect(
      content(page).locator('mark[data-comment-state="resolved"]', { hasText: 'operator console' }),
    ).toHaveCount(1);
  });

  test('DOCE-COMMENTS-3.3 discusses and accepts a suggestion', async ({ lab, page }) => {
    await lab.open('comments');
    const suggestion = card(page, 'every');
    await suggestion.getByText('Grace Hopper').click();
    await suggestion.getByRole('textbox', { name: 'Reply' }).fill('Agreed.');
    await suggestion.getByRole('button', { name: 'Reply' }).click();
    await expect(suggestion).toContainText('Agreed.');
    // Grace Hopper's suggestion keeps its marks as she left them; the reply's thread names it
    // (DOCE-COMMENTS-2.41).
    await expect(content(page).locator('ins', { hasText: 'each' })).not.toHaveAttribute(
      'data-comment-id',
      /./,
    );
    await suggestion.getByRole('button', { name: 'Accept' }).click();
    await expect(content(page)).toContainText('The log keeps each report');
    await expect(card(page, 'Agreed.')).toHaveCount(0);
  });

  test('DOCE-COMMENTS-3.4 shows threads read-only while reading', async ({ lab, page }) => {
    await lab.open('comments');
    await page.getByLabel('Reading only').check();
    await expect(card(page, 'Is one second measured')).toBeVisible();
    await expect(margin(page).getByRole('textbox')).toHaveCount(0);
    await expect(margin(page).getByRole('button', { name: /Accept|Resolve/ })).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.6 starts a thread on the caret paragraph with Mod-Alt-M, drawn until stored', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await content(page).getByText('Reports go to the operator console').click();
    await page.keyboard.press('ControlOrMeta+Alt+m');
    const draft = content(page).locator('mark[data-comment-draft]');
    await expect(draft).toHaveText('Reports go to the operator console and to the log.');
    await expect(margin(page).getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
    await page.keyboard.type('Which log?');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await expect(draft).toHaveCount(0);
    await expect(
      content(page).locator('mark[data-comment-id]', { hasText: 'and to the log.' }),
    ).toHaveCount(1);
    await expect(card(page, 'Which log?')).toContainText('Ada Lovelace');
  });

  test('DOCE-COMMENTS-2.6 starts a thread with Mod-Alt-M for a reader who may comment but not edit', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Commenting only').check();
    await expect(content(page)).toHaveAttribute('contenteditable', 'false');
    await selectText(page, 'operator console');
    await expect(content(page)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(margin(page).getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
    await page.keyboard.type('Which console?');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await expect(
      content(page).locator('mark[data-comment-id]', { hasText: 'operator console' }),
    ).toHaveCount(1);
    await expect(card(page, 'Which console?')).toContainText('Ada Lovelace');
  });

  test('DOCE-COMMENTS-2.7 edits the reader own comment and reacts to another', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const first = card(page, 'Is one second measured');
    await first.getByRole('button', { name: /👍/ }).click();
    await expect(first.getByRole('button', { name: /👍/ })).toHaveAttribute('aria-pressed', 'true');
    await selectText(page, 'operator console');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    await expect(margin(page).getByRole('textbox', { name: 'Add a comment' })).toBeFocused();
    await page.keyboard.type('Which console?');
    await margin(page).getByRole('button', { name: 'Comment' }).click();
    // The card by the text it quotes, which the edit leaves.
    const thread = card(page, 'operator console');
    await expect(thread).toContainText('Which console?');
    await thread.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await thread.getByRole('textbox', { name: 'Edit comment' }).fill('Which consoles?');
    await thread.getByRole('button', { name: 'Save' }).click();
    await expect(thread).toContainText('Which consoles?');
  });

  test('DOCE-COMMENTS-2.8 shows resolved threads and reopens one', async ({ lab, page }) => {
    await lab.open('comments');
    await card(page, 'Is one second measured').getByRole('button', { name: 'Resolve' }).click();
    await expect(card(page, 'Is one second measured')).toHaveCount(0);
    await page.getByLabel('Resolved threads').check();
    const thread = card(page, 'Is one second measured');
    await thread.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Reopen' }).click();
    await expect(thread.getByRole('button', { name: 'Resolve' })).toBeVisible();
    await page.getByLabel('Resolved threads').uncheck();
    await expect(card(page, 'Is one second measured')).toHaveCount(1);
    await expect(
      content(page).locator('mark[data-comment-state="open"]', { hasText: 'one second' }),
    ).toHaveCount(1);
  });

  test('DOCE-COMMENTS-2.9 opens a thread from the handle', async ({ lab, page }) => {
    await lab.open('comments');
    const before = await page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
    await page.getByRole('button', { name: 'Open the first thread' }).click();
    await page.waitForFunction(
      (previous) => (document.documentElement.dataset.labCaret ?? '') !== previous,
      before,
    );
    await expect(page.getByRole('textbox', { name: 'Sample document' })).toBeFocused();
    await expect(card(page, 'Is one second measured')).toHaveAttribute('data-current', 'true');
  });

  test('DOCE-COMMENTS-3.6 draws the anchor holding the caret as active', async ({ lab, page }) => {
    await lab.open('comments');
    const active = content(page).locator('[data-comment-active="true"]');
    await expect(active).toHaveCount(0);
    await page.getByRole('button', { name: 'Open the first thread' }).click();
    await expect(active).toHaveText('one second');
    await selectText(page, 'detecting');
    await expect(active).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.11 lists every thread in the panel, filtered, and goes to one', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Full cards in the panel').check();
    const panel = page.getByRole('region', { name: 'All comments' });
    await expect(panel).toContainText('Is one second measured');
    await panel.getByRole('radio', { name: 'Mine' }).click();
    await expect(panel).toContainText('No comments.');
    await panel.getByRole('radio', { name: 'Open' }).click();
    const before = await page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
    await panel.getByRole('button', { name: 'Show in document' }).first().click();
    await page.waitForFunction(
      (previous) => (document.documentElement.dataset.labCaret ?? '') !== previous,
      before,
    );
    await expect(page.getByRole('textbox', { name: 'Sample document' })).toBeFocused();
  });

  test('DOCE-COMMENTS-4.13 lists the threads beside the text as rows that open their cards', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Markers, cards on request').check();
    await page.getByLabel('Comments panel').check();
    const rows = page
      .getByRole('region', { name: 'All comments' })
      .getByRole('list', { name: 'In the document' });
    const row = rows.getByRole('button', { name: /Comment by/ }).first();
    await expect(row).toContainText('on “');
    const before = await page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
    await row.click();
    await page.waitForFunction(
      (previous) => (document.documentElement.dataset.labCaret ?? '') !== previous,
      before,
    );
    const opened = margin(page).locator('.de-document-comments__card:focus');
    await expect(opened).toContainText('Is one second measured');
    await expect(opened).toBeInViewport();
  });

  test('DOCE-COMMENTS-2.12 keeps a reply being written when its composer goes and comes back', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const thread = card(page, 'Is one second measured');
    // The reply box shows on the selected card.
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).fill('From the detection.');
    await page.getByLabel('Reading only').check();
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
    await page.getByLabel('Reading only').uncheck();
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toHaveText('From the detection.');
  });

  test('DOCE-COMMENTS-2.13 DOCE-COMMENTS-3.9 mentions a person the host finds, shown as their chip', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).click();
    await page.keyboard.type('Over to @Gra');
    await page.getByRole('option', { name: /Grace Hopper/ }).click();
    await thread.getByRole('button', { name: 'Reply' }).click();
    await expect(thread.getByRole('article').last()).toContainText('Over to');
    await expect(thread.getByRole('article').last()).toContainText('Grace Hopper');
    await expect(thread.getByRole('article').last()).not.toContainText('@[');
  });

  test('DOCE-COMMENTS-4.1 decides a suggestion from the panel', async ({ lab, page }) => {
    await lab.open('comments');
    await page.getByLabel('Full cards in the panel').check();
    const panel = page.getByRole('region', { name: 'All comments' });
    const suggestion = panel.locator('.de-comments-panel__suggestion');
    await expect(suggestion).toContainText('Grace Hopper');
    await expect(panel.getByRole('radio', { name: /All/ })).toContainText('2');
    await suggestion.getByRole('button', { name: 'Accept' }).click();
    await expect(content(page)).toContainText('The log keeps each report');
    await expect(suggestion).toHaveCount(0);
  });

  test('DOCE-COMMENTS-4.3 DOCE-COMMENTS-4.4 reads Markdown and opens a mention’s card', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Markdown comments').check();
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).click();
    await page.keyboard.type('**Ask** @Gra');
    await page.getByRole('option', { name: /Grace Hopper/ }).click();
    await thread.getByRole('button', { name: 'Reply' }).click();
    const reply = thread.getByRole('article').last();
    await expect(reply.locator('strong')).toHaveText('Ask');
    await reply.getByRole('button', { name: 'Grace Hopper' }).click();
    await expect(page.getByRole('dialog', { name: 'Grace Hopper' })).toBeVisible();
  });

  test('DOCE-COMMENTS-4.14 typesets math in Markdown comments', async ({ lab, page }) => {
    await lab.open('comments');
    await page.getByLabel('Markdown comments').check();
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).click();
    await page.keyboard.type(String.raw`Within $t \le 1$ s of $$\Delta t = t_d - t_f$$`);
    await thread.getByRole('button', { name: 'Reply' }).click();
    const reply = thread.getByRole('article').last();
    await expect(reply.locator('math')).toHaveCount(2);
    await expect(reply.locator('math[display="block"]')).toHaveCount(1);
    await expect(reply).not.toContainText('$');
  });

  test('DOCE-COMMENTS-4.2 filters the margin to the reader’s own threads', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await expect(card(page, 'Is one second measured')).toHaveCount(1);
    await page.getByLabel('Mine only').check();
    await expect(card(page, 'Is one second measured')).toHaveCount(0);
    await page.getByLabel('Mine only').uncheck();
    await page.getByLabel('Threads I wrote in only').check();
    await expect(card(page, 'Is one second measured')).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.6 starts one thread across paragraphs with Mod-Alt-M', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await selectText(page, 'operator console');
    // The selection reaches into the next paragraph once the editor has taken the key.
    const caret = () => page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
    const before = await caret();
    await expect(async () => {
      if ((await caret()) === before) await page.keyboard.press('Shift+ArrowDown');
      expect(await caret()).not.toBe(before);
    }).toPass({ intervals: [200, 400, 800] });
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await page.keyboard.type('Across');
    await margin(page).getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(card(page, 'Across')).toHaveCount(1);
    const thread = await content(page)
      .locator('mark[data-comment-id]', { hasText: 'operator console' })
      .last()
      .getAttribute('data-comment-id');
    // The one thread's marks lie in two paragraphs.
    const marks = content(page).locator(`mark[data-comment-id="${thread ?? ''}"]`);
    await expect
      .poll(() =>
        marks.evaluateAll(
          (found) => new Set(found.map((mark) => mark.closest('p, li, h1, h2, h3'))).size,
        ),
      )
      .toBeGreaterThanOrEqual(2);
  });

  test('DOCE-COMMENTS-4.7 keeps the threads in the pane and starts one there with Mod-Alt-M', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Comments in the pane only').check();
    const panel = page.getByRole('region', { name: 'All comments' });
    await expect(panel).toContainText('Is one second measured');
    await expect(margin(page)).toHaveCount(0);
    await selectText(page, 'operator console');
    await page.keyboard.press('ControlOrMeta+Alt+m');
    const composer = panel.getByRole('textbox').last();
    await expect(composer).toBeFocused();
    await page.keyboard.type('Which one?');
    await panel.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(panel).toContainText('Which one?');
  });

  test('DOCE-COMMENTS-4.8 DOCE-COMMENTS-4.9 opens a thread at a comment with a reply started', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Full cards in the panel').check();
    await page.getByRole('button', { name: 'Answer the first comment' }).click();
    const panel = page.getByRole('region', { name: 'All comments' });
    const thread = card(page, 'Is one second measured');
    await expect(thread).toHaveAttribute('data-current', 'true');
    await expect(panel.locator('[data-highlighted="true"]')).toContainText(
      'Is one second measured',
    );
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toHaveText('From the detection.');
  });

  test('DOCE-COMMENTS-4.10 DOCE-COMMENTS-4.11 mentions a group and copies a link from a comment’s menu', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Groups and assistants in mentions').check();
    await page.getByLabel('Copy-link action').check();
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).click();
    await page.keyboard.type('Over to @Rev');
    await page.getByRole('option', { name: /Reviewers/ }).click();
    await thread.getByRole('button', { name: 'Reply' }).click();
    const reply = thread.getByRole('article').last();
    await expect(reply).toContainText('Reviewers');
    await expect(reply).not.toContainText('@group[');
    // The opening comment's menu is the thread's header menu.
    await thread.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Copy link to thread' }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.labCopied))
      .toBe('c0ffee01/e1');
  });
  test('DOCE-COMMENTS-2.22 keeps the reader to the host thread permissions', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Grace Hopper').first().click();
    await expect(thread.getByRole('button', { name: 'Resolve' })).toBeVisible();
    await page.getByLabel('Threads by others read only').check();
    await thread.getByText('Grace Hopper').first().click();
    await expect(thread.getByRole('button', { name: 'Resolve' })).toHaveCount(0);
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.10 offers only the decisions the host allows', async ({ lab, page }) => {
    await lab.open('comments');
    const suggestion = card(page, 'every');
    await expect(suggestion.getByRole('button', { name: 'Reject' })).toBeVisible();
    await page.getByLabel('Reject only my own suggestions').check();
    await expect(suggestion.getByRole('button', { name: 'Reject' })).toHaveCount(0);
    await expect(suggestion.getByRole('button', { name: 'Accept' })).toBeVisible();
  });

  test('DOCE-COMMENTS-2.21 starts a thread for the reader’s suggestion once they pause', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Suggesting', { exact: true }).check();
    await page.getByLabel('A thread for each suggestion').check();
    await content(page).getByText('The log keeps').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Twice');
    // The card shows when its thread was started, once the editor started it.
    await expect(card(page, 'Twice').locator('time')).toBeVisible();
  });

  test('DOCE-COMMENTS-2.42 undoes edits, never a resolution, and opens an accepted suggestion’s thread again', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await card(page, 'Is one second measured').getByRole('button', { name: 'Resolve' }).click();
    await expect(card(page, 'Is one second measured')).toHaveCount(0);
    await content(page).getByText('Reports go').click();
    await page.keyboard.type('Z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    const anchor = content(page).locator('mark[data-comment-id="c0ffee01"]');
    await expect(anchor).toHaveAttribute('data-comment-state', 'resolved');
    await expect(card(page, 'Is one second measured')).toHaveCount(0);
    // An accepted suggestion comes back with its thread open, its decision taken back.
    const suggestion = card(page, 'every');
    await suggestion.getByText('Replace').click();
    await suggestion.getByRole('textbox', { name: 'Reply' }).fill('Keep every?');
    await suggestion.getByRole('button', { name: 'Reply' }).click();
    await expect(suggestion.getByText('Keep every?')).toBeVisible();
    await suggestion.getByRole('button', { name: 'Accept' }).click();
    await expect(suggestion).toHaveCount(0);
    await content(page).getByText('Reports go').click();
    await page.keyboard.press('Control+z');
    await expect(suggestion.getByText('Keep every?')).toBeVisible();
    await expect(suggestion.getByRole('button', { name: 'Accept' })).toBeVisible();
    await expect(suggestion.locator('.de-document-comments__decision')).toHaveCount(0);
  });

  test('DOCE-COMMENTS-2.41 starts one thread for a change of formatting, and keeps a reply on it', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Suggesting', { exact: true }).check();
    await page.getByLabel('A thread for each suggestion').check();
    await selectText(page, 'keeps');
    await page.keyboard.press('Control+b');
    const formatted = card(page, 'Bold');
    await expect(formatted.locator('time')).toBeVisible();
    // Later pauses find the thread by the suggestion it names and start no other.
    for (const typed of [' One', ' Two']) {
      await content(page).getByText('Reports go').click();
      await page.keyboard.press('End');
      await page.keyboard.type(typed);
      await expect(card(page, typed.trim()).locator('time')).toBeVisible();
    }
    await expect(formatted).toHaveCount(1);
    await formatted.getByText('Bold', { exact: true }).click();
    await formatted.getByRole('textbox', { name: 'Reply' }).fill('Why bold?');
    await formatted.getByRole('button', { name: 'Reply' }).click();
    await expect(formatted.getByText('Why bold?')).toBeVisible();
  });

  test('DOCE-COMMENTS-2.4 names a suggested join, and shows a deletion across paragraphs among the words it keeps', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Suggesting', { exact: true }).check();
    // The caret goes to the paragraph's start by a click the editor has read. An arrow key pressed
    // right after a drag moves the caret in the page alone, and the editor, drawing the dragged
    // selection a moment later, draws it back: Backspace then deletes the words, and joins nothing.
    const start = await textBox(page, 'Reports go');
    await dragAcross(page, { x: start.left + 1, y: start.y }, { x: start.left + 1, y: start.y });
    await page.keyboard.press('Backspace');
    const joined = card(page, 'Join the paragraphs');
    await expect(joined).toBeVisible();
    await expect(joined.locator('del, ins')).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(joined).toHaveCount(0);
    const [from, to] = [await textBox(page, 'detecting'), await textBox(page, 'Reports go')];
    await dragAcross(page, { x: from.left + 1, y: from.y }, { x: to.right - 1, y: to.y });
    await page.keyboard.press('Delete');
    const across = card(page, 'Ada Lovelace').filter({ hasText: 'Delete' });
    await expect(across.locator('del')).toHaveText('detecting it. ¶ Reports go');
  });

  test('DOCE-COMMENTS-2.11 tells the host the panel filter the reader picks', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Comments panel').check();
    const panel = page.getByRole('region', { name: 'All comments' });
    await panel.getByRole('radio', { name: /All/ }).check();
    await expect(page.getByRole('status', { name: 'Panel filter' })).toHaveText('all');
  });

  test('DOCE-COMMENTS-1.16 keeps a thread on text typed over its whole anchor', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const anchor = content(page).locator('mark[data-comment-id]').first();
    const thread = await anchor.getAttribute('data-comment-id');
    const quote = (await anchor.textContent()) ?? '';
    await selectText(page, quote);
    await page.keyboard.type('Zed');
    await expect(content(page).locator(`mark[data-comment-id="${thread ?? ''}"]`)).toHaveText(
      'Zed',
    );
    await expect(card(page, 'Is one second measured')).toBeVisible();
  });

  test('DOCE-COMMENTS-1.16 keeps a thread on a suggested replacement typed over its whole anchor', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await page.getByLabel('Suggesting', { exact: true }).check();
    const anchor = content(page).locator('mark[data-comment-id]').first();
    const thread = await anchor.getAttribute('data-comment-id');
    const quote = (await anchor.textContent()) ?? '';
    await selectText(page, quote);
    await page.keyboard.type('two seconds');
    const marks = content(page).locator(`mark[data-comment-id="${thread ?? ''}"]`);
    await expect(marks).toHaveText([`${quote}two seconds`]);
    await page.getByLabel('Suggesting', { exact: true }).uncheck();
    await card(page, 'two seconds').getByRole('button', { name: 'Accept' }).click();
    await expect(marks).toHaveText(['two seconds']);
  });

  test('DOCE-COMMENTS-3.6 changes no block’s height or lines with highlights or suggested text', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    await expect(content(page).locator('mark[data-comment-id]').first()).toBeVisible();
    const changed = await content(page).evaluate((root) => {
      const blocks = [...root.querySelectorAll<HTMLElement>('p, li, h1, h2, h3')].filter((block) =>
        block.querySelector('mark[data-comment-id], ins, del'),
      );
      // The rows each element's text is drawn on.
      const range = document.createRange();
      const lines = (element: HTMLElement) => {
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      const differences = blocks.map((block) => {
        // The same block with its highlights and suggestion marks taken off, laid out beside it.
        const plain = block.cloneNode(true);
        if (!(plain instanceof HTMLElement))
          throw new TypeError('A copy of an element is an element.');
        for (const mark of plain.querySelectorAll('mark, ins, del'))
          mark.replaceWith(...mark.childNodes);
        block.after(plain);
        const same =
          plain.getBoundingClientRect().height === block.getBoundingClientRect().height &&
          lines(plain) === lines(block);
        plain.remove();
        return same;
      });
      return { blocks: blocks.length, changed: differences.filter((same) => !same).length };
    });
    expect(changed.blocks).toBeGreaterThan(1);
    expect(changed.changed).toBe(0);
  });

  test('DOCE-COMMENTS-4.4 keeps a mention’s card beside it while the stage scrolls, with no idle scrollbars', async ({
    lab,
    page,
  }) => {
    await lab.open('comments');
    const thread = card(page, 'Is one second measured');
    await thread.getByText('Is one second measured').click();
    await thread.getByRole('textbox', { name: 'Reply' }).click();
    await page.keyboard.type('Ask @Gra');
    await page.getByRole('option', { name: /Grace Hopper/ }).click();
    await thread.getByRole('button', { name: 'Reply' }).click();
    const mention = thread
      .getByRole('article')
      .last()
      .getByRole('button', { name: 'Grace Hopper' });
    await expect(mention).toBeVisible();
    // No part of the card scrolls while nothing overflows it.
    const scrolling = await thread.evaluate(
      (element) =>
        [element, ...element.querySelectorAll<HTMLElement>('*')].filter((each) => {
          const style = getComputedStyle(each);
          return (
            /auto|scroll/.test(style.overflowY + style.overflowX) &&
            (each.scrollHeight > each.clientHeight + 1 || each.scrollWidth > each.clientWidth + 1)
          );
        }).length,
    );
    expect(scrolling).toBe(0);
    await mention.click();
    const dialog = page.getByRole('dialog', { name: 'Grace Hopper' });
    await expect(dialog).toBeVisible();
    const offset = async () => (await top(dialog)) - (await top(mention));
    const before = await offset();
    await page.mouse.wheel(0, 120);
    await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThan(2);
    await expect(page.getByRole('dialog', { name: 'Grace Hopper' })).toHaveCount(1);
  });
});

test('DOCE-COMMENTS-3.7 paints no frame with the margin and without the document', async ({
  lab,
  page,
}) => {
  // Each frame from the first, counting those that show the comments' layer without the document.
  await page.addInitScript(() => {
    const frames = { seen: 0, without: 0 };
    Object.assign(window, { commentFrames: frames });
    const look = () => {
      const layer = document.querySelector('.de-document-comments');
      if (layer) {
        frames.seen += 1;
        if (!layer.querySelector('.de-document-comments__document .de-document-editor__content'))
          frames.without += 1;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await lab.open('comments');
  await expect(content(page)).toContainText('operator console');
  const frames = await page.evaluate(() => window.commentFrames);
  expect(frames.seen).toBeGreaterThan(0);
  expect(frames.without).toBe(0);
});
