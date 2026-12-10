import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';
import { holdPress } from './held-press.js';

const status = (page: Page, name: string) => page.getByLabel(`${name}'s status`);
const editor = (page: Page, name: string) =>
  page.getByRole('textbox', { name: `${name}'s document` });
// A reader's connection item in their editor's status bar (DOCE-SESSION-9.7).
const connectionItem = (page: Page, name: string) =>
  page
    .getByRole('region', { name })
    .locator('.de-document-editor__status-item[data-status="connection"]');
const SENTENCE = 'The system shall report each fault within one second.';
// A reader's paragraph, compared whole so a change sent twice shows (DOCE-COLLAB-4.1).
const paragraph = (page: Page, name: string) =>
  editor(page, name).locator('p', { hasText: 'report each fault' });

// A reader's paragraph text without the other people's caret labels (DOCE-SESSION-3.9).
const textOf = (page: Page, name: string) =>
  paragraph(page, name).evaluate((element) => {
    const copy = element.cloneNode(true);
    if (!(copy instanceof HTMLElement)) throw new TypeError('A copy of an element is an element.');
    for (const caret of copy.querySelectorAll('.de-presence-caret')) caret.remove();
    return copy.textContent;
  });

// A reader's editor, around their document.
const editorRoot = (page: Page, name: string) =>
  page.locator('.de-document-editor', { has: editor(page, name) });

// Types at the end of a reader's paragraph, placing the caret by clicking past its text once the
// room's threads show beside it, so the page no longer moves, and once their pages have settled:
// a reader's editor mounts when their session is ready, after the lab is, and its document is out
// of the pointer's and the keyboard's reach until its first layout (DOCE-EDITOR-4.27).
async function typeAtEnd(page: Page, name: string, value: string) {
  await expect(
    page.getByRole('region', { name, exact: true }).getByRole('list', { name: 'Comments' }),
  ).toContainText('Which operator?');
  await expect(editorRoot(page, name)).toHaveAttribute('data-layout-state', 'settled');
  // In view first: a press below the window lands on no element, and only by chance in the editor.
  await paragraph(page, name).scrollIntoViewIfNeeded();
  const box = await paragraph(page, name).boundingBox();
  if (!box) throw new Error('The paragraph is not shown.');
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await page.keyboard.type(value);
}

