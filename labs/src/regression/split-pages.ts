// Reads the regression lab's pages for its split paragraph scenarios (`e2e/split-paragraphs.spec.ts`,
// DOCE-LABS-4.2): each page's paragraph parts and the room left below its last block.

/** A part of a split paragraph on a page. */
export interface PartRead {
  readonly id: string;
  readonly part: number;
  readonly lines: number;
  readonly text: string;
}

/** A page: its paragraph parts, and the room left below its last block and that block's line. */
export interface SplitPageRead {
  readonly parts: readonly PartRead[];
  readonly lastPart: PartRead | null;
  readonly spare: number;
  readonly lastLine: number;
  readonly overflows: boolean;
}

const lineHeight = (element: Element) => Number.parseFloat(getComputedStyle(element).lineHeight);
const partOf = (block: Element): PartRead => ({
  id: block.getAttribute('data-id') ?? '',
  part: Number(block.getAttribute('data-split-part-index')),
  lines: Math.round(block.getBoundingClientRect().height / lineHeight(block)),
  text: block.textContent ?? '',
});
const isPart = (block: Element) =>
  block.tagName === 'P' && block.hasAttribute('data-split-part-index');

/** Reads every page's paragraph parts. */
export function readSplitPages(): SplitPageRead[] {
  const pages = document.querySelectorAll('.de-document-editor__content .pm-page');
  return [...pages].map((page) => {
    const body = page.querySelector<HTMLElement>('.pm-page-content');
    const blocks = [...(body?.children ?? [])];
    const last = blocks.at(-1) ?? null;
    const bottom = body?.getBoundingClientRect().bottom ?? 0;
    const spare = last ? bottom - last.getBoundingClientRect().bottom : 0;
    return {
      parts: blocks.flatMap((block) => (isPart(block) ? [partOf(block)] : [])),
      lastPart: last && isPart(last) ? partOf(last) : null,
      spare,
      lastLine: last ? lineHeight(last) : 0,
      overflows: body ? body.scrollHeight > body.clientHeight + 1 : false,
    };
  });
}
