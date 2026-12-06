import type { Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import type { DocumentFile, StoredNode, TemplateFile } from '../src/model/index.js';
import tablesTemplate from '../test/fixtures/documents/templates/regression-tables.json' with { type: 'json' };
import { isTemplateFile } from '../test/stored-files.js';
import { expect, test, waitForLab } from './fixtures.js';

// A footnote in a table's repeated header row, numbered per page (specs/PAGINATION.md
// DOCE-PAGINATION-13.11): the editor, the print drawn from the layout and the read-only viewer
// number each occurrence by its own page, and each page's marker links to that page's entry and
// back.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

const VIEWER = '.de-document-viewer';
const EDITOR = '.de-document-editor__content:not(.de-document-viewer *)';

// The regression set's tables template, with settings of a scenario's own over it.
function tablesTemplateWith(settings: Omit<TemplateFile, 'formatVersion'>): TemplateFile {
  const template = { ...tablesTemplate, ...settings };
  if (!isTemplateFile(template)) throw new TypeError(`${settings.id} is not a stored template.`);
  return template;
}

const note = (id: string, text: string): StoredNode => ({
  type: 'footnote',
  attrs: { id },
  content: [{ type: 'text', text }],
});

// A node with the notes a scenario adds: one after the long table's heading, one in its header.
function withNotes(node: StoredNode): StoredNode {
  const content = node.content?.map(withNotes);
  if (!content) return node;
  const [first] = content;
  if (node.type === 'heading' && first?.text?.startsWith('Long table'))
    return { ...node, content: [...content, note('before', 'Before the table.')] };
  if (node.type === 'paragraph' && first?.text === '#' && content.length === 1)
    return { ...node, content: [...content, note('head', 'In the header.')] };
  return { ...node, content };
}

// The long table with a note on the heading before it and one in its first header cell, under a
// template that numbers footnotes from 1 on each page.
async function openNotes(page: Page) {
  await page.goto('regression.html?document=table-long-repeated-header');
  await waitForLab(page);
  const file = await page.evaluate(() => window.regressionLab.stored());
  if (!file) throw new Error('The regression lab holds no document');
  const noted: DocumentFile = {
    ...file,
    sections: file.sections.map((section) => ({
      ...section,
      content: section.content.map(withNotes),
    })),
  };
  const template = tablesTemplateWith({
    id: 'regression-tables-page-notes',
    footnotes: { numbering: 'page' },
  });
  await page.evaluate(([each, own]) => window.regressionLab.load(each, own), [
    noted,
    template,
  ] as const);
  await waitForLab(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.regressionLab.drawAllLines(true);
    return window.stressLab.whenSettled();
  });
}

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const row = (cell: string, content: StoredNode[]): StoredNode => ({
  type: 'tableRow',
  content: [{ type: cell, content: [{ type: 'paragraph', content }] }],
});

async function openEditableNotes(page: Page) {
  await page.goto('regression.html?document=minimal-paragraph');
  await waitForLab(page);
  const header = row('tableHeader', [
    text('Heading '),
    { type: 'footnote', attrs: { id: 'head' }, content: [text('In the header.')] },
  ]);
  const body = Array.from({ length: 18 }, (_, index) =>
    row('tableCell', [text(`Row ${String(index + 1)}`)]),
  );
  const file: DocumentFile = {
    formatVersion: 1,
    sections: [{ name: 'repeated', content: [{ type: 'table', content: [header, ...body] }] }],
  };
  const template = tablesTemplateWith({
    id: 'editable-page-notes',
    page: { size: 'A7', margins: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } },
    footnotes: { numbering: 'page' },
  });
  await page.evaluate(([each, own]) => window.regressionLab.load(each, own), [
    file,
    template,
  ] as const);
}

// Each page's footnote markers' numbers, in order.
const markerNumbers = (root: string) =>
  [...document.querySelectorAll(`${root} .pm-page`)].map((sheet) =>
    [...sheet.querySelectorAll('sup.footnote-reference')].map((each) => each.textContent.trim()),
  );