test.describe('session in a room lab', () => {
  test('DOCE-SESSION-3.2 DOCE-SESSION-3.3 DOCE-COLLAB-4.1 keeps two readers on one document', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await expect(status(page, 'Ada')).toHaveText(/^ready · /);
    await expect(status(page, 'Grace')).toHaveText(/^ready · /);
    await typeAtEnd(page, 'Ada', ' Always.');
    await expect.poll(() => textOf(page, 'Ada')).toBe(`${SENTENCE} Always.`);
    await expect.poll(() => textOf(page, 'Grace')).toBe(`${SENTENCE} Always.`);
    await expect(status(page, 'Ada')).toHaveText('ready · saved');
  });

  test('DOCE-SESSION-3.3 DOCE-SESSION-3.8 DOCE-SESSION-9.7 keeps an offline reader’s changes until they come back', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await expect(status(page, 'Ada')).toHaveText(/^ready · /);
    const ada = page.getByRole('region', { name: 'Ada' });
    await ada.getByRole('button', { name: 'Go offline' }).click();
    await expect(status(page, 'Ada')).toHaveText('ready · offline');
    await expect(page.getByLabel("Ada's connection")).toHaveText('offline');
    await expect(connectionItem(page, 'Ada')).toHaveText('Offline');
    await expect(connectionItem(page, 'Grace')).toHaveText('Connected');
    await typeAtEnd(page, 'Ada', ' Later.');
    await expect(editor(page, 'Ada')).toContainText('Later.');
    await expect(editor(page, 'Grace')).not.toContainText('Later.');
    await ada.getByRole('button', { name: 'Go online' }).click();
    await expect(page.getByLabel("Ada's connection")).toHaveText('synced');
    await expect(connectionItem(page, 'Ada')).toHaveText('Connected');
    await expect.poll(() => textOf(page, 'Ada')).toBe(`${SENTENCE} Later.`);
    await expect.poll(() => textOf(page, 'Grace')).toBe(`${SENTENCE} Later.`);
    await expect(status(page, 'Ada')).toHaveText('ready · saved');
  });

  test('DOCE-COLLAB-4.13 DOCE-COLLAB-2.3 keeps text composed while another writer bolds the sentence', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    // The sentence, the document's first paragraph, found by its place: the composed word and the
    // other writer's caret label change its text.
    const sentence = (name: string) => editor(page, name).locator('p').first();
    const sentenceText = (name: string) =>
      sentence(name).evaluate((element) => {
        const copy = element.cloneNode(true);
        if (!(copy instanceof HTMLElement))
          throw new TypeError('A copy of an element is an element.');
        for (const caret of copy.querySelectorAll('.de-presence-caret')) caret.remove();
        return copy.textContent;
      });
    // Where a text of the sentence starts, or ends, in a reader's editor.
    const pointAt = async (name: string, value: string, end = false) => {
      await expect(editorRoot(page, name)).toHaveAttribute('data-layout-state', 'settled');
      await sentence(name).scrollIntoViewIfNeeded();
      const point = await sentence(name).evaluate(
        (element, [text, after]) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const at = node.textContent?.indexOf(text) ?? -1;
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(node, after ? at + text.length - 1 : at);
            range.setEnd(node, after ? at + text.length : at + 1);
            const rect = range.getBoundingClientRect();
            return { x: after ? rect.right - 1 : rect.left + 1, y: rect.top + rect.height / 2 };
          }
          return null;
        },
        [value, end] as const,
      );
      if (!point) throw new Error(`"${value}" is not shown.`);
      return point;
    };
    // Grace selects "shall … within", a selection her editor keeps once Ada takes the focus.
    await expect(
      page
        .getByRole('region', { name: 'Grace', exact: true })
        .getByRole('list', { name: 'Comments' }),
    ).toContainText('Which operator?');
    const from = await pointAt('Grace', 'shall');
    await page.mouse.click(from.x, from.y);
    const to = await pointAt('Grace', 'within', true);
    await page.keyboard.down('Shift');
    await page.mouse.click(to.x, to.y);
    await page.keyboard.up('Shift');
    // Ada starts composing before "each fault".
    await expect(
      page
        .getByRole('region', { name: 'Ada', exact: true })
        .getByRole('list', { name: 'Comments' }),
    ).toContainText('Which operator?');
    const point = await pointAt('Ada', 'each fault');
    await page.mouse.click(point.x, point.y);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.imeSetComposition', {
        text: 'にほ',
        selectionStart: 2,
        selectionEnd: 2,
      });
      await expect.poll(() => sentenceText('Ada')).toContain('にほ');
      // Grace bolds it mid-composition with her bold key, sent to her editor without taking the
      // focus from Ada's: both writers share this page, and a press there would end the composition.
      await editor(page, 'Grace').evaluate((element) => {
        const mac = navigator.platform.startsWith('Mac');
        const key = { key: 'b', code: 'KeyB', ctrlKey: !mac, metaKey: mac };
        element.dispatchEvent(
          new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
        );
      });
      await expect(sentence('Grace').locator('strong')).not.toHaveCount(0);
      await expect(status(page, 'Grace')).toHaveText('ready · saved');
      await cdp.send('Input.imeSetComposition', {
        text: 'にほん',
        selectionStart: 3,
        selectionEnd: 3,
      });
      await cdp.send('Input.insertText', { text: '日本 ' });
    } finally {
      await cdp.detach();
    }
    const composed = 'The system shall report 日本 each fault within one second.';
    for (const name of ['Ada', 'Grace']) {
      await expect.poll(() => sentenceText(name)).toBe(composed);
      await expect(sentence(name).locator('strong').first()).toHaveText('shall report ');
    }
  });
});

const reader = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const roomLog = (page: Page) => page.getByRole('region', { name: 'Room log' });
const margin = (page: Page, name: string) =>
  reader(page, name).getByRole('list', { name: 'Comments' });
