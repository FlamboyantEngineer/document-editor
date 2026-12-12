import type { CDPSession, Locator, Page } from '@playwright/test';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { expect, test, waitForLab } from './fixtures.js';

// Composition with an input method in the suggestions lab (DOCE-SUGGESTIONS-3.9): what an input
// method composes over a selection, or at a caret, ends as typing the same text there does. The
// steps go through the DevTools protocol as a browser receives them from an input method: the key
// it takes first (`Process`, or `Dead` for a dead key's accent), each composition step, then the
// committed text, or an empty step that cancels.

// The first writer's editor: the lab's only one, or Ada's in the room lab.
const editor = (page: Page): Locator =>
  page.locator('.de-document-editor__content.ProseMirror:has(h1)').first();

// The document's text blocks as they read, each suggested run as `[i:Writer:text]` or
// `[d:Writer:text]`, without suggestion ids, which every suggestion draws afresh.
const readSuggested = (page: Page) =>
  editor(page).evaluate((root) => {
    // An editor's root element holds its view's description, and with it the document.
    const doc = (root as Element & { pmViewDesc?: { node?: ProseMirrorNode } }).pmViewDesc?.node;
    const blocks: string[] = [];
    doc?.descendants((node) => {
      if (!node.isTextblock) return true;
      let read = '';
      node.forEach((child) => {
        const kinds = child.marks
          .filter((mark) => mark.type.name === 'insertion' || mark.type.name === 'deletion')
          .map((mark) => `${mark.type.name[0]}:${String(mark.attrs.dataAuthor)}`);
        const text = child.text ?? `<${child.type.name}>`;
        read += kinds.length ? `[${kinds.join(',')}:${text}]` : text;
      });
      blocks.push(read);
      return false;
    });
    return blocks.join('\n');
  });

// Puts the caret before the first occurrence of a text in the document, or in its elements a
// selector matches, and waits until the page shows it there; with Shift, extends the selection.
async function caretBefore(
  page: Page,
  text: string,
  { shift = false, within = '' }: { shift?: boolean; within?: string } = {},
) {
  const point = await editor(page).evaluate(
    (root, [value, inside]) => {
      const scopes = inside ? [...root.querySelectorAll(inside)] : [root];
      const nodes = scopes.flatMap((scope) => {
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        const found: Node[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(node);
        return found;
      });
      for (const node of nodes) {
        const at = node.textContent?.indexOf(value) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2 };
      }
      throw new Error(`no ${value} in the document`);
    },
    [text, within] as const,
  );
  if (shift) {
    await page.keyboard.down('Shift');
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up('Shift');
    await expect.poll(() => page.evaluate(() => getSelection()?.isCollapsed)).toBe(false);
    return;
  }
  // The caret the page shows, as its node's text and offset.
  const caret = () =>
    page.evaluate(() => {
      const selection = getSelection();
      if (!selection?.isCollapsed) return null;
      return `${selection.anchorNode?.textContent ?? ''}@${String(selection.anchorOffset)}`;
    });
  const before = await caret();
  await page.mouse.click(point.x, point.y);
  await expect.poll(caret).not.toBe(before);
  await expect.poll(caret).not.toBeNull();
}

// Selects `length` characters from the start of a text.
async function selectFrom(page: Page, text: string, length: number) {
  await caretBefore(page, text);
  for (let step = 0; step < length; step += 1) await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toBe(text.slice(0, length));
}

interface Composition {
  /** The key the input method sends before it composes. */
  readonly key?: 'Process' | 'Dead' | null;
  readonly steps: readonly string[];
  /** The committed text, or null for a cancelled composition. */
  readonly commit: string | null;
}

async function compose(cdp: CDPSession, { key = 'Process', steps, commit }: Composition) {
  if (key) {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key,
      windowsVirtualKeyCode: key === 'Dead' ? 222 : 229,
    });
  }
  for (const text of steps) {
    await cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }
  if (commit === null) {
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  } else {
    await cdp.send('Input.insertText', { text: commit });
  }
}

// The document after composing at a place, and after typing the committed text at the same place
// (pressing Delete for a cancelled composition, which leaves the selection deleted).
async function composedAndTyped(
  page: Page,
  open: () => Promise<void>,
  place: () => Promise<void>,
  composition: Composition,
) {
  await open();
  await place();
  const cdp = await page.context().newCDPSession(page);
  await compose(cdp, composition);
  await cdp.detach();
  // The composition has ended once the committed text, or the deletion, reads in the document.
  const composed = await readSettled(page);
  await open();
  await place();
  if (composition.commit === null) await page.keyboard.press('Delete');
  else await page.keyboard.insertText(composition.commit);
  return { composed, typed: await readSettled(page) };
}

// The document once two readings a moment apart agree.
async function readSettled(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = await readSuggested(page);
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return last;
}

const SENTENCE = 'shall';
const JAPANESE = { steps: ['に', 'にほ', 'にほん'], commit: '日本' } as const;