test.describe('a footnote in a repeated table header', () => {
  test('DOCE-PAGINATION-13.11 is numbered by its page in the editor, the print and the viewer', async ({
    page,
  }) => {
    await openNotes(page);
    const editor = await page.evaluate(markerNumbers, EDITOR);
    expect(editor.length, 'the table runs over many pages').toBeGreaterThan(5);
    expect(editor.slice(0, 3)).toEqual([['1', '2'], ['1'], ['1']]);
    const printed = await page.evaluate(() => {
      const html = window.regressionLab.layoutPrint() ?? '';
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return [...doc.querySelectorAll('.pm-page')].map((sheet) => ({
        markers: [...sheet.querySelectorAll('sup.footnote-reference')].map((each) =>
          each.textContent.trim(),
        ),
        entries: [...sheet.querySelectorAll('.pm-footnote-entry-number')].map((each) =>
          each.textContent.trim(),
        ),
      }));
    });
    expect(printed.map((each) => each.markers)).toEqual(editor);
    expect(printed.map((each) => each.entries)).toEqual(editor);
    expect(await page.evaluate(() => window.regressionLab.showViewer())).toBe(true);
    await expect(page.locator(`${VIEWER} .pm-page[data-drawn]`)).toHaveCount(editor.length);
    expect(await page.evaluate(markerNumbers, VIEWER)).toEqual(editor);
  });

  test('DOCE-PAGINATION-7.9 edits the shared note from its second visual occurrence', async ({
    page,
  }) => {
    await openEditableNotes(page);
    const copies = page.locator(
      `${EDITOR} .pm-footnote-entry[data-footnote-id="head"] .pm-footnote-entry-content`,
    );
    const first = copies.first();
    const second = copies.nth(1);
    await second.scrollIntoViewIfNeeded();
    await second.click();
    await page.keyboard.press('End');
    const caretInSecond = () =>
      second.evaluate((node) =>
        node.contains(node.ownerDocument.getSelection()?.anchorNode ?? null),
      );
    await expect.poll(caretInSecond).toBe(true);
    await page.keyboard.insertText(' Extra.');
    const editedNote = 'In the header. Extra.';
    await expect(first).toHaveText(editedNote);
    await expect(second).toHaveText(editedNote);
    await expect.poll(caretInSecond).toBe(true);
    const persisted = () => page.evaluate(() => JSON.stringify(window.regressionLab.stored()));
    await expect.poll(persisted).toContain(editedNote);
    expect((await persisted()).split(editedNote)).toHaveLength(2);
    await page.keyboard.press('Shift+Home');
    // The browser can include the rendered note number in a line selection.
    const selectedText = () =>
      second.evaluate((note) => {
        const selection = note.ownerDocument.getSelection();
        if (selection?.rangeCount !== 1) return null;
        const range = selection.getRangeAt(0).cloneRange();
        if (!range.intersectsNode(note)) return null;
        if (!note.contains(range.startContainer)) range.setStart(note, 0);
        if (!note.contains(range.endContainer)) range.setEnd(note, note.childNodes.length);
        return range.toString();
      });
    const selectedRange = () => page.evaluate(() => window.regressionLab.selected());
    await expect.poll(selectedText).toBe(editedNote);
    await expect
      .poll(async () => {
        const range = await selectedRange();
        return range && range[1] - range[0];
      })
      .toBe(editedNote.length);
    const before = await selectedRange();
    await page.evaluate(() => window.regressionLab.setZoom(110));
    await expect(page.locator('.de-document-editor')).toHaveCSS('--de-zoom', '1.1');
    await page.evaluate(() => window.stressLab.whenSettled());
    await expect.poll(caretInSecond).toBe(true);
    await expect.poll(selectedText).toBe(editedNote);
    await expect.poll(selectedRange).toEqual(before);
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Again.');
    await expect.poll(persisted).toContain('In the header. Extra. Again.');
  });

  test('DOCE-PAGINATION-13.11 links each page’s marker to that page’s entry and back in the viewer', async ({
    page,
  }) => {
    await openNotes(page);
    expect(await page.evaluate(() => window.regressionLab.showViewer(0))).toBe(true);
    const sheets = page.locator(`${VIEWER} .pm-page`);
    for (const index of [0, 1, 2]) {
      const sheet = sheets.nth(index);
      await sheet.scrollIntoViewIfNeeded();
      await expect(sheet).toHaveAttribute('data-drawn', 'true');
      const marker = sheet.locator('sup.footnote-reference[data-footnote-id="head"]');
      await marker.getByRole('link').click();
      const entry = sheet.locator('.pm-footnote-entry[data-footnote-id="head"]');
      await expect(entry).toBeInViewport();
      const suffix = index === 0 ? '' : `~${String(index + 1)}`;
      await expect(entry).toHaveAttribute('id', `fn-head${suffix}`);
      await entry.locator('.pm-footnote-entry-number').getByRole('link').click();
      await expect(marker).toBeInViewport();
      await expect(marker).toHaveAttribute('id', `fnref-head${suffix}`);
    }
    expect(new URL(page.url()).hash).toBe('');
  });
});
