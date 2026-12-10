// Block geometry: each block's height, margins and the measurement its split reads, computed from
// the text layout engine's lines, the atom cache and the template's numbers, with no DOM. The
// result has the shape the page layout reads (`LayoutBlock`), so the page
// packer and the splitters read it unchanged (DOCE-PAGINATION-10.3).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isNumber } from '../../utils/value-guards.js';
import {
  layLayoutSection,
  layList,
  layPlainContainer,
  layQuote,
  layTemplateBlock,
} from './containers.js';
import { layContents } from './contents.js';
import { type BlockContext, type BlockParent, type Laid, laid, notLaid } from './context.js';
import type { BlockMetrics } from './metrics.js';
import {
  layCodeFigure,
  layDisplayMath,
  layFigure,
  layKeptBlock,
  layLinkedCode,
  layPageBreak,
  layRule,
} from './objects.js';
import { layFootnoteArea, layHeaderOrFooter } from './regions.js';
import { layTableFigure } from './tables.js';
import { layTextBlock } from './text-blocks.js';
import type { BlockLayout, BlockLayoutOptions, BlockPlace } from './types.js';

type Lay = (context: BlockContext, node: ProseMirrorNode) => Laid;

const LAYS = new Map<string, Lay>([
  ['paragraph', layTextBlock],
  ['heading', layTextBlock],
  ['code_block', layTextBlock],
  ['bullet_list', layList],
  ['ordered_list', layList],
  ['blockquote', layQuote],
  ['script_block', layPlainContainer],
  ['embed', layPlainContainer],
  ['layout_section', layLayoutSection],
  ['table_figure', layTableFigure],
  ['code_figure', layCodeFigure],
  ['linked_code_block', layLinkedCode],
  ['figure', layFigure],
  ['math_display', layDisplayMath],
  ['horizontal_rule', layRule],
  ['page_break', (_context, node) => layPageBreak(node)],
  ['kept_block', (_context, node) => layKeptBlock(node)],
  ['dynamic_template', layTemplateBlock],
  ['toc_block', layContents],
]);

/** Creates block geometry over a text layout, an atom cache and the template's numbers. */
export function createBlockLayout(options: BlockLayoutOptions): BlockLayout {
  const metricsByScope = new Map<string | null, BlockMetrics>();
  const metricsOf = (scope: string | null) => {
    let metrics = metricsByScope.get(scope);
    if (!metrics) {
      metrics = options.metrics(scope);
      metricsByScope.set(scope, metrics);
    }
    return metrics;
  };

  const blockMetricsOf = (place: BlockPlace) => {
    const metrics = metricsOf(place.scope ?? null);
    return place.regionMetrics ? { ...metrics, ...place.regionMetrics } : metrics;
  };
  const contextOf = (place: BlockPlace, parent: BlockParent): BlockContext => ({
    options,
    place,
    metrics: blockMetricsOf(place),
    parent,
    child: (child, at) => {
      const cell = 'cellAlign' in at ? { cellAlign: at.cellAlign } : {};
      return layIn(child, { ...place, width: at.width, ...cell }, at.parent);
    },
  });

  function layIn(node: ProseMirrorNode, at: BlockPlace, parent: BlockParent): Laid {
    // Where no width is left, as for a list nested deep in a narrow cell, the block's content box
    // is none wide, as the stylesheet's is: its text takes a grapheme a line (DOCE-PAGINATION-10.3).
    const place = at.width > 0 ? at : { ...at, width: 0 };
    const height = options.ruleSizes?.block(node, place.width, place.scope ?? null);
    // A block its rule sizes, moved whole; one whose rule failed takes no room (DOCE-PAGINATION-14.1).
    if (isNumber(height)) return laid({ node, height, marginTop: 0, marginBottom: 0 });
    const lay = LAYS.get(node.type.name);
    if (!lay) return notLaid(node, `${node.type.name} is not laid out by the engine yet`);
    return lay(contextOf(place, parent), node);
  }

  // A header's or footer's own blocks take no vertical margins.
  const layRegionBlock = (node: ProseMirrorNode, place: BlockPlace): Laid => {
    const result = layIn(node, place, 'region');
    if (!result.ok) return result;
    return { ...result, block: { ...result.block, marginTop: 0, marginBottom: 0 } };
  };

  return {
    layoutBlock: (node, place) => {
      const inRegion = place.region === 'header' || place.region === 'footer';
      return inRegion ? layRegionBlock(node, place) : layIn(node, place, 'page');
    },
    layoutRegion: (node, place, entry) => {
      const name = node.type.name;
      if (name === 'page_footnotes') return layFootnoteArea(contextOf(place, 'other'), node, entry);
      if (name !== 'page_header' && name !== 'page_footer') {
        return { ok: false, node, reason: `${name} is not a page region` };
      }
      const region = name === 'page_header' ? 'header' : 'footer';
      const at = { ...place, region } as const;
      return layHeaderOrFooter(contextOf(at, 'region'), node, (child) => layRegionBlock(child, at));
    },
  };
}
