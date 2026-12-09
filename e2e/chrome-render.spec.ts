import { appendFileSync } from 'node:fs';
import {
  caretAtEnd,
  type ChromeRenders,
  measureChromeRenders,
  openCounted,
  SIZE,
} from './budgets.js';
import { expect, test } from './fixtures.js';

declare global {
  interface Window {
    anchorReads: { outside: number; inside: number; idle: number };
    inIdleCallback: boolean;
    firstChildReads: { reads: number };
  }
}

// React's work per key around the pages (specs/LABS.md DOCE-LABS-2.8), counted, not timed, so it
// holds on any machine: on the scale lab's 300 pages with its toolbar and status bar, and with a
// host's chrome (menubar, find bar, two side panels). The ceilings are the counts `dev` measured;
// each change that lowers a count lowers its ceiling in the same pull request.

test.describe.configure({ timeout: 240_000 });

/**
 * The most commits, components drawn and context values changed per letter typed in a word. Set on
 * 29 November 2026 on `dev` with each key settled before the next (stress 5.1 to
 * 5.2 commits, 181.25 to 181.95 drawn, 30.65 contexts; host 8.05 to 8.15, 1079.7 to 1082.1, 230.15
 * to 231.6, of thirteen runs), with room for about two more commits over the twenty keys than the
 * highest, as one now and then adds 29 context values and 48 components on the host's chrome.
 * Lowered for the host's chrome with ui-components at 00556bf, whose scroll frame and tab lists
 * commit nothing more for unchanged content (host 6.1 to 6.15 commits, 986.25 drawn, 222.8
 * contexts, of six runs; stress unchanged at 5.05 to 5.2, 181.25 to 181.95, 30.65).
 * The editor's store (DOCE-EDITOR-4.20) then lowered them (three runs): stress 5.1 to 5.2 commits,
 * 181.25 to 181.95 drawn, 26.65 contexts; host 6.1 to 6.15, 903.85 to 906.25, 187.65 to 189.1.
 * The status bar's parts and the banners selecting what they show (DOCE-EDITOR-5.1) then lowered
 * the components drawn (three runs): stress 172.25 to 172.6, host 894.85; commits and contexts
 * unchanged, as the parts drew in the toolbar's commit.
 * The toolbar, menubar, find bar and selection toolbar reading their parts (DOCE-EDITOR-1.7) then
 * lowered them (three runs): stress 5.05 to 5.1 commits, 78.3 to 78.6 drawn, 2.65 contexts; host
 * 6.05, 732.9, 105.65.
 * The editor drawing the document alone, with the lab's props kept the same from one state to the
 * next (DOCE-EDITOR-1.7), then lowered them (three runs): stress 2.1 commits, 17.1 drawn, 2.65
 * contexts; host 4.05 to 4.1, 663.5 to 663.85, 105.65.
 * The comments margin keeping its cards' renderer and their anchors' annotations, and the comments
 * panel reading its parts (DOCE-COMMENTS-3.7), then lowered them (three runs): host 3.6 commits,
 * 606.5 to 606.85 drawn, 79.65 contexts; stress unchanged. Beside 500 comment threads no card's
 * entry draws for a letter that moves no anchor: 2.2 commits, 33.8 drawn, 2.75 contexts, where it
 * drew all 500 entries before.
 * The side panels drawing only what the host gives anew and their panes only what they show
 * (DOCE-EDITOR-8.5) then lowered the host's chrome (three runs): 2.2 commits, 33.85 drawn, 2.65
 * contexts; stress and review unchanged.
 * Layouts and the pages' own states committing nothing in React (DOCE-EDITOR-1.7) then lowered them
 * (three runs): stress 1.1 commits, 10.1 drawn, 1.65 contexts; host 1.6 to 1.65, 18.5 to 18.85,
 * 1.65; review 1.7, 18.95, 1.75. A key whose settling stalls past the proofing check's 500 ms
 * lets that check land in the count, on dev before this too (review 1.95, 22.85, 2.5 once in five).
 * Holding the editor's pause timers out of the counts (`holdPausesWhileCounting`) made them steady:
 * the same in 22 runs, alone, under a fourfold CPU throttle and on four workers.
 * The comments margin reading the document from the editor's store, with the document drawn into
 * it from the body (DOCE-COMMENTS-3.7), then lowered them (three runs): host 1.1 commits, 13.25
 * drawn, 1.65 contexts; review 1.2, 13.7, 1.75; stress unchanged.
 * The document handed to the surface as a child, not through a context whose value changed with
 * each state (DOCE-EDITOR-1.7), then took the per-key context away (three runs): stress 1.1
 * commits, 13.25 drawn, 0.6 contexts; host 1.1, 16.4, 0.6; review 1.2, 16.85, 0.7. The few
 * components between the editor and the document now draw for a state (13.25 drawn against
 * 10.1 on stress); the contexts left are a toolbar button's tooltip drawn once in the twenty keys.
 * The document's nodes the selectors visit per letter were then held too (`installSelectorVisits`),
 * at what dev read on 30 November 2026 at e4670dc, the same in every run: stress 8,899, host 26,820,
 * review 18,245, of a document of 10,425 nodes. Each key walks most of the document in a selector
 * or two; the host's chrome walks it about two and a half times (the suggestions' authors, the
 * contributors and the outline). The list buttons' check, kept while only a block's text changes
 * (DOCE-EDITOR-4.1), then lowered them (three runs, the same in each): stress 49, host 17,970,
 * review 9,395. The contributors and the outline then read a new document from its version
 * before, only the children it changed (DOCE-COLLAB-3.4, DOCE-OUTLINE-1.5), three runs the same:
 * host 8,899; stress and review unchanged. What the host's chrome walks beyond stress is now the
 * suggestions' authors alone. The suggestions' index then read a new document from its version
 * before too, keeping each node's parts (DOCE-COMMENTS-3.7), three runs the same: stress 49, host
 * 53, review 49.
 * They hold for the labs as CI builds them: the readable build (`build-labs.mjs --profile`) draws
 * more (stress about 191, host about 1225), so readings are compared build with build.
 */