test.describe('composition while suggesting', () => {
  const cases: readonly (readonly [string, () => Composition, (page: Page) => Promise<void>])[] = [
    ['a word, three steps', () => JAPANESE, (page) => selectFrom(page, SENTENCE, 5)],
    [
      'a word without a preliminary key',
      () => ({ ...JAPANESE, key: null }),
      (page) => selectFrom(page, SENTENCE, 5),
    ],
    [
      'a word, Latin then kana',
      () => ({ steps: ['k', 'か', 'かん'], commit: '漢' }),
      (page) => selectFrom(page, SENTENCE, 5),
    ],
    [
      'a word, cancelled',
      () => ({ steps: ['に', 'にほ'], commit: null }),
      (page) => selectFrom(page, SENTENCE, 5),
    ],
    [
      'a word without a preliminary key, cancelled',
      () => ({ key: null, steps: ['に', 'にほ'], commit: null }),
      (page) => selectFrom(page, SENTENCE, 5),
    ],
    [
      'two letters',
      () => ({ steps: ['に', 'にほん'], commit: '日本' }),
      (page) => selectFrom(page, SENTENCE, 2),
    ],
    [
      'a selection across two paragraphs',
      () => JAPANESE,
      async (page) => {
        await caretBefore(page, 'each fault');
        await caretBefore(page, 'operator', { shift: true });
      },
    ],
    [
      "a dead key's accent",
      () => ({ key: 'Dead', steps: ['´'], commit: 'é' }),
      (page) => selectFrom(page, SENTENCE, 5),
    ],
    ['a caret', () => JAPANESE, (page) => caretBefore(page, SENTENCE)],
    [
      "a caret inside another writer's insertion",
      () => JAPANESE,
      (page) => caretBefore(page, 'ach', { within: 'ins' }),
    ],
    [
      "a caret beside another writer's suggestion",
      () => JAPANESE,
      (page) => caretBefore(page, ' report for'),
    ],
  ];
  for (const [name, composition, place] of cases) {
    test(`DOCE-SUGGESTIONS-3.9 ends composing over ${name} as typing there does`, async ({
      lab,
      page,
    }) => {
      const { composed, typed } = await composedAndTyped(
        page,
        () => lab.open('suggestions'),
        () => place(page),
        composition(),
      );
      expect(composed).toBe(typed);
      const { commit } = composition();
      if (commit) expect(composed).toContain(commit);
    });
  }

  test('DOCE-SUGGESTIONS-3.9 one undo restores the selection replaced by composition', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await selectFrom(page, SENTENCE, 5);
    const before = await readSuggested(page);
    const cdp = await page.context().newCDPSession(page);
    await compose(cdp, JAPANESE);
    await cdp.detach();
    const composed = await readSettled(page);
    expect(composed).toContain('日本');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => readSuggested(page)).toBe(before);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(SENTENCE);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => readSuggested(page)).toBe(composed);
  });

  test('DOCE-SUGGESTIONS-3.9 DOCE-COLLAB-4.16 ends composing over a selection in a room as typing there does, for both writers', async ({
    lab,
    page,
  }) => {
    const open = async () => {
      await lab.open('collab-room');
      await page.getByLabel('Ada suggests').check();
    };
    const { composed, typed } = await composedAndTyped(
      page,
      open,
      () => selectFrom(page, 'requirement', 11),
      JAPANESE,
    );
    expect(composed).toBe(typed);
    expect(composed).toContain('日本');
    const grace = page.locator('.de-document-editor__content.ProseMirror:has(h1)').nth(1);
    await expect(grace).toContainText('日本');
  });
});

test.describe('composition in a room that holds a placement record', () => {
  // Another writer's row move reaches the composing writer while the composition holds it back
  // (`holdDuringGestures`); the composition and the move each land once, for both writers and the
  // room (DOCE-COLLAB-4.9).
  test('DOCE-COLLAB-4.9 DOCE-COLLAB-4.16 keeps a composition and a row move made while it was held, once each', async ({
    page,
  }) => {
    await page.goto('collab-room.html?document=placement');
    await waitForLab(page);
    for (const name of ['Ada', 'Grace'])
      await expect(page.getByLabel(`${name}'s status`)).toHaveText(/^ready · /);
    const texts = () =>
      page.evaluate(() => ['Ada', 'Grace'].map((name) => window.collabRoom.canonicalText(name)));
    expect(await page.evaluate(() => window.collabRoom.moveRow('Ada'))).toBe(true);
    await expect.poll(async () => new Set(await texts()).size).toBe(1);
    const [moved] = await texts();
    await page.evaluate(() => {
      // The caption, then the cells: the first cell of the row the move left first.
      const cell = window.collabRoom.textRanges('Grace')[1];
      if (!cell) throw new Error('Missing the first cell.');
      window.collabRoom.select('Grace', cell[0], cell[0]);
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Process',
      windowsVirtualKeyCode: 229,
    });
    for (const text of JAPANESE.steps)
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    // The other writer moves a row again while the composition holds that change back.
    expect(await page.evaluate(() => window.collabRoom.moveRow('Ada'))).toBe(true);
    await cdp.send('Input.insertText', { text: JAPANESE.commit });
    await cdp.detach();
    await expect
      .poll(async () => {
        const [ada, grace] = await texts();
        return ada === grace && ada !== moved && (ada?.split(JAPANESE.commit).length ?? 0) === 2;
      })
      .toBe(true);
    // The second move takes the row the composition is in from first to last.
    expect(moved).toBe('redbluelowhighonetwo');
    expect(await texts()).toEqual(Array(2).fill(`lowhighonetwo${JAPANESE.commit}redblue`));
    const late = await page.evaluate(() => window.collabRoom.lateDocument());
    expect(JSON.stringify(late)).toContain(JAPANESE.commit);
  });
});
