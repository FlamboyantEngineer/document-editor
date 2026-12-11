import type { CDPSession, Page } from '@playwright/test';
import type { RegressionDocumentName } from '../labs/src/regression/regression-documents.js';
import type { TextBlockRead } from '../labs/src/regression/regression-probe.js';
import type { DocumentFile } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';
import { reopen, selectWhenShown } from './regression-reopen.js';

// Text over a selection that runs from one block into another (DOCE-EDITING-2.16): typed on keys,
// inserted in one piece as phone keyboards and dictation send it (`Input.insertText`), or composed
// with an input method (`Input.imeSetComposition` steps, then the committed text), it gives the
// same document, and that document holds the text. The regression lab's documents hold blocks of
// every kind, split across pages too; each selection is set on the document with its pages joined.

/** How text arrives. */
type Input = 'typed' | 'inserted' | 'composed';
const INPUTS: readonly Input[] = ['typed', 'inserted', 'composed'];
const TEXT = 'QZ';

async function send(page: Page, cdp: CDPSession, input: Input) {
  if (input === 'typed') return page.keyboard.type(TEXT, { delay: 30 });
  if (input === 'inserted') return cdp.send('Input.insertText', { text: TEXT });
  for (const step of [TEXT.slice(0, 1), TEXT]) {
    await cdp.send('Input.imeSetComposition', {
      text: step,
      selectionStart: step.length,
      selectionEnd: step.length,
    });
  }
  return cdp.send('Input.insertText', { text: TEXT });
}

const blocksOf = (page: Page) => page.evaluate(() => window.regressionLab.textBlocks());

// The document's text blocks once two readings a moment apart agree.
async function settled(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await blocksOf(page));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  const blocks: TextBlockRead[] = JSON.parse(last);
  return blocks.map(({ kind, text }) => `${kind}: ${text}`);
}

async function openDocument(page: Page, name: RegressionDocumentName) {
  await page.goto(`regression.html?document=${name}`);
  await waitForLab(page);
  const stored = await page.evaluate(() => window.regressionLab.stored());
  if (!stored) throw new Error(`The regression lab shows no ${name}.`);
  return stored;
}

// Opens the stored document afresh, selects between two of its positions, and sends the text.
async function over(
  page: Page,
  cdp: CDPSession,
  { stored, from, to, input }: { stored: DocumentFile; from: number; to: number; input: Input },
) {
  await reopen(page, stored);
  await selectWhenShown(page, from, to);
  await send(page, cdp, input);
  return settled(page);
}

// Where a text is in the document's blocks, with its pages joined.
function positionOf(blocks: readonly TextBlockRead[], text: string): number {
  const block = blocks.find((each) => each.text.includes(text));
  if (!block) throw new Error(`no block holds ${text}`);
  return block.from + block.text.indexOf(text);
}

// Each pair of neighbouring kinds of text block, and over one or two blocks, of a document. A
// selection that starts or ends inside a display equation's source is left out: the equation draws
// its math, not its source, so no drag, click or key puts a selection's end there.
// Header, footer and footnote text sits outside the body, where selections from the body never reach.
const inBody = (kind: string) => !/^page_(header|footer|footnotes)>/.test(kind);

function pairsOf(blocks: readonly TextBlockRead[]) {
  const seen = new Set<string>();
  const pairs: { key: string; from: number; to: number }[] = [];
  for (const [index, first] of blocks.entries()) {
    for (const skip of [1, 2, 3]) {
      const last = blocks[index + skip];
      if (!last || first.text.length < 8 || last.text.length < 8) continue;
      if (first.kind.endsWith('math_display') || last.kind.endsWith('math_display')) continue;
      if (!inBody(first.kind) || !inBody(last.kind)) continue;
      const key = `${first.kind} -> ${last.kind} (over ${String(skip - 1)})`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ key, from: first.from + 4, to: last.from + 6 });
    }
  }
  return pairs;
}

test.describe('text over a selection between blocks', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium only');

  test('DOCE-EDITING-2.16 types over a selection that ends in the first part of a split list', async ({
    page,
    context,
  }) => {
    const stored = await openDocument(page, 'long-mixed');
    const blocks = await blocksOf(page);
    const list = blocks.find((each) => each.text.startsWith('Maps larger'));
    // The list the selection ends in stands on two pages.
    expect(list?.kind).toContain('list_item');
    const from = positionOf(blocks, 'The lighthouse lamp') + 4;
    const to = positionOf(blocks, 'Maps larger') + 6;
    const cdp = await context.newCDPSession(page);
    const results: string[][] = [];
    for (const input of INPUTS) {
      const after = await over(page, cdp, { stored, from, to, input });
      expect(after.join('\n'), input).toContain(`The ${TEXT}arger`);
      results.push(after);
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  test('DOCE-EDITING-2.10 types over a selection from a table caption over its table where the table stood', async ({
    page,
    context,
  }) => {
    const stored = await openDocument(page, 'caption-numbering');
    const blocks = await blocksOf(page);
    const at = blocks.findIndex((each) => each.kind.endsWith('table_caption'));
    const caption = blocks[at];
    const after = blocks.slice(at).find((each) => !each.kind.startsWith('table_figure'));
    if (!caption || !after) throw new Error('caption-numbering holds a captioned table');
    const cdp = await context.newCDPSession(page);
    for (const input of INPUTS) {
      const read = await over(page, cdp, {
        stored,
        from: caption.from + 3,
        to: after.from + 4,
        input,
      });
      // The caption and its table go whole; the text starts what is left of the paragraph.
      expect(read, input).toContain(`${after.kind}: ${TEXT}${after.text.slice(4)}`);
      expect(read, input).not.toContain(`${caption.kind}: ${caption.text}`);
    }
  });

  const DOCUMENTS: readonly RegressionDocumentName[] = [
    'long-mixed',
    'caption-numbering',
    'code-blocks',
  ];
  for (const name of DOCUMENTS) {
    test(`DOCE-EDITING-2.16 typed, inserted and composed text give one document over each pair of blocks of ${name}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(600_000);
      const stored = await openDocument(page, name);
      const cdp = await context.newCDPSession(page);
      const odd: string[] = [];
      for (const { key, from, to } of pairsOf(await blocksOf(page))) {
        const reads: string[] = [];
        for (const input of INPUTS) {
          const read = (await over(page, cdp, { stored, from, to, input })).join('\n');
          if (!read.includes(TEXT)) odd.push(`${key}: ${input} lost the text`);
          reads.push(read);
        }
        if (reads[1] !== reads[0]) odd.push(`${key}: inserted differs from typed`);
        if (reads[2] !== reads[0]) odd.push(`${key}: composed differs from typed`);
      }
      expect(odd).toEqual([]);
    });
  }
});