const CEILINGS = {
  stress: { commits: 1.25, drawn: 15, contexts: 1, visited: 100 },
  host: { commits: 1.25, drawn: 18, contexts: 1, visited: 100 },
  review: { commits: 1.35, drawn: 19, contexts: 1, visited: 100 },
} as const;

function record(variant: string, name: string, renders: ChromeRenders) {
  const top = renders.byName
    .slice(0, 8)
    .map(([component, count]) => `${component} ${String(count)}`)
    .join(', ');
  const reading = `${String(renders.commits)} commits, ${String(renders.drawn)} drawn, ${String(renders.contexts)} contexts, ${String(renders.visited)} nodes visited by selectors in ${String(renders.passes)} store states per key (${top})`;
  test.info().annotations.push({ type: name, description: reading });
  // On CI, into the file each labs job prints as its last step, where the log's tail shows them.
  const readings = process.env.TIMING_READINGS;
  if (readings) appendFileSync(readings, `DOCE-LABS-2.8 ${variant}, ${name}: ${reading}\n`);
}

const NAMES = {
  stress: 'the toolbar and status bar',
  host: "the host's chrome",
  review: '500 comment threads in the margin',
} as const;

for (const [variant, chrome, size] of [
  ['stress', undefined, SIZE.pages300],
  ['host', 'host', SIZE.pages300],
  ['review', undefined, SIZE.review300],
] as const) {
  test(`DOCE-LABS-2.8 counts React's work per key on 300 pages with ${NAMES[variant]}`, async ({
    lab,
    page,
  }) => {
    const { letters, wordEnd, pageAdded, inHeading } = await measureChromeRenders(
      lab,
      page,
      size,
      chrome,
    );
    record(variant, 'letter inside a word', letters);
    record(variant, 'space ending a word (recorded)', wordEnd);
    record(variant, 'Enter adding a page (recorded)', pageAdded);
    record(variant, 'letter in a heading (recorded)', inHeading);
    const ceiling = CEILINGS[variant];
    expect(letters.commits, 'commits per letter').toBeLessThanOrEqual(ceiling.commits);
    expect(letters.drawn, 'components drawn per letter').toBeLessThanOrEqual(ceiling.drawn);
    expect(letters.contexts, 'context values changed per letter').toBeLessThanOrEqual(
      ceiling.contexts,
    );
    expect(letters.visited, 'document nodes the selectors visited per letter').toBeLessThanOrEqual(
      ceiling.visited,
    );
  });
}

test('DOCE-LABS-2.8 holds the pause timers that fall due in a count until it stops', async ({
  lab,
  page,
}) => {
  await openCounted(lab, page, SIZE.pages5);
  const ran = await page.evaluate(async () => {
    const order: string[] = [];
    window.commitCounter?.start();
    setTimeout(() => order.push('pause'), 500);
    const dropped = setTimeout(() => order.push('dropped'), 500);
    setTimeout(() => order.push('short'), 100);
    // Waits in steps shorter than a pause, which the hold leaves alone.
    for (let step = 0; step < 7; step += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
    }
    // Due, but held: a timer cleared while it waits never runs.
    clearTimeout(dropped);
    order.push('stop');
    window.commitCounter?.stop();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    return order;
  });
  expect(ran).toEqual(['short', 'stop', 'pause']);
});

