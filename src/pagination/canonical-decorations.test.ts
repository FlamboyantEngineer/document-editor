import type { Node } from 'prosemirror-model';
import { EditorState, Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createLayoutRules, layoutPages, projectDocument } from '../model/index.js';
import type { Fields } from '../utils/value-guards.js';
import { canonicalDecorations } from './canonical-decorations.js';
import { createProjectionMap } from './projection-map.js';

const create = (name: string, attrs: Fields | null, content?: Node[]) => {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(name);
  return type.create(attrs, content);
};

// One paragraph of 60 characters, laid out 12 characters to a line, 10 pixels a line, on pages
// 30 pixels tall: it splits across pages.
function splitParagraph() {
  const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lam';
  const node = create('paragraph', { dataId: 'p1' }, [documentSchema.text(text)]);
  const page = create('page', null, [
    create('page_header', null),
    create('page_content', null, [node]),
    create('page_footnotes', null, []),
    create('page_footer', null),
  ]);
  const whole = create('doc', null, [create('page_section', { sectionName: 'Body' }, [page])]);
  const block = {
    node,
    height: 50,
    marginTop: 0,
    marginBottom: 0,
    measurement: {
      kind: 'text' as const,
      offset: 0,
      measure: (from: number, to: number) => {
        const lines = Math.max(1, Math.ceil((to - from) / 12));
        return { height: lines * 10, lines };
      },
    },
  };
  const pages = layoutPages([block], { pageHeight: 30, rules: createLayoutRules() });
  const projection = projectDocument(whole, [pages.map((each) => each.map((b) => b.node))]);
  return createProjectionMap(projection);
}

// The projection positions of every paragraph, with the node decorations drawn on it.
function decoratedParagraphs(projection: Node, set: DecorationSet) {
  const found: { pos: number; classes: string[] }[] = [];
  projection.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return true;
    const on = set.find(pos, pos + node.nodeSize, (spec) => spec.styled === true);
    const classes = on.filter((each) => each.from === pos && each.to === pos + node.nodeSize);
    found.push({ pos, classes: classes.map(() => 'styled') });
    return false;
  });
  return found;
}

describe('canonicalDecorations', () => {
  it('DOCE-PAGINATION-7.13 draws a node decoration on each part of a block split across pages', () => {
    const map = splitParagraph();
    expect(map.projection.childCount).toBe(1);
    const parts = map.projection.child(0).childCount;
    expect(parts).toBeGreaterThan(1);
    const styled = new Plugin({
      props: {
        decorations: (state) => {
          let from = -1;
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'paragraph' && from < 0) from = pos;
            return from < 0;
          });
          const node = state.doc.nodeAt(from);
          if (!node) throw new Error('no paragraph');
          return DecorationSet.create(state.doc, [
            Decoration.node(from, from + node.nodeSize, { class: 'styled' }, { styled: true }),
          ]);
        },
      },
    });
    const canonical = EditorState.create({ doc: map.canonical, plugins: [styled] });
    const plugin = canonicalDecorations({ canonical: () => canonical, map: () => map });
    const projection = EditorState.create({ doc: map.projection, plugins: [plugin] });
    const set = plugin.props.decorations?.call(plugin, projection);
    if (!(set instanceof DecorationSet)) throw new Error('no decorations');
    const drawn = decoratedParagraphs(map.projection, set);
    expect(drawn).toHaveLength(parts);
    expect(drawn.every((each) => each.classes.length === 1)).toBe(true);
  });
});

// A paragraph, then a list of contents that follows it split over three pages, and a paragraph
// after the list.
function splitList() {
  const before = create('paragraph', { dataId: 'p1' }, [documentSchema.text('Before')]);
  const after = create('paragraph', { dataId: 'p2' }, [documentSchema.text('After')]);
  const list = create('toc_block', { tocType: 'toc' });
  const page = create('page', null, [
    create('page_header', null),
    create('page_content', null, [before, list, after]),
    create('page_footnotes', null, []),
    create('page_footer', null),
  ]);
  const whole = create('doc', null, [create('page_section', { sectionName: 'Body' }, [page])]);
  const part = (attrs: Fields) => create('toc_block', { tocType: 'toc', ...attrs });
  const pages = [
    [before, part({ entryEnd: 2 })],
    [part({ entryStart: 2, entryEnd: 4, showTitle: false })],
    [part({ entryStart: 4, showTitle: false }), after],
  ];
  return createProjectionMap(projectDocument(whole, [pages]));
}

