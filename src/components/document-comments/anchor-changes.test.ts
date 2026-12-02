import { afterEach, describe, expect, it } from 'vitest';
import { changedBlocks, createBlockHeights, pagesOf, targetsIn } from './anchor-changes.js';
import type { AnchorTarget } from './anchor-rects.js';

// A page of two blocks, one holding a thread's anchor, beside the layer's own marks and margin.
function layer() {
  const root = document.createElement('div');
  root.innerHTML = `
    <div class="pm-page"><div class="pm-page-content">
      <p id="first">Alpha <mark data-comment-id="t1">beta</mark></p>
      <p id="second">Gamma</p>
    </div></div>
    <div class="ui-annotation-layer__marks"><div></div></div>
    <div class="ui-annotation-layer__margin"><div>Card</div></div>`;
  document.body.append(root);
  return root;
}

const byId = (root: Element, id: string) => {
  const found = root.querySelector(`#${id}`);
  if (!found) throw new Error(`No #${id}`);
  return found;
};

// The records a change makes, taken at once rather than in the observer's microtask.
function recorded(root: Element, change: () => void): MutationRecord[] {
  const observer = new MutationObserver(() => undefined);
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeOldValue: true,
  });
  change();
  const records = observer.takeRecords();
  observer.disconnect();
  return records;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('what a change of the layer can have moved', () => {
  it('DOCE-COMMENTS-3.7 finds the blocks a letter typed changed, and nothing for the cards', () => {
    const root = layer();
    const second = byId(root, 'second');
    const typed = recorded(root, () => {
      const text = second.firstChild;
      if (text) text.textContent = 'Gammax';
    });
    expect(changedBlocks(typed)).toEqual(new Set([second]));
    const card = root.querySelector('.ui-annotation-layer__margin > div');
    expect(changedBlocks(recorded(root, () => card?.append('more')))).toBeNull();
    // The editor setting its class again to the class it had changes nothing.
    const page = root.querySelector('.pm-page-content');
    page?.setAttribute('class', 'pm-page-content');
    expect(
      changedBlocks(recorded(root, () => page?.setAttribute('class', 'pm-page-content'))),
    ).toBeNull();
  });

  it('DOCE-COMMENTS-3.7 counts a block added as moving its page’s anchors, and a page changed as moving every anchor', () => {
    const root = layer();
    const content = root.querySelector('.pm-page-content');
    const added = recorded(root, () => content?.append(document.createElement('p')));
    expect(changedBlocks(added)).toEqual(new Set([content]));
    expect(pagesOf([content])).toEqual([root.querySelector('.pm-page')]);
    const page = root.querySelector('.pm-page');
    expect(changedBlocks(recorded(root, () => page?.setAttribute('style', 'height: 1px')))).toBe(
      'whole',
    );
    expect(pagesOf([root.querySelector('.ui-annotation-layer__margin')])).toBeNull();
  });

  it('DOCE-COMMENTS-3.7 takes a node no longer in the document as moving nothing itself', () => {
    const root = layer();
    const first = byId(root, 'first');
    const mark = first.querySelector('mark');
    const removed = recorded(root, () => {
      mark?.replaceChildren('gone');
      mark?.remove();
    });
    // The mark's own change is not followed; its removal is the first block's.
    expect(changedBlocks(removed)).toEqual(new Set([first]));
  });

  it('DOCE-COMMENTS-3.7 measures again the anchors marked in a block or drawn there, and the selection', () => {
    const root = layer();
    const targets = new Map<string, AnchorTarget>([
      ['comment:t1', { kind: 'comment', id: 't1' }],
      ['comment:t2', { kind: 'comment', id: 't2' }],
      ['comment:t3', { kind: 'comment', id: 't3' }],
      ['draft', { kind: 'selection' }],
    ]);
    // t2 was drawn inside the block's box; t3 far below it.
    const rects = new Map([
      ['comment:t2', [{ top: 10, left: 10, width: 20, height: 10 }]],
      ['comment:t3', [{ top: 500, left: 10, width: 20, height: 10 }]],
    ]);
    const box = { top: 0, left: 0, width: 400, height: 40 };
    const moved = targetsIn({ blocks: [byId(root, 'first')], boxes: [box] }, targets, rects);
    expect([...moved.keys()]).toEqual(['comment:t1', 'comment:t2', 'draft']);
  });

  it('DOCE-COMMENTS-3.7 tells a block of another height, or not measured since, from one that kept its height', () => {
    const root = layer();
    const block = byId(root, 'second');
    let height = 20;
    block.getBoundingClientRect = () => new DOMRect(0, 0, 100, height);
    const heights = createBlockHeights();
    expect(heights.moved([block])).toBe(true);
    heights.record([block]);
    expect(heights.moved([block])).toBe(false);
    height = 40;
    expect(heights.moved([block])).toBe(true);
    heights.record([block]);
    heights.clear();
    expect(heights.moved([block])).toBe(true);
  });
});
