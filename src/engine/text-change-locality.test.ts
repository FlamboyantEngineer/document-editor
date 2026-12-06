import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BASE_TEMPLATE, createDocumentSchema, readDocumentFile } from '../model/index.js';
import { assignElementIds } from './element-ids.js';
import { createContents, createDocumentEditing, createPresence } from './index.js';

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

// A document of three sections of twenty paragraphs each.
function editorState() {
  const schema = createDocumentSchema();
  const sections = ['A', 'B', 'C'].map((name) => ({
    content: Array.from({ length: 20 }, (_, index) => paragraph(`${name} ${String(index)}`)),
  }));
  const state = EditorState.create({
    doc: readDocumentFile({ formatVersion: 1, sections }, schema).doc,
    plugins: [
      createContents({ template: () => BASE_TEMPLATE }),
      createPresence(),
      ...createDocumentEditing(schema, { template: () => BASE_TEMPLATE, author: () => 'writer' }),
    ],
  });
  const tr = state.tr;
  assignElementIds(tr, {});
  return state.apply(tr);
}

// Walks of a section's content: its children, descendants or a range of them, recorded by name.
const spies: { method: string; called: () => boolean }[] = [];

function trap(section: ProseMirrorNode): void {
  const { content } = section;
  const forEach = vi.spyOn(content, 'forEach');
  const nodesBetween = vi.spyOn(content, 'nodesBetween');
  const descendants = vi.spyOn(content, 'descendants');
  spies.push(
    { method: 'forEach', called: () => forEach.mock.calls.length > 0 },
    { method: 'nodesBetween', called: () => nodesBetween.mock.calls.length > 0 },
    { method: 'descendants', called: () => descendants.mock.calls.length > 0 },
  );
}

// The walks made of the trapped sections, by name.
const walks = () => spies.flatMap(({ method, called }) => (called() ? [method] : []));

afterEach(() => {
  vi.restoreAllMocks();
  spies.length = 0;
});

describe('a text-only change', () => {
  it('DOCE-LABS-2.3 walks no section it does not change, through every editing plugin', () => {
    const state = editorState();
    const [first, second, third] = [0, 1, 2].map((index) => state.doc.child(index));
    if (!first || !second || !third) throw new Error('Three sections');
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent === 'A 3') at = pos + 1;
      return at < 0;
    });
    trap(second);
    trap(third);
    const next = state.apply(state.tr.insertText('typed ', at));
    expect(next.doc.child(1)).toBe(second);
    expect(walks()).toEqual([]);
    // The trap catches a walk of the whole document.
    next.doc.descendants(() => true);
    expect(walks()).toContain('nodesBetween');
  });
});