describe('canonicalDecorations on a split leaf block', () => {
  it('DOCE-PAGINATION-7.13 draws a list decoration on each part of a list that follows other blocks', () => {
    const map = splitList();
    let from = -1;
    map.canonical.descendants((node, pos) => {
      if (node.type.name === 'toc_block') from = pos;
      return from < 0;
    });
    const rows = { entries: [] };
    const listed = new Plugin({
      props: {
        decorations: (state) =>
          DecorationSet.create(state.doc, [
            Decoration.node(from, from + 1, {}, { contents: rows }),
          ]),
      },
    });
    const canonical = EditorState.create({ doc: map.canonical, plugins: [listed] });
    const plugin = canonicalDecorations({ canonical: () => canonical, map: () => map });
    const projection = EditorState.create({ doc: map.projection, plugins: [plugin] });
    const set = plugin.props.decorations?.call(plugin, projection);
    if (!(set instanceof DecorationSet)) throw new Error('no decorations');
    const lists: number[] = [];
    map.projection.descendants((node, pos) => {
      if (node.type.name === 'toc_block') lists.push(pos);
      return true;
    });
    expect(lists).toHaveLength(3);
    const drawn = lists.map(
      (pos) =>
        set.find(pos, pos + 1, (spec) => spec.contents === rows).filter((d) => d.from === pos)
          .length,
    );
    expect(drawn).toEqual([1, 1, 1]);
  });
});

// Three pages of one paragraph each, under a header and a footer of one paragraph each.
function regionPages() {
  const paragraph = (dataId: string, text: string) =>
    create('paragraph', { dataId }, [documentSchema.text(text)]);
  const blocks = ['p1', 'p2', 'p3'].map((id) => paragraph(id, `Body ${id}`));
  const header = create('page_header', null, [paragraph('', 'Header')]);
  const footer = create('page_footer', null, [paragraph('', 'Footer')]);
  const page = create('page', null, [
    header,
    create('page_content', null, blocks),
    create('page_footnotes', null, []),
    footer,
  ]);
  const whole = create('doc', null, [create('page_section', { sectionName: 'Body' }, [page])]);
  return createProjectionMap(projectDocument(whole, [blocks.map((block) => [block])]));
}

// Each page's regions of a type, with the paragraphs in them that carry the styled decoration.
function styledInRegions(projection: Node, set: DecorationSet, region: string) {
  const drawn: number[] = [];
  projection.descendants((node, pos) => {
    if (node.type.name !== region) return true;
    const inside = pos + 1;
    const child = node.firstChild;
    if (!child) return false;
    const on = set.find(inside, inside + child.nodeSize, (spec) => spec.styled === true);
    drawn.push(on.filter((each) => each.from === inside).length);
    return false;
  });
  return drawn;
}

describe('canonicalDecorations in headers and footers', () => {
  it("DOCE-PAGINATION-7.13 draws a node decoration in a header or footer on every page's copy", () => {
    const map = regionPages();
    expect(map.projection.child(0).childCount).toBe(3);
    const styled = new Plugin({
      props: {
        decorations: (state) => {
          const decorations: Decoration[] = [];
          state.doc.descendants((node, pos, parent) => {
            if (node.type.name !== 'paragraph') return true;
            const name = parent?.type.name ?? '';
            if (name === 'page_header' || name === 'page_footer') {
              decorations.push(
                Decoration.node(pos, pos + node.nodeSize, { class: 'styled' }, { styled: true }),
              );
            }
            return false;
          });
          return DecorationSet.create(state.doc, decorations);
        },
      },
    });
    const canonical = EditorState.create({ doc: map.canonical, plugins: [styled] });
    const plugin = canonicalDecorations({ canonical: () => canonical, map: () => map });
    const projection = EditorState.create({ doc: map.projection, plugins: [plugin] });
    const set = plugin.props.decorations?.call(plugin, projection);
    if (!(set instanceof DecorationSet)) throw new Error('no decorations');
    expect(styledInRegions(map.projection, set, 'page_header')).toEqual([1, 1, 1]);
    expect(styledInRegions(map.projection, set, 'page_footer')).toEqual([1, 1, 1]);
  });
});