const right = (page: Page, name: string, label: string) =>
  reader(page, name).getByRole('checkbox', { name: label, exact: true });
// A reader's editing mode in their status bar.
const modeItem = (page: Page, name: string) =>
  reader(page, name).locator('.de-document-editor__status-item[data-status="mode"]');

test.describe('rooms lab: comments, rights and the write guard', () => {
  test('DOCE-LABS-3.13 DOCE-COMMENTS-2.20 DOCE-COLLAB-6.8 DOCE-COMMENTS-2.32 shows the room’s threads and exports them with their deleted records', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    for (const name of ['Ada', 'Grace']) {
      await expect(margin(page, name)).toContainText('Which operator?');
      await expect(margin(page, name)).toContainText('The one on shift.');
      // A deleted reply and a deleted thread are kept, and shown nowhere.
      await expect(margin(page, name)).not.toContainText('An old note.');
      await expect(margin(page, name)).not.toContainText('A thread Grace deleted.');
    }
    await reader(page, 'Ada').getByRole('button', { name: 'Export the room’s threads' }).click();
    const exported = page.getByRole('list', { name: "Ada's exported threads" });
    await expect(exported).toContainText('c0ffee01: open (3 comments, 1 deleted)');
    await expect(exported).toContainText('c0ffee02: open, by drafting-assistant (1 comments)');
    await expect(exported).toContainText('c0ffee03: deleted, deleted by grace (1 comments)');
  });

  test('DOCE-COLLAB-7.6 DOCE-COMMENTS-1.14 keeps a writer who types before and inside another person’s thread connected, the thread following the text', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    const alarm = (name: string) =>
      editor(page, name).locator('p', { hasText: 'acknowledges each alarm' });
    await expect(
      page
        .getByRole('region', { name: 'Ada', exact: true })
        .getByRole('list', { name: 'Comments' }),
    ).toContainText('Which operator?');
    await expect(editorRoot(page, 'Ada')).toHaveAttribute('data-layout-state', 'settled');
    // Ada types before Grace's thread on "operator", then inside it.
    await alarm('Ada').scrollIntoViewIfNeeded();
    const box = await alarm('Ada').boundingBox();
    if (!box) throw new Error('The paragraph is not shown.');
    await page.mouse.click(box.x + 1, box.y + box.height / 2);
    await page.keyboard.press('Home');
    await page.keyboard.type('Now ');
    const exported = reader(page, 'Grace').getByRole('list', { name: "Grace's exported threads" });
    const exportGrace = async () => {
      await reader(page, 'Grace')
        .getByRole('button', { name: 'Export the room’s threads' })
        .click();
      return exported.innerText();
    };
    // Once Ada pauses, her editor moves the stored target of Grace's thread.
    await expect
      .poll(exportGrace)
      .toContain('c0ffee01: open (3 comments, 1 deleted), on “operator” at 8');
    // Inside the thread's text: the export took the focus, so Ada clicks into the line again and
    // walks into the word.
    // The thread's text in a reader's editor, without the other people's caret labels.
    const anchorText = (name: string) =>
      alarm(name)
        .locator('mark[data-comment-id="c0ffee01"]')
        .evaluateAll((marks) =>
          marks
            .map((mark) => {
              const copy = mark.cloneNode(true);
              if (!(copy instanceof HTMLElement))
                throw new TypeError('A copy of an element is an element.');
              for (const caret of copy.querySelectorAll('.de-presence-caret')) caret.remove();
              return copy.textContent;
            })
            .join(''),
        );
    const lineText = (name: string) =>
      alarm(name).evaluate((element) => {
        const copy = element.cloneNode(true);
        if (!(copy instanceof HTMLElement))
          throw new TypeError('A copy of an element is an element.');
        for (const caret of copy.querySelectorAll('.de-presence-caret')) caret.remove();
        return copy.textContent;
      });
    // The export list grew meanwhile and may have moved the line, so it is found again.
    await alarm('Ada').scrollIntoViewIfNeeded();
    const line = await alarm('Ada').boundingBox();
    if (!line) throw new Error('The paragraph is not shown.');
    await page.mouse.click(line.x + 1, line.y + line.height / 2);
    await expect(editor(page, 'Ada')).toBeFocused();
    await page.keyboard.press('Home');
    for (const _ of 'Now The op') await page.keyboard.press('ArrowRight');
    await page.keyboard.type('X');
    await expect.poll(() => anchorText('Ada')).toBe('opXerator');
    await expect.poll(exportGrace).toContain('on “opXerator” at 8');
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
    for (const name of ['Ada', 'Grace']) {
      await expect(page.getByLabel(`${name}'s connection`)).toHaveText('synced');
      await expect.poll(() => lineText(name)).toBe('Now The opXerator acknowledges each alarm.');
      await expect.poll(() => anchorText(name)).toBe('opXerator');
    }
  });

  test('DOCE-COMMENTS-2.27 DOCE-COMMENTS-2.39 DOCE-COLLAB-6.7 takes an assistant’s thread only from a writer granted the label', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await right(page, 'Grace', 'label an assistant').check();
    await reader(page, 'Grace')
      .getByRole('button', { name: 'Start a thread as the assistant' })
      .click();
    await reader(page, 'Ada').getByRole('button', { name: 'Export the room’s threads' }).click();
    await expect(page.getByRole('list', { name: "Ada's exported threads" })).toContainText(
      /: open, by drafting-assistant \(1 comments\)[\s\S]*: open, by drafting-assistant/,
    );
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
    // Ada is not granted the label: her comment store, which follows her rights, makes no such
    // thread (DOCE-COMMENTS-2.39), so nothing reaches the room.
    const assistant = reader(page, 'Ada').getByRole('button', {
      name: 'Start a thread as the assistant',
    });
    await assistant.click();
    await expect(page.getByLabel("Ada's connection")).toHaveText('synced');
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
    // Once her editor no longer follows the rights, the guard refuses her thread and cuts her off.
    await right(page, 'Ada', 'The editor follows the rights').uncheck();
    await assistant.click();
    await expect(roomLog(page)).toContainText(
      'ada: A connection sent a change its access does not allow.',
    );
    await expect(page.getByLabel("Ada's connection")).toHaveText('refused');
    await expect(page.getByLabel("Grace's connection")).toHaveText('synced');
  });

  test('DOCE-SESSION-1.4 DOCE-HOST-1.16 DOCE-COLLAB-6.6 DOCE-COLLAB-6.7 DOCE-SESSION-3.12 follows the room’s rights live, refuses a writer past them, and lets them back in', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await expect(modeItem(page, 'Grace')).toHaveText('Editing');
    for (const label of ['edit', 'suggest', 'decide']) await right(page, 'Grace', label).uncheck();
    await expect(modeItem(page, 'Grace')).toHaveText('Commenting');
    await right(page, 'Grace', 'suggest').check();
    await expect(modeItem(page, 'Grace')).toHaveText('Suggesting');
    // The editor no longer follows the rights: Grace types as an editor, and the guard refuses it.
    await right(page, 'Grace', 'The editor follows the rights').uncheck();
    await expect(modeItem(page, 'Grace')).toHaveText('Editing');
    await typeAtEnd(page, 'Grace', ' Refused.');
    await expect(roomLog(page)).toContainText(
      'grace: A connection sent a change its access does not allow.',
    );
    await expect(page.getByLabel("Grace's connection")).toHaveText('refused');
    await expect.poll(() => textOf(page, 'Ada')).toBe(SENTENCE);
    // Retry opens the room again on a new connection, showing what the room holds
    // (DOCE-SESSION-3.12).
    await right(page, 'Grace', 'The editor follows the rights').check();
    await page
      .getByRole('region', { name: 'Grace', exact: true })
      .getByRole('button', { name: 'Retry' })
      .click();
    await expect(roomLog(page)).toContainText(
      'Grace opened the room again after a refusal (unauthorized-write): the editor reloaded.',
    );
    await expect(page.getByLabel("Grace's connection")).toHaveText('synced');
    await expect.poll(() => textOf(page, 'Grace')).toBe(SENTENCE);
  });

  test('DOCE-COLLAB-6.7 DOCE-PAGINATION-7.26 DOCE-SESSION-1.6 DOCE-TEMPLATES-8.3 keeps a suggester who types connected and in sync', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    for (const label of ['edit', 'decide']) await right(page, 'Grace', label).uncheck();
    await expect(modeItem(page, 'Grace')).toHaveText('Suggesting');
    // Each key reaches the room as one change that already carries the suggestion and its
    // author, which the guard lets a suggester make.
    // A typed token would become a variable, which no suggestion holds: it stays as typed text.
    await typeAtEnd(page, 'Grace', ' and logs it in {{document.name}}');
    await expect.poll(() => textOf(page, 'Grace')).toContain('and logs it in {{document.name}}');
    await expect.poll(() => textOf(page, 'Ada')).toBe(await textOf(page, 'Grace'));
    await expect(roomLog(page)).not.toContainText('grace: A connection sent a change');
    for (const name of ['Ada', 'Grace'])
      await expect(page.getByLabel(`${name}'s connection`)).toHaveText('synced');
  });

  test('DOCE-COLLAB-6.2 DOCE-SECTIONS-1.2 keeps a writer who never had edit rights connected when they open the room first', async ({
    page,
  }) => {
    await page.goto('session-room.html?suggester-first');
    await waitForLab(page);
    await expect(modeItem(page, 'Grace')).toHaveText('Suggesting');
    await expect(page.getByLabel("Grace's connection")).toHaveText('synced');
    await typeAtEnd(page, 'Grace', ' Suggested.');
    await expect.poll(() => textOf(page, 'Grace')).toContain('Suggested.');
    await expect(page.getByLabel("Grace's connection")).toHaveText('synced');
    await page.getByRole('button', { name: 'Open Ada’s document' }).click();
    await expect(page.getByLabel("Ada's connection")).toHaveText('synced');
    await expect.poll(() => textOf(page, 'Ada')).toBe(await textOf(page, 'Grace'));
    await expect(roomLog(page)).not.toContainText('grace: A connection sent a change');
    await expect(page.getByLabel("Grace's connection")).toHaveText('synced');
  });

  test('DOCE-COLLAB-7.4 DOCE-SESSION-3.11 reloads a writer whose change does not merge, keeping them connected', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await page
      .getByRole('button', { name: 'Move a table cell’s paragraph out from both sides' })
      .click();
    await expect(roomLog(page)).toContainText(
      'grace: A connection sent a change that does not merge with the room.',
    );
    await expect(roomLog(page)).toContainText(
      "Grace's change was refused for its merge (conflict): the editor reloaded.",
    );
    for (const name of ['Ada', 'Grace']) {
      await expect(editor(page, name).locator('td p')).toHaveText(['Reset the panel']);
      await expect(page.getByLabel(`${name}'s connection`)).toHaveText('synced');
    }
    await typeAtEnd(page, 'Grace', ' Kept.');
    await expect.poll(() => textOf(page, 'Ada')).toBe(`${SENTENCE} Kept.`);
  });

  test('DOCE-COLLAB-4.10 deletes a list both writers emptied at once, and nothing is refused', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await page.getByRole('button', { name: 'Delete both list items at once' }).click();
    for (const name of ['Ada', 'Grace']) {
      await expect(editor(page, name).locator('ul')).toHaveCount(0);
      await expect(page.getByLabel(`${name}'s connection`)).toHaveText('synced');
    }
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
    await typeAtEnd(page, 'Grace', ' Kept.');
    await expect.poll(() => textOf(page, 'Ada')).toBe(`${SENTENCE} Kept.`);
  });

  test('DOCE-COLLAB-7.5 refuses a block sent with another block’s id as a conflict', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await page.getByRole('button', { name: 'Ada sends a block with another block’s id' }).click();
    await expect(roomLog(page)).toContainText(
      "Ada's change was refused for its merge (conflict): the editor reloaded.",
    );
    for (const name of ['Ada', 'Grace'])
      await expect(editor(page, name).locator('p', { hasText: 'report each fault' })).toHaveCount(
        1,
      );
    await expect(page.getByLabel("Ada's connection")).toHaveText('synced');
  });

  test('DOCE-COLLAB-7.3 repairs the guard after a failed self-check, and the room goes on', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await page.getByRole('button', { name: 'Break the guard’s next self-check' }).click();
    await typeAtEnd(page, 'Ada', ' Once.');
    await expect(roomLog(page)).toContainText('The guard was repaired from the room (reading).');
    await typeAtEnd(page, 'Ada', ' Twice.');
    await expect.poll(() => textOf(page, 'Grace')).toBe(`${SENTENCE} Once. Twice.`);
  });

  test('DOCE-COLLAB-4.7 locks both editors once the room holds a block they cannot read', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await page.getByRole('button', { name: 'Write a block the editors cannot read' }).click();
    await expect(status(page, 'Ada')).toHaveText('ready · error · unavailable');
    await expect(status(page, 'Grace')).toHaveText('ready · error · unavailable');
    await expect(modeItem(page, 'Ada')).toHaveText('Reading');
  });

  test('DOCE-COLLAB-1.6 DOCE-HOST-1.20 shows a reader whose page is hidden as away', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await paragraph(page, 'Ada').click();
    const caret = editor(page, 'Grace').locator('.de-presence-caret[data-presence-peer="ada"]');
    await expect(caret).toBeVisible();
    await expect(caret).not.toHaveAttribute('data-presence-status');
    await reader(page, 'Ada').getByRole('button', { name: 'Hide page' }).click();
    await expect(caret).toHaveAttribute('data-presence-status', 'away');
    await reader(page, 'Ada').getByRole('button', { name: 'Show page' }).click();
    await expect(caret).not.toHaveAttribute('data-presence-status');
  });

  test('DOCE-SUGGESTIONS-2.7 credits an assistant’s accepted words to the writer who accepts them', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    const words = editor(page, 'Grace').locator('ins', { hasText: 'with their time' });
    await words.click();
    await page.keyboard.press('Shift+F10');
    await page
      .getByRole('menu')
      .last()
      .getByRole('menuitem', { name: 'Accept suggestion' })
      .click();
    // Marked as Grace's, and still as generated (the caret Ada sees there splits its text).
    for (const name of ['Grace', 'Ada'])
      await expect(
        editor(page, name).locator('span[data-au="grace"][data-ai="lab-session"]'),
      ).toHaveCount(1);
    await expect(editor(page, 'Grace').locator('ins')).toHaveCount(0);
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
  });

  test('DOCE-COMMENTS-2.40 takes a held Reject on a suggestion card below the active thread', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    const region = page.getByRole('region', { name: 'Ada', exact: true });
    const comments = region.getByRole('list', { name: 'Comments' });
    await expect(comments).toContainText('Which operator?');
    await expect(editorRoot(page, 'Ada')).toHaveAttribute('data-layout-state', 'settled');
    await editor(page, 'Ada').locator('mark[data-comment-id]', { hasText: 'operator' }).click();
    const thread = comments.locator(':scope > [role="listitem"]', { hasText: 'Which operator?' });
    await expect(thread.getByRole('textbox', { name: 'Reply' })).toBeVisible();
    const suggestion = comments.locator(':scope > [role="listitem"]', {
      hasText: 'with their time',
    });
    await holdPress(page, suggestion.getByRole('button', { name: 'Reject' }));
    for (const name of ['Ada', 'Grace'])
      await expect(editor(page, name).locator('ins', { hasText: 'with their time' })).toHaveCount(
        0,
      );
    await expect(roomLog(page)).toContainText('Nothing refused yet.');
  });

  test('DOCE-COLLAB-7.1 keeps two fields of one room apart', async ({ lab, page }) => {
    await lab.open('session-room');
    const field = (name: string, which: string) =>
      page.getByRole('textbox', { name: `${name}'s ${which}` });
    await field('Ada', 'summary').locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Typed.');
    await expect(field('Grace', 'summary')).toContainText('A short summary of the change. Typed.');
    await expect(field('Grace', 'notes')).toHaveText('Notes for the people who review it.');
  });
});