test('DOCE-COMMENTS-3.7 measures no anchor outside the block a letter is typed in, beside 500 threads', async ({
  lab,
  page,
}) => {
  // The anchors the margin placed on far pages when the document opened are measured while the
  // browser is idle (DOCE-COMMENTS-3.11), whenever it is: those reads are counted apart.
  await page.addInitScript(() => {
    const request = window.requestIdleCallback.bind(window);
    window.requestIdleCallback = (callback, options) =>
      request((deadline) => {
        window.inIdleCallback = true;
        try {
          callback(deadline);
        } finally {
          window.inIdleCallback = false;
        }
      }, options);
  });
  await openCounted(lab, page, SIZE.review300);
  await caretAtEnd(page, 3);
  await page.keyboard.press('ArrowLeft');
  // Each anchor measured is a marking element read for its line boxes, counted outside the block
  // the caret is in.
  await page.evaluate(() => {
    const counted = { outside: 0, inside: 0, idle: 0 };
    Object.assign(window, { anchorReads: counted });
    const read = Element.prototype.getClientRects;
    const marking = 'mark[data-comment-id], ins[data-id], del[data-id], [data-suggestion-split-id]';
    Element.prototype.getClientRects = function (this: Element) {
      if (this.matches(marking)) {
        const node = getSelection()?.anchorNode ?? null;
        const typed = (node instanceof Element ? node : node?.parentElement)?.closest(
          '.pm-page-content > *',
        );
        if (window.inIdleCallback) counted.idle += 1;
        else if (typed?.contains(this)) counted.inside += 1;
        else counted.outside += 1;
      }
      return read.call(this);
    };
  });
  const height = () =>
    page.evaluate(() => {
      const node = getSelection()?.anchorNode ?? null;
      const block = (node instanceof Element ? node : node?.parentElement)?.closest(
        '.pm-page-content > *',
      );
      return block?.getBoundingClientRect().height ?? 0;
    });
  const heights = [await height()];
  // A letter typed and taken back, five times: ten keys that change no line, as most letters do.
  for (const key of [
    'x',
    'Backspace',
    'x',
    'Backspace',
    'x',
    'Backspace',
    'x',
    'Backspace',
    'x',
    'Backspace',
  ]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(100);
    heights.push(await height());
  }
  const reads = await page.evaluate(() => window.anchorReads);
  test.info().annotations.push({
    type: 'anchors read over 10 letters',
    description: `${String(reads.outside)} outside the typed block, ${String(reads.inside)} inside, ${String(reads.idle)} while idle`,
  });
  expect(new Set(heights).size, 'the block keeps its lines').toBe(1);
  // Every anchor was read again for each key before (500 a key).
  expect(reads.outside).toBe(0);
});

test("DOCE-EDITOR-1.10 reads none of the document's nodes in a commit while the document has focus", async ({
  lab,
  page,
}) => {
  await openCounted(lab, page, SIZE.pages24, 'host');
  await caretAtEnd(page, 3);
  const reads = await page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused?.closest('.de-document-editor__content')) return null;
    const read = Object.getOwnPropertyDescriptor(Node.prototype, 'firstChild')?.get;
    const counted = { reads: 0 };
    Object.defineProperty(focused, 'firstChild', {
      configurable: true,
      get(this: Node) {
        counted.reads += 1;
        const child: unknown = read?.call(this);
        return child instanceof Node ? child : null;
      },
    });
    Object.assign(window, { firstChildReads: counted });
    window.commitCounter?.start();
    return counted.reads;
  });
  expect(reads, 'the document has focus').toBe(0);
  // Hovering a menubar menu is a commit of the chrome's own, with the document still focused.
  await page.getByRole('menubar').getByRole('menuitem').first().hover();
  await expect(page.getByRole('menubar').getByRole('menuitem').first()).toHaveAttribute(
    'data-hovered',
    'true',
  );
  const { commits, after } = await page.evaluate(() => ({
    commits: window.commitCounter?.stop().commits ?? 0,
    after: window.firstChildReads.reads,
  }));
  expect(commits).toBeGreaterThan(0);
  expect(after).toBe(0);
  await expect(page.locator('.de-document-editor__content[contenteditable="true"]')).toBeFocused();
});

test('DOCE-COMMENTS-3.9 draws no editor in any reply box beside 500 threads until one is reached', async ({
  lab,
  page,
}) => {
  await openCounted(lab, page, SIZE.review300);
  const margin = page.getByRole('list', { name: 'Comments' });
  const cards = margin.locator('.de-document-comments__card');
  expect(await cards.count()).toBeGreaterThanOrEqual(500);
  // Every card stays drawn, its reply box a plain text area, and no reply box is an editor.
  await expect(margin.locator('.ui-comment-composer[data-deferred] textarea')).toHaveCount(
    await margin.locator('.ui-comment-composer').count(),
  );
  await expect(margin.locator('.ui-message-composer')).toHaveCount(0);
  // A card shows its reply box once it is opened, as a click on its comment does.
  const first = cards.first();
  await first.scrollIntoViewIfNeeded();
  await first.getByRole('article').first().click();
  await first.getByRole('textbox', { name: 'Reply' }).click();
  // The one reached becomes the editor, with the focus; the others stay text areas.
  const editor = margin.locator('.ui-message-composer [role="textbox"]');
  await expect(editor).toHaveCount(1);
  await expect(editor).toBeFocused();
  await page.keyboard.type('Noted');
  await expect(editor).toHaveText('Noted');
});
